import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { exchange } from './transport.mjs';

const run = promisify(execFile);
const state = { ui: { mode: 'fortress' }, dfhack_version: '53.18-r1' };
const payload = (data) => 'FORTRESS_JSON ' + JSON.stringify({ state, data });

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'fortress-exchange-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function pending(dir) {
  const path = join(dir, 'request.json');
  const until = Date.now() + 3000;
  while (!existsSync(path) && Date.now() < until) await sleep(10);
  assert.ok(existsSync(path), 'No request published');
  const raw = readFileSync(path, 'utf8');
  assert.ok(Buffer.byteLength(raw) <= 4096);
  const packet = JSON.parse(raw);
  assert.match(packet.id, /^[0-9a-f]{32}$/);
  return packet;
}

function respond(dir, id, text) {
  const file = join(dir, 'reply-' + id + '.json');
  writeFileSync(file + '.tmp', text, { flag: 'wx' });
  renameSync(file + '.tmp', file);
  return file;
}

test('independent clients queue without overwriting requests and match out-of-order replies', async (t) => {
  const dir = folder(t);
  const child = `
    const [source, dir, offset] = process.argv.slice(1);
    const {exchange} = await import(source);
    const result = await exchange(dir, 'citizens', {offset: Number(offset)}, 6000);
    console.log(JSON.stringify(result));
  `;
  const offsets = [0, 50, 100];
  const source = new URL('./transport.mjs', import.meta.url).href;
  const start = Date.now();
  const clients = Promise.allSettled(offsets.map((offset) => run(process.execPath,
    ['--input-type=module', '--eval', child, source, dir, String(offset)],
    { cwd: dir, windowsHide: true, timeout: 9000 })));
  const packets = [];
  for (const _ of offsets) {
    const packet = await pending(dir);
    assert.equal(packet.action, 'citizens');
    assert.ok(Number.isSafeInteger(packet.expires));
    assert.ok(packet.expires >= Math.ceil((start + 6000) / 1000));
    assert.ok(packet.expires <= Math.ceil((Date.now() + 6000) / 1000));
    await sleep(100);
    assert.deepEqual(await pending(dir), packet);
    rmSync(join(dir, 'request.json'));
    packets.push(packet);
  }
  assert.equal(new Set(packets.map((p) => p.id)).size, offsets.length);
  for (const p of packets.reverse()) respond(dir, p.id, payload(p.params));
  const results = await clients;
  assert.deepEqual(results.map((r) => {
    if (r.status === 'rejected') throw r.reason;
    return JSON.parse(r.value.stdout);
  }), offsets.map((offset) => ({ state, data: { offset } })));
  assert.deepEqual(readdirSync(dir), []);
});

test('a busy mailbox or publisher lock survives a waiting client timing out', async (t) => {
  const dir = folder(t);
  for (const filename of ['request.json', 'publish.tmp']) {
    const file = join(dir, filename);
    const id = 'a'.repeat(32);
    const body = filename === 'publish.tmp' ? id :
      JSON.stringify({ id, action: 'observe', params: {}, expires: Math.ceil(Date.now() / 1000) + 10 });
    writeFileSync(file, body, { flag: 'wx' });
    await assert.rejects(exchange(dir, 'stocks', {}, 100), { code: 'NOT_CONNECTED' });
    assert.deepEqual(readdirSync(dir), [filename]);
    assert.equal(readFileSync(file, 'utf8'), body);
    rmSync(file);
  }
});

test('requests without a reader expire and cannot satisfy a later read', async (t) => {
  const dir = folder(t);
  const path = join(dir, 'request.json');
  const start = Date.now();
  const timedOut = assert.rejects(exchange(dir, 'observe', {}, 100), { code: 'NOT_CONNECTED' });
  const prior = await pending(dir);
  assert.ok(prior.expires >= Math.ceil((start + 100) / 1000));
  assert.ok(prior.expires <= Math.ceil((Date.now() + 100) / 1000));
  await timedOut;
  if (existsSync(path)) {
    assert.deepEqual(await pending(dir), prior);
    rmSync(path);
  }
  assert.deepEqual(readdirSync(dir), []);
  const stale = respond(dir, prior.id, payload({ sequence: 'old' }));
  const next = exchange(dir, 'observe', {}, 2000);
  const current = await pending(dir);
  assert.notEqual(current.id, prior.id);
  rmSync(path);
  await sleep(90);
  respond(dir, current.id, payload({ sequence: 'new' }));
  assert.deepEqual(await next, { state, data: { sequence: 'new' } });
  assert.equal(readFileSync(stale, 'utf8'), payload({ sequence: 'old' }));
  assert.deepEqual(readdirSync(dir), ['reply-' + prior.id + '.json']);
});

test('an incomplete staged response is ignored until publication', async (t) => {
  const dir = folder(t);
  const result = exchange(dir, 'citizens', { query: 'Dóm' }, 2000);
  const packet = await pending(dir);
  assert.deepEqual(packet.params, { query: 'Dóm' });
  rmSync(join(dir, 'request.json'));
  const reply = join(dir, 'reply-' + packet.id + '.json');
  writeFileSync(reply + '.tmp', 'FORTRESS_JSON {', { flag: 'wx' });
  await sleep(90);
  writeFileSync(reply + '.tmp', payload({ name: 'Dóm' }));
  renameSync(reply + '.tmp', reply);
  assert.deepEqual(await result, { state, data: { name: 'Dóm' } });
  assert.deepEqual(readdirSync(dir), []);
});

test('claimed requests time out cleanly and invalid replies are discarded', async (t) => {
  const dir = folder(t);
  for (const [body, code] of [
    [null, 'NOT_CONNECTED'], ['FORTRESS_JSON {', 'BAD_REPLY'],
    ['FORTRESS_JSON {"error":"No active fortress","code":"NO_FORT"}', 'NO_FORT'],
    [payload({ fog_of_war: 'bypassed' }), 'VISIBILITY'],
    [payload({ blob: 'x'.repeat(2 * 1024 * 1024) }), 'BAD_REPLY'],
  ]) {
    const failure = assert.rejects(exchange(dir, 'region', {}, body ? 2000 : 100), { code });
    const { id } = await pending(dir);
    rmSync(join(dir, 'request.json'));
    if (body) respond(dir, id, body);
    await failure;
    assert.deepEqual(readdirSync(dir), []);
  }
});
