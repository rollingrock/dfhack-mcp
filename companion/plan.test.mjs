import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describe, preview } from './plan.mjs';

function region(grid, extras = {}) {
  return { grid, size: [grid[0].length, grid.length], z: 9, origin: [10, 20],
    fog_of_war: 'applied', liquids: [], ...extras };
}

const plan = { x: 11, y: 21, width: 3, height: 2 };
const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

test('northwest origin, inclusive bounds, obstacles and eight neighboring directions', () => {
  const window = region(['%~...', '.#,Sn', '<.?Wx', '... .'], {
    liquids: [
      { x: 11, y: 20, type: 'water', depth: 7 },
      { x: 13, y: 22, type: 'water', depth: 2 },
      { x: 12, y: 22, type: 'magma', depth: 4 },
      { x: 15, y: 25, type: 'water', depth: 5 },
    ],
  });
  const original = structuredClone(window);
  const report = preview(window, plan);
  assert.deepEqual(report.bounds, { x0: 11, y0: 21, x1: 13, y1: 22 });
  assert.deepEqual(report.counts, {
    wall: 1, soilWall: 1, stockpile: 1, floor: 1, hidden: 1, workshopOrFurnace: 1,
  });
  assert.equal(Object.keys(report.adjacent).length, 8);
  assert.equal(Object.values(report.adjacent).map(sum).reduce((a, b) => a + b), 14);
  assert.deepEqual(report.adjacent.east, { furniture: 1, upDownStair: 1 });
  assert.equal(report.adjacent.west.upStair, 1);
  assert.deepEqual(report.obstructions.stockpile.samples, [[13, 21]]);
  assert.equal(report.obstructions.workshopOrFurnace.count, 1);
  assert.equal(report.hazards.north.water.maxObservedDepth, 7);
  assert.equal(report.hazards.northwest.magma.count, 1);
  assert.equal(report.hazards.south.openSpace.count, 1);
  assert.deepEqual(report.hazards.inside, { water: {
    count: 1, samples: [[13, 22]], maxObservedDepth: 2,
  } });
  assert.deepEqual(window, original);
});

test('rejects bypassed fog, inconsistent metadata and out-of-window plans', () => {
  const window = region(['.?.']);
  const one = { x: 12, y: 20, width: 1, height: 1 };
  for (const bad of [
    { fog_of_war: 'bypassed' }, { fog_of_war: undefined }, { hidden_tiles: 0 },
    { grid: ['.'] }, { z: null }, { size: [3, 2] }, { origin: [-1, 20] },
  ]) {
    assert.throws(() => preview({ ...window, ...bad }, one));
    assert.throws(() => describe({ ...window, ...bad }));
  }
  for (const bad of [{ x: 9 }, { y: 21 }, { width: 2 }, { height: 0 }, { x: 10.5 }, { y: '20' }])
    assert.throws(() => preview(window, { ...one, ...bad }), RangeError);
  assert.deepEqual(preview(window, one).counts, { floor: 1 });
});

test('maximum footprint has exact counts without extrapolating beyond the fog or edge', () => {
  const window = region(Array(32).fill('T'.repeat(31) + '?'), { origin: [0, 0] });
  const maximum = { x: 0, y: 0, width: 31, height: 31 };
  const report = preview(window, maximum);
  assert.equal(report.counts.tree, 961);
  assert.equal(report.obstructions.tree.count, 961);
  assert.equal(report.obstructions.tree.samples.length, 6);
  assert.deepEqual(report.adjacent.west, { unobserved: 31 });
  assert.deepEqual(report.adjacent.east, { hidden: 31 });
  assert.equal(report.limits.some((line) => line.includes('partly observed')), true);
  assert.throws(() => preview(window, { ...maximum, width: 32 }), RangeError);
  assert.throws(() => preview(window, { ...maximum, height: 32 }), RangeError);
});

test('describes separated groups, nonrectangular shapes and liquid overlays without revealing fog', () => {
  const window = region(['WWS??', 'W.S..', '..x..', '..?.W', '~.%S.'], {
    hidden_tiles: 3, liquids_truncated: true, truncated: true,
    liquids: [
      { x: 10, y: 20, type: 'water', depth: 3 },
      { x: 12, y: 23, type: 'water', depth: 5 },
      { x: 99, y: 22, type: 'water', depth: 3 },
    ],
  });
  const { counts, areas, omittedAreas, limits } = describe(window);
  assert.equal(sum(counts), 25);
  assert.equal(counts.hidden, 3);
  assert.equal(omittedAreas, 0);
  const workshops = areas.filter((a) => a.kind === 'workshopOrFurnace');
  assert.equal(workshops.length, 2);
  assert.deepEqual(workshops[0], {
    kind: 'workshopOrFurnace', tiles: 3, anchor: [10, 20], direction: 'northwest',
    bounds: { x0: 10, y0: 20, x1: 11, y1: 21 },
  });
  assert.equal(workshops[1].direction, 'southeast');
  assert.equal(areas.find((a) => a.kind === 'upDownStair').direction, 'center');
  assert.equal(areas.find((a) => a.kind === 'stockpile').tiles, 2);
  assert.equal(areas.find((a) => a.kind === 'waterOrBrook').direction, 'southwest');
  assert.deepEqual(areas.filter((a) => a.kind === 'water').map((a) => a.anchor), [[10, 20]]);
  assert.ok(limits.some((s) => s.includes('incomplete')));
});

test('bounds the response even with thousands of disconnected patches', () => {
  const window = region(Array.from({ length: 100 }, (_, i) => (i % 2 ? '.S' : 'S.').repeat(50)));
  const report = describe(window);
  assert.equal(report.areas.length, 32);
  assert.equal(report.omittedAreas, 4968);
  assert.equal(report.counts.stockpile, 5000);
  assert.equal(report.areas.every((a) => a.tiles === 1), true);
});

test('supports the upstream tile_region fixture', () => {
  const window = JSON.parse(readFileSync(new URL('../test/golden/tile_region.json', import.meta.url)));
  const result = describe(window);
  assert.equal(sum(result.counts), window.size[0] * window.size[1]);
  assert.equal(result.counts.hidden, window.hidden_tiles);
  assert.ok(result.areas.some((a) => a.kind === 'downStair'));
});
