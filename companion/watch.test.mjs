import test from 'node:test';
import assert from 'node:assert/strict';
import { watch } from './watch.mjs';

const data = {
  identity: { world: 'Boulders', site: 'Copperhall', save: 'region1' },
  latest: { year: 99, tick: 30, timeline: 1, population: 7, food: 15, drinks: 20, beds: 5 },
  warnings: ['Short on beds.'],
};

async function simulate(results) {
  const controller = new AbortController();
  const lines = [];
  let index = 0;
  await watch(async () => {
    const current = results[index++];
    if (current.code) throw current;
    return current;
  }, {
    signal: controller.signal,
    write: line => lines.push(line),
    sleep: async ms => {
      assert.equal(ms, 60000);
      if (index === results.length) controller.abort();
    },
  });
  return lines;
}

test('logs changes and trends once, ignoring clock changes and repeated warnings', async () => {
  const changed = {
    ...data, latest: { ...data.latest, food: 17, drinks: 18 },
    changes: { food: 2, drinks: -2 },
  };
  const lines = await simulate([
    data, { ...data, latest: { ...data.latest, tick: 500 } }, changed,
    { ...changed, changes: { food: 0, drinks: 0 } }, { ...changed, warnings: [] },
  ]);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /Copperhall.*Residents 7.*Food 15.*Drinks 20.*Beds 5.*Short on beds/);
  assert.match(lines[1], /Food 17 \(\+2\).*Drinks 18 \(-2\)/);
  assert.doesNotMatch(lines[1], /Short on beds/);
  assert.match(lines[2], /Warnings cleared/);
});

test('reports each waiting state once and resumes after connection or save changes', async () => {
  const noFort = { code: 'NO_FORT' };
  const offline = { code: 'NOT_CONNECTED' };
  const lines = await simulate([
    data, offline, offline, noFort, noFort, data,
    { ...data, identity: { ...data.identity, save: 'region2' } },
    { ...data, latest: { ...data.latest, timeline: 2 }, warnings: ['Earlier date loaded.'] },
  ]);
  assert.equal(lines.length, 6);
  assert.match(lines[1], /Waiting for DFHack/);
  assert.match(lines[2], /Waiting for a fortress/);
  assert.match(lines[3], /region1/);
  assert.match(lines[4], /region2/);
  assert.match(lines[5], /Earlier date loaded/);
});

test('announcements appear once despite unchanged counters, pauses and a reconnect', async () => {
  function events(...items) {
    return { ...data, latest: { ...data.latest, events: items } };
  }
  const past = { id: 1, text: 'Already known.' };
  const first = { id: 2, text: 'Needs a barrel.\n\u001b[31m' };
  const second = { id: 3, text: 'Migrants arrived.' };
  const current = events(second, first, past);
  const lines = await simulate([
    events(past), events(first, past), events(first, past),
    { code: 'NOT_CONNECTED' }, current, current,
    { ...current, identity: { ...data.identity, site: 'Elsewhere' } },
    { ...current, latest: { ...current.latest, timeline: 2 } },
  ]);
  const announcements = lines.filter(line => line.includes('Announcement |'));
  assert.equal(announcements.length, 2);
  assert.match(announcements[0], /Needs a barrel/);
  assert.match(announcements[1], /Migrants arrived/);
  for (const line of lines) assert.doesNotMatch(line, /Already known|[\r\n\u001b]/);
});

test('rejects unsafe polling intervals before the first check', async () => {
  let calls = 0;
  for (const intervalSeconds of [0, -10, 14, 19.1, NaN, 86401])
    await assert.rejects(watch(() => calls++, { intervalSeconds }), RangeError);
  assert.equal(calls, 0);
});

test('aborting interrupts a real timer and suppresses any late result', { timeout: 2000 }, async () => {
  const controller = new AbortController();
  let checks = 0;
  await watch(async () => { checks++; return data; }, {
    signal: controller.signal, write: () => setImmediate(() => controller.abort()),
  });
  assert.equal(checks, 1);
  const next = new AbortController();
  let writes = 0;
  await watch(async () => { next.abort(); return data; }, {
    signal: next.signal, write: () => writes++,
  });
  assert.equal(writes, 0);
});
