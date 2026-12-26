import { once } from 'node:events';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const maxInput = 1024 * 1024;
const maxOutput = 4 * maxInput;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const error = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const toolError = (id, text) => ok(id, { isError: true, content: [{ type: 'text', text }] });

// Drop oversized frames up to the next newline, even if they span many chunks.
async function* frames(input) {
  const buffer = Buffer.allocUnsafe(maxInput);
  let size = 0;
  for await (const raw of input) {
    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const stop = end < 0 ? chunk.length : end;
      if (size + stop - start <= maxInput) chunk.copy(buffer, size, start, stop);
      size += stop - start;
      if (end < 0) break;
      yield size <= maxInput ? buffer.subarray(0, size) : null;
      size = 0;
      start = end + 1;
    }
  }
  if (size) yield size <= maxInput ? buffer.subarray(0, size) : null;
}

export async function serve(tools, execute, { input = process.stdin, output = process.stdout } = {}) {
  const catalog = tools.map(({ name, description, inputSchema, writesLocal = false }) => ({
    name, description, inputSchema,
    annotations: { readOnlyHint: !writesLocal, destructiveHint: false, openWorldHint: false },
  }));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let state = 'new';
  let version;

  async function handle(frame) {
    if (!frame) return error(null, -32600, 'Request exceeds 1 MiB');
    let request;
    try {
      request = JSON.parse(decoder.decode(frame));
    } catch {
      return error(null, -32700, 'Parse error');
    }
    if (!object(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      return error(null, -32600, 'Invalid request');
    }
    const { method, id, params = {} } = request;
    if (id === undefined) {
      if (method === 'notifications/initialized' && state === 'starting' && object(params)) {
        state = 'ready';
      }
      return;
    }
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(null, -32600, 'Invalid request ID');
    if (!object(params)) return error(id, -32602, 'Invalid parameters');
    if (method === 'ping') return ok(id, {});
    if (method === 'initialize') {
      if (state !== 'new') return error(id, -32600, 'Already initialized');
      if (typeof params.protocolVersion !== 'string') return error(id, -32602, 'Expected protocolVersion');
      version = versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0];
      state = 'starting';
      return ok(id, {
        protocolVersion: version, capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'fortress-companion', version: '0.1.0' },
      });
    }
    if (state !== 'ready') return error(id, -32002, 'Server not initialized');
    if (method === 'tools/list') return ok(id, { tools: catalog });
    if (method !== 'tools/call') return error(id, -32601, 'Method not found');
    const { name, arguments: args = {} } = params;
    if (!catalog.some(tool => tool.name === name)) return error(id, -32602, 'Unknown tool');
    if (!object(args)) return error(id, -32602, 'Expected an arguments object');
    try {
      const value = await execute(name, args);
      const data = object(value) ? value : { result: value };
      const result = { content: [{ type: 'text', text: JSON.stringify(data) }] };
      if (version >= '2025-06-18') result.structuredContent = data;
      return ok(id, result);
    } catch (e) {
      return toolError(id, String(e?.message || 'Tool execution failed').slice(0, 4096));
    }
  }

  for await (const frame of frames(input)) {
    const response = await handle(frame);
    if (!response) continue;
    let line = JSON.stringify(response);
    if (Buffer.byteLength(line) > maxOutput) {
      line = JSON.stringify(toolError(response.id, 'Result exceeds 4 MiB. Narrow the query.'));
    }
    if (!output.write(line + '\n')) await once(output, 'drain');
  }
}
