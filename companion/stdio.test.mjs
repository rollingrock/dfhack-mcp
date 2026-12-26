import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { test } from 'node:test';
import { serve } from './stdio.mjs';

const tools = [{
  name: 'status', description: 'Check the fortress',
  inputSchema: { type: 'object', properties: {} },
}];
const rpc = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
const init = (protocolVersion = '2025-11-25') => rpc(0, 'initialize', {
  protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' },
});
const ready = rpc(undefined, 'notifications/initialized');
const call = (id, args) => rpc(id, 'tools/call', { name: 'status', arguments: args });

async function run(chunks, execute = async () => ({ population: 7 })) {
  const lines = [];
  const output = new Writable({
    highWaterMark: 1,
    write(chunk, _, done) {
      assert.match(chunk.toString(), /^[^\r\n]+\n$/);
      lines.push(JSON.parse(chunk));
      setImmediate(done);
    },
  });
  await serve(tools, execute, { input: Readable.from(chunks), output });
  assert.ok(lines.every(message => message.jsonrpc === '2.0'));
  return lines;
}

test('handshake, discovery, ping and read-only calls', async () => {
  const messages = await run([
    init('2025-06-18') + ready,
    rpc('ping', 'ping') + rpc(1, 'tools/list') + call(2),
  ], async (name, args) => {
    assert.equal(name, 'status');
    assert.deepEqual(args, {});
    return { population: 7, event: 'rain\nlightning' };
  });
  assert.deepEqual(messages.map(m => m.id), [0, 'ping', 1, 2]);
  const [hello, pong, list, response] = messages.map(m => m.result);
  assert.equal(hello.protocolVersion, '2025-06-18');
  assert.equal(hello.capabilities.tools.listChanged, false);
  assert.deepEqual(pong, {});
  assert.equal(list.tools[0].annotations.readOnlyHint, true);
  assert.equal(list.tools[0].name, 'status');
  assert.deepEqual(response.structuredContent, { population: 7, event: 'rain\nlightning' });
  assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
});

test('negotiates unknown versions and respects older text-only clients', async () => {
  const [hello] = await run([init('2099-01-01')]);
  assert.equal(hello.result.protocolVersion, '2025-11-25');
  const [, reply] = await run([init('2024-11-05'), ready, call(1)]);
  assert.equal(reply.result.structuredContent, undefined);
  assert.deepEqual(JSON.parse(reply.result.content[0].text), { population: 7 });
});

test('rejects malformed requests and never executes notifications or unlisted tools', async () => {
  let count = 0;
  const replies = await run([
    'oops\nnull\n[]\n', rpc(null, 'ping'), rpc(2, 'initialize', {}),
    call(3), init(), call(4), ready, init(), call(undefined), rpc(6, 'unknown'),
    rpc(7, 'tools/call', { name: 'toString' }), call(8, null), call(9, []),
    rpc(10, 'tools/list', false), rpc(11, 'ping'),
  ], async () => { ++count; });
  assert.equal(count, 0);
  assert.deepEqual(replies.map(m => m.error?.code), [
    -32700, -32600, -32600, -32600, -32602, -32002, undefined, -32002,
    -32600, -32601, -32602, -32602, -32602, -32602, undefined,
  ]);
  assert.equal(replies.at(-1).id, 11);
});

test('recovers after invalid UTF-8 and oversized frames, including fragmented CRLF input', async () => {
  const bytes = Buffer.from(call('Å', { name: 'Dóm' }).replace('\n', '\r\n'));
  const cut = bytes.indexOf('ó') + 1;
  const replies = await run([
    init(), ready, Buffer.from([0xff, 10]), ' '.repeat(1024 * 1024), 'abc', call(12),
    bytes.subarray(0, cut), bytes.subarray(cut), rpc(5, 'ping').trimEnd(),
  ], async (_, args) => [args.name]);
  assert.deepEqual(replies.map(m => m.id), [0, null, null, 'Å', 5]);
  assert.equal(replies[1].error.code, -32700);
  assert.equal(replies[2].error.code, -32600);
  assert.deepEqual(replies[3].result.structuredContent, { result: ['Dóm'] });
});

test('tool failures and large results do not break subsequent calls', async () => {
  const [, failed, large, healthy] = await run([
    init(), ready, call(1, { fail: true }), call(2, { large: true }), call(3),
  ], async (_, args) => {
    if (args.fail) throw new Error('No fortress loaded');
    return args.large ? { text: 'a'.repeat(3 * 1024 * 1024) } : { ok: true };
  });
  assert.equal(failed.result.isError, true);
  assert.equal(failed.result.content[0].text, 'No fortress loaded');
  assert.equal(large.result.isError, true);
  assert.deepEqual(healthy.result.structuredContent, { ok: true });
});
