import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addNote, recall, recap, record } from './history.mjs';

const identity = { world: 'The World', site: 'Copperhall', save: 'region1' };
const base = {
  identity, observedAt: '2026-12-25T12:00:00.000Z', year: 100, tick: 12,
  population: 7, drinks: 50, food: 25,
};

function temp(t) {
  const directory = mkdtempSync(join(tmpdir(), 'df-history-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'observations');
}

test('empty recall is side-effect free, and named notes can predate the first check', t => {
  const root = temp(t);
  assert.deepEqual(recall(root, identity), {
    identity, latest: null, changes: null, history: [], notes: [], warnings: [],
  });
  assert.equal(existsSync(root), false);
  const note = addNote(root, identity, '  Find a room for Urist.  ');
  assert.equal(note.text, 'Find a room for Urist.');
  assert.equal(note.year, undefined);
  const first = record(root, base);
  assert.equal(first.changes, null);
  assert.deepEqual(first.warnings, []);
  assert.deepEqual(first.notes, [note]);
  assert.deepEqual(first, recall(root, identity));
});

test('compares measured counters and retains only selected data', t => {
  const root = temp(t);
  record(root, { ...base, beds: 4, events: ['SECRET'], raw: { report: 'SECRET' } });
  const second = record(root, {
    ...base, tick: 45, population: 9, drinks: 41, food: 0, beds: 7, stressed: 2,
    unmetNeeds: 1, suspendedJobs: 4, private: 'SECRET',
  });
  assert.deepEqual(second.changes, { population: 2, drinks: -9, food: -25, beds: 3 });
  for (const word of ['drinks fell by 9', 'No food', '7 beds', 'stressed', 'Unmet needs', 'Suspended jobs'])
    assert.ok(second.warnings.some(w => w.includes(word)), word);
  assert.deepEqual(recall(root, identity, 1).history, [second.latest]);
  assert.deepEqual(recall(root, identity, 0).changes, second.changes);
  assert.doesNotMatch(readFileSync(join(root, readdirSync(root)[0]), 'utf8'), /SECRET/);
});

test('separates saves, sites and worlds even with path-like names', t => {
  const root = temp(t);
  const ids = [identity, { ...identity, world: '../world' }, { ...identity, site: 'C:\\other' },
    { ...identity, save: 'region2' }];
  for (const [index, id] of ids.entries()) {
    record(root, { ...base, identity: id, food: index });
    addNote(root, id, 'Goal ' + index);
  }
  assert.equal(readdirSync(root).length, ids.length);
  for (const [index, id] of ids.entries()) {
    const state = recall(root, id);
    assert.equal(state.latest.food, index);
    assert.deepEqual(state.notes.map(n => n.text), ['Goal ' + index]);
    assert.equal(state.history.length, 1);
  }
});

test('tracks logs and meals independently, without inferring zero for older saves', t => {
  const root = temp(t);
  record(root, base);
  const first = record(root, { ...base, tick: 24, wood: 3, prepared_meals: 0 });
  assert.equal(first.changes.wood, undefined);
  assert.equal(first.changes.prepared_meals, undefined);
  const next = record(root, { ...base, tick: 48, wood: 2, prepared_meals: 5 });
  assert.equal(next.changes.food, 0);
  assert.equal(next.changes.wood, -1);
  assert.equal(next.changes.prepared_meals, 5);
});

test('year boundaries preserve trends, rollbacks keep previous observations and notes', t => {
  const root = temp(t);
  record(root, base);
  const afterNewYear = record(root, { ...base, year: 101, tick: 3, food: 22 });
  assert.equal(afterNewYear.changes.food, -3);
  const goal = addNote(root, identity, 'Build a still');
  assert.equal(goal.timeline, 1);
  assert.equal(goal.year, 101);
  const rewound = record(root, { ...base, year: 101, tick: 1 });
  assert.equal(rewound.latest.timeline, 2);
  assert.equal(rewound.latest.rewound, true);
  assert.equal(rewound.changes, null);
  assert.deepEqual(rewound.history[1], afterNewYear.latest);
  const older = record(root, { ...base, year: 99 });
  assert.equal(older.latest.timeline, 3);
  assert.equal(older.changes, null);
  const current = record(root, { ...base, year: 99, tick: 14, drinks: 52 });
  assert.equal(current.changes.drinks, 2);
  assert.deepEqual(current.notes, [goal]);
});

test('bounded history retains latest checks and objective notes', t => {
  const root = temp(t);
  const goal = addNote(root, identity, 'Reserve plump helmets for brewing.');
  for (let tick = 0; tick < 123; tick++) record(root, { ...base, tick });
  const saved = recall(root, identity, 1000);
  assert.equal(saved.history.length, 120);
  assert.equal(saved.history.at(-1).tick, 3);
  assert.equal(saved.latest.tick, 122);
  assert.equal(recall(root, identity).history.length, 5);
  assert.deepEqual(saved.notes, [goal]);
});

test('paused reads keep the original check time and merge new public announcements', t => {
  const root = temp(t);
  const brew = { id: 11, type: 'CANCEL_JOB', year: 100, tick: 10, text: 'Needs a barrel.' };
  const first = record(root, { ...base, events: [brew] });
  const paused = { ...base, observedAt: '2026-12-25T12:02:00.000Z' };
  assert.deepEqual(record(root, paused), first);
  const arrival = { ...brew, id: 12, tick: 11, type: 'MIGRANT', text: 'Migrants arrived.' };
  const updated = record(root, { ...paused, events: [arrival, brew, arrival] });
  assert.equal(updated.history.length, 1);
  assert.equal(updated.latest.observedAt, base.observedAt);
  assert.deepEqual(updated.latest.events, [arrival, brew]);
  assert.deepEqual(recall(root, identity), updated);
  assert.equal(record(root, { ...paused, drinks: 30 }).changes.drinks, -20);
  assert.equal(record(root, { ...paused, drinks: 30, tick: 13 }).history.length, 3);
});

const automatic = { automatic: true };
function announcement(id, tick = id) {
  return { id, tick, year: 100, type: 'CANCEL_JOB', text: 'Needs a barrel.' };
}

test('recap compares with a milestone and catches recovered shortages and transitory threats', t => {
  const root = temp(t);
  const start = { ...base, visibleThreats: 0, suspendedJobs: 0, events: [announcement(10)] };
  assert.equal(recap(root, start).baseline, null);
  assert.equal(existsSync(root), false);
  record(root, start);
  record(root, { ...start, tick: 18, drinks: 0, visibleThreats: 2,
    events: [announcement(14), announcement(10)] }, automatic);
  record(root, { ...start, tick: 23, drinks: 34, suspendedJobs: 1,
    events: [announcement(22), announcement(14)] }, automatic);
  const before = recall(root, identity);
  const live = { ...start, drinks: 51, tick: 41, events: [announcement(40), announcement(22),
    { ...announcement(38), text: 'SECRET', announcement: false }, announcement(9)] };
  const result = recap(root, live);
  assert.equal(result.baseline.source, 'check_in');
  assert.equal(result.baseline.tick, 12);
  assert.equal(result.changes.drinks, 1);
  assert.deepEqual(result.interim, {
    drinks: { minimum: 0, year: 100, tick: 18 },
    visibleThreats: { maximum: 2, year: 100, tick: 18 },
    suspendedJobs: { maximum: 1, year: 100, tick: 23 },
  });
  assert.deepEqual(result.events.map(e => e.id), [40, 22, 14]);
  assert.equal(recap(root, live, 1).omitted_events, 2);
  assert.deepEqual(recall(root, identity), before);
  assert.equal(recap(root, { ...live, identity: { ...identity, save: 'other' } }).baseline, null);
  record(root, live);
  assert.deepEqual(recap(root, live).events, []);
});

test('paused watcher samples cannot move a milestone or hide an announcement', t => {
  const root = temp(t);
  record(root, base, automatic);
  assert.equal(recap(root, base).baseline.source, 'oldest_available');
  record(root, base);
  assert.equal(recall(root, identity).history.length, 1);
  const sample = { ...base, events: [announcement(20, 12)] };
  record(root, sample, automatic);
  record(root, sample, automatic);
  assert.equal(recall(root, identity).history.length, 2);
  assert.deepEqual(recap(root, sample).events, sample.events);
  record(root, sample);
  assert.deepEqual(recap(root, sample).events, []);
});

test('recap flags saturated event windows and refuses comparisons across rollbacks', t => {
  const root = temp(t);
  record(root, base);
  const events = Array.from({ length: 12 }, (_, i) => announcement(30 + i));
  record(root, { ...base, tick: 50, events }, automatic);
  const full = recap(root, { ...base, tick: 55, events });
  assert.equal(full.possible_event_gap, true);
  assert.equal(full.events.length, 12);
  const rewind = recap(root, { ...base, tick: 20 });
  assert.equal(rewind.changes, null);
  assert.equal(rewind.latest.rewound, true);
  assert.equal(rewind.baseline, null);
  record(root, { ...base, tick: 20 }, automatic);
  const after = recap(root, { ...base, tick: 55, food: 11 });
  assert.equal(after.baseline.source, 'oldest_available');
  assert.equal(after.changes.food, -14);
  assert.deepEqual(after.events, []);
});

test('retains only bounded, selected announcement fields in descending date order', t => {
  const root = temp(t);
  const events = Array.from({ length: 18 }, (_, id) => ({
    id, year: 100, tick: id, type: 'ARRIVAL', text: 'X'.repeat(500), details: 'SECRET',
  }));
  const hidden = { ...events[0], id: 50, tick: 50, text: 'SECRET' };
  const saved = record(root, { ...base, tick: 55, events: [
    ...events, { ...hidden, announced: false }, { ...hidden, flags: { announcement: false } },
    { text: 'SECRET' }, 'SECRET', null,
  ] });
  assert.equal(saved.latest.events.length, 12);
  assert.equal(saved.latest.events[0].id, 17);
  assert.equal(saved.latest.events.at(-1).id, 6);
  assert.equal(saved.latest.events[0].text.length, 320);
  assert.doesNotMatch(readFileSync(join(root, readdirSync(root)[0]), 'utf8'), /SECRET/);
});

test('invalid writes, busy staging, and damaged JSON never overwrite history', t => {
  const root = temp(t);
  const first = record(root, base);
  assert.throws(() => recall('relative', identity), /absolute/);
  assert.throws(() => recall(root, identity, -1), /limit/);
  assert.throws(() => addNote(root, identity, '  '), /note/);
  assert.throws(() => addNote(root, identity, 'X'.repeat(1001)), /note/);
  assert.throws(() => record(root, { ...base, drinks: -1 }), /drinks/);
  assert.throws(() => record(root, { ...base, observedAt: null }), /observedAt/);
  assert.deepEqual(recall(root, identity), first);
  const file = join(root, readdirSync(root)[0]);
  writeFileSync(file + '.tmp', 'in progress');
  assert.throws(() => record(root, base), { code: 'EEXIST' });
  assert.equal(readFileSync(file + '.tmp', 'utf8'), 'in progress');
  assert.deepEqual(recall(root, identity), first);
  rmSync(file + '.tmp');
  writeFileSync(file, '{bad');
  assert.throws(() => addNote(root, identity, 'Do not overwrite'), SyntaxError);
  assert.equal(readFileSync(file, 'utf8'), '{bad');
  assert.equal(readdirSync(root).length, 1);
});
