import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkIn, createExecutor, tools, validate } from './tools.mjs';
import { decodeReply } from './transport.mjs';

function temporaryRoot(t) {
  const dir = mkdtempSync(join(tmpdir(), 'fortress-integration-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function state() {
  return {
    df_version: '53.18', dfhack_version: '53.18-r1', ui: { mode: 'fortress', paused: true },
    identity: { world: 'The Hills', site: '42', save: 'region1' },
    clock: { year: 100, year_tick: 12 },
  };
}

const decode = (payload) => decodeReply('DFHack ready\r\nFORTRESS_JSON ' + JSON.stringify(payload) + '\r\n');

test('real cli serves the tool catalog and rejects invalid calls without a running game', (t) => {
  const root = temporaryRoot(t);
  const cli = fileURLToPath(new URL('./index.mjs', import.meta.url));
  const request = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params });
  const call = (id, name, args) => request(id, 'tools/call', { name, arguments: args });
  const input = [
    request(1, 'initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
    }),
    request(undefined, 'notifications/initialized'),
    request(2, 'tools/list'),
    call(3, 'lua', {}), call(4, 'region', { reveal_hidden: true }),
    call(5, 'note', { text: '  ' }), call(6, 'preview', { width: 0 }),
    request(7, 'ping'),
  ].join('\r\n') + '\r\n';
  const child = spawnSync(process.execPath, [cli, 'serve'], {
    cwd: root, input, encoding: 'utf8', timeout: 10000, windowsHide: true,
    env: { ...process.env, DF_GAME_DIR: join(root, 'no-game'), DF_COMPANION_RUNNER: join(root, 'no-runner') },
  });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  const replies = child.stdout.trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(replies.map((message) => message.id), [1, 2, 3, 4, 5, 6, 7]);
  const [hello, listed, unknown, ...remaining] = replies;
  assert.equal(hello.result.protocolVersion, '2025-11-25');
  assert.deepEqual(hello.result.capabilities.tools, { listChanged: false });
  const catalog = listed.result.tools;
  assert.ok(!catalog.some(entry => entry.name === 'autostart'));
  assert.deepEqual(catalog.map((entry) => entry.name), tools.map((entry) => entry.name));
  assert.equal(new Set(catalog.map((entry) => entry.name)).size, catalog.length);
  assert.deepEqual(catalog.filter((entry) => !entry.annotations.readOnlyHint)
    .map((entry) => entry.name).sort(), ['check_in', 'note']);
  for (const entry of catalog) {
    assert.equal(entry.annotations.destructiveHint, false);
    assert.equal(entry.annotations.openWorldHint, false);
    assert.equal(entry.inputSchema.additionalProperties, false);
    assert.equal(Object.hasOwn(entry.inputSchema.properties, 'reveal_hidden'), false);
    assert.equal(Object.hasOwn(entry, 'writesLocal'), false);
  }
  assert.equal(unknown.error.code, -32602);
  assert.deepEqual(remaining.pop().result, {});
  for (const reply of remaining) {
    assert.equal(reply.result.isError, true);
    assert.match(reply.result.content[0].text, /INVALID_ARGUMENT/);
  }
});

test('validate enforces boundary values, allowed keys and mutually exclusive options', async () => {
  const rectangle = { x: 0, y: 65535, z: 0, width: 1, height: 31 };
  validate('preview', rectangle);
  validate('region', { width: 80, height: 60 });
  validate('citizens', { unit_id: 0 });
  validate('citizens', { query: 'Urist', offset: 200000 });
  validate('events', { limit: 60 });
  validate('recap', { limit: 60 });
  validate('observe', { delay_seconds: 15 });
  validate('note', { text: 'a'.repeat(1000) });
  const execute = createExecutor(() => assert.fail('Unexpected DFHack call'));
  await assert.rejects(execute('command', {}), { code: 'INVALID_TOOL' });
  for (const [tool, args] of [
    ['overview', null], ['observe', []], ['observe', Object.create({ extra: 1 })],
    ['observe', { delay_seconds: -1 }], ['observe', { delay_seconds: 16 }],
    ['observe', { delay_seconds: 1.5 }], ['recap', { limit: 0 }], ['recap', { limit: 61 }],
    ['region', JSON.parse('{"__proto__":true}')], ['region', { reveal_hidden: false }],
    ['region', { x: '1' }], ['region', { y: -1 }], ['region', { width: 81 }],
    ['preview', { ...rectangle, height: 32 }], ['preview', { ...rectangle, x: 65536 }],
    ['citizens', { unit_id: 0, offset: 0 }], ['citizens', { unit_id: 0, query: 'Urist' }],
    ['events', { limit: 1.1 }], ['note', { text: 'a\0b' }], ['note', { text: 'a'.repeat(1001) }],
  ]) {
    await assert.rejects(execute(tool, args), { code: 'INVALID_ARGUMENT' });
  }
});

test('a delayed observation waits locally and sends a single ordinary read', async () => {
  const start = performance.now();
  let calls = 0;
  const execute = createExecutor(async (action, args) => {
    assert.equal(action, 'observe');
    assert.deepEqual(args, {});
    assert.ok(performance.now() - start >= 950);
    calls++;
    return state();
  });
  await execute('observe', { delay_seconds: 1 });
  assert.equal(calls, 1);
});

test('autostart installs one independent init file and leaves other commands alone', t => {
  const game = join(temporaryRoot(t), 'Dwarf Fortress');
  const cli = fileURLToPath(new URL('./index.mjs', import.meta.url));
  const folder = join(game, 'dfhack-config', 'init');
  const init = join(folder, 'dfhack.fortress-companion.init');
  const main = join(folder, 'dfhack.init');
  function run(...args) {
    const child = spawnSync(process.execPath, [cli, 'autostart', ...args], {
      env: { ...process.env, DF_GAME_DIR: game }, encoding:'utf8', timeout:5000, windowsHide:true,
    });
    assert.ifError(child.error);
    return JSON.parse(child.status ? child.stderr : child.stdout);
  }
  assert.equal(run().status, 'disabled');
  assert.equal(run('enable').code, 'ENOENT');
  assert.ok(!existsSync(folder));
  mkdirSync(folder, { recursive:true });
  writeFileSync(main, 'existing settings\n');
  assert.equal(run('enable','extra').code, 'INVALID_ARGUMENT');
  assert.ok(!existsSync(init));
  const first = run('enable');
  assert.equal(first.status, 'enabled');
  assert.equal(first.init, init);
  assert.deepEqual(run('enable'), first);
  assert.deepEqual(run('status'), first);
  const link = fileURLToPath(new URL('./link.lua', import.meta.url)).replaceAll('\\','/');
  assert.equal(readFileSync(init,'utf8'), 'lua -f '+(link.includes(' ') ? JSON.stringify(link) : link)+'\n');
  assert.equal(run('disable').status,'disabled');
  assert.ok(!existsSync(init));
  assert.equal(run('disable').status,'disabled');
  writeFileSync(init,first.launcher+'\nother command\n');
  assert.equal(run().status,'conflict');
  for (const action of ['enable','disable']) assert.equal(run(action).code,'CONFLICT');
  assert.equal(readFileSync(init,'utf8'), first.launcher+'\nother command\n');
  assert.equal(readFileSync(main,'utf8'), 'existing settings\n');
});

test('doctor gives the launcher command for this checkout when DFHack is unavailable', t => {
  const dir = temporaryRoot(t);
  const cli = fileURLToPath(new URL('./index.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [cli, 'doctor'], {
    cwd: dir, encoding: 'utf8', timeout: 5000, windowsHide: true,
    env: { ...process.env, DF_COMPANION_TRANSPORT: 'rpc', DF_COMPANION_RUNNER: join(dir, 'missing') },
  });
  assert.ifError(child.error);
  assert.equal(child.status, 1);
  const { code, launcher } = JSON.parse(child.stderr);
  assert.equal(code, 'NO_RUNNER');
  const path = fileURLToPath(new URL('./link.lua', import.meta.url)).replaceAll('\\', '/');
  assert.equal(launcher, 'lua -f ' + (path.includes(' ') ? JSON.stringify(path) : path));
});

test('recap uses one fresh observation and keeps only the visible threat count', async t => {
  const storage = join(temporaryRoot(t), 'history');
  const current = state();
  const data = { population: 7, food: 30, drinks: 14, visible_threats: [] };
  let calls = 0;
  const read = async action => {
    if (action === 'observe') return current;
    assert.equal(action, 'overview');
    calls++;
    return { state: current, data };
  };
  const execute = createExecutor(read, storage);
  await execute('check_in');
  current.clock.year_tick++;
  data.visible_threats = [{ name: 'Do not store', x: 8 }];
  data.visible_threats_total = 21;
  const sample = await checkIn({ read, storage, automatic: true });
  assert.equal(sample.latest.visibleThreats, 21);
  assert.ok(sample.warnings.some(text => text.includes('Visible threats')));
  assert.doesNotMatch(JSON.stringify(sample), /Do not store/);
  current.clock.year_tick++;
  delete data.visible_threats_total;
  const result = await execute('recap');
  assert.equal(calls, 3);
  assert.equal(result.changes.visibleThreats, 1);
  assert.equal(result.interim.visibleThreats.maximum, 21);
  assert.equal((await execute('history')).history.length, 2);
  delete current.identity.save;
  await assert.rejects(execute('recap'), { code: 'NO_SAVE' });
});

test('decodeReply recognizes direct observations, result envelopes and DFHack errors', () => {
  const current = state();
  assert.deepEqual(decode(current), current);
  const reply = { state: current, data: { fog_of_war: 'applied', text: 'Dóm FORTRESS_JSON rain' } };
  assert.deepEqual(decode(reply), reply);
  for (const bad of ['', 'DFHack ready', 'FORTRESS_JSON {', 'FORTRESS_JSON null', 'FORTRESS_JSON []',
    'FORTRESS_JSON {}', 'FORTRESS_JSON {"state":{"ui":{"mode":"menu"}}}']) {
    assert.throws(() => decodeReply(bad), { code: 'BAD_REPLY' });
  }
  assert.throws(() => decode({ code: 'NO_FORT', error: 'Load a fort.' }), { code: 'NO_FORT' });
  assert.throws(() => decode({ error: 'Unavailable' }), { code: 'SENSOR_ERROR' });
  assert.throws(() => decode({ state: current, data: { fog_of_war: 'bypassed' } }), { code: 'VISIBILITY' });
});

test('executor scopes stored observations and notes to the loaded fort', async (t) => {
  const storage = join(temporaryRoot(t), 'history');
  const current = state();
  const data = { population: 7, food: 30, drinks: 14, events: [
    { id: 3, type: 'RAIN', text: 'It has started raining.', year: 100, tick: 8 },
  ] };
  const calls = [];
  const fake = async (action) => {
    calls.push(action);
    if (action === 'observe') return decode(current);
    assert.equal(action, 'overview');
    return decode({ state: current, data });
  };
  const execute = createExecutor(fake, storage);
  assert.deepEqual((await execute('overview')).data, data);
  assert.equal((await execute('history')).latest, null);
  assert.equal(existsSync(storage), false);
  const first = await execute('check_in');
  assert.deepEqual(first.latest.events, data.events);
  assert.equal(first.latest.tick, 12);
  const note = await execute('note', { text: 'Expand the still.' });
  current.clock.year_tick++;
  data.drinks -= 2;
  assert.equal((await execute('check_in')).changes.drinks, -2);
  const recalled = await createExecutor(fake, storage)('history', { limit: 1 });
  assert.equal(recalled.history.length, 1);
  assert.deepEqual(recalled.notes, [note]);
  assert.deepEqual(calls, ['overview', 'observe', 'overview', 'observe', 'overview', 'observe']);
  current.identity.save = 'region2';
  assert.equal((await execute('history')).latest, null);
  delete current.identity.save;
  await assert.rejects(execute('check_in'), { code: 'NO_SAVE' });
  await assert.rejects(execute('history'), { code: 'NO_FORT' });
  await assert.rejects(execute('note', { text: 'Do not log this.' }), { code: 'NO_FORT' });
});

test('region and preview use only discovered tiles from the requested level and perimeter', async () => {
  const current = state();
  const data = {
    z: 7, origin: [10, 20], size: [4, 3], fog_of_war: 'applied', hidden_tiles: 1,
    grid: ['.~..', 'x#?.', '...S'], liquids: [{ x: 11, y: 20, depth: 5, type: 'water' }],
  };
  const calls = [];
  const execute = createExecutor(async (action, args) => {
    calls.push([action, args]);
    return decode({ state: current, data });
  });
  const region = { x: 10, y: 20, z: 7, width: 4, height: 3 };
  const landmarks = (await execute('region', region)).landmarks;
  assert.equal(landmarks.counts.hidden, 1);
  assert.equal(landmarks.counts.upDownStair, 1);
  const result = await execute('preview', { x: 11, y: 21, z: 7, width: 2, height: 1 });
  assert.deepEqual(calls, [['region', region], ['region', region]]);
  assert.deepEqual(result.state, current);
  assert.deepEqual(result.proposal.counts, { wall: 1, hidden: 1 });
  assert.equal(result.proposal.hazards.north.water.maxObservedDepth, 5);
  assert.equal(result.proposal.adjacent.west.upDownStair, 1);
  assert.equal(result.proposal.adjacent.southeast.stockpile, 1);
  delete data.fog_of_war;
  await assert.rejects(execute('region', region), /fog/i);
});
