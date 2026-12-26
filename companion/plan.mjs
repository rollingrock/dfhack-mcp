const terrain = new Map(Object.entries({
  '?': 'hidden', '#': 'wall', ',': 'soilWall', '.': 'floor', '+': 'builtFloor',
  F: 'fortification', r: 'ramp', v: 'rampTop', T: 'tree', ' ': 'openSpace',
  '<': 'upStair', '>': 'downStair', x: 'upDownStair', '~': 'waterOrBrook', '%': 'magma',
  W: 'workshopOrFurnace', S: 'stockpile', M: 'machine', n: 'furniture',
}));
const landmarks = [
  'upDownStair', 'upStair', 'downStair', 'magma', 'water', 'waterOrBrook',
  'workshopOrFurnace', 'stockpile', 'machine', 'fortification', 'openSpace',
  'ramp', 'rampTop', 'furniture', 'tree',
];
const valid = (n) => Number.isSafeInteger(n) && n >= 0;
const within = ({ x0, x1, y0, y1 }, x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const tally = (counts, key) => { counts[key] = (counts[key] ?? 0) + 1; };

function rectangle(x, y, w, h, max) {
  if (![x, y, w, h].every(valid) || !w || !h || w > max || h > max ||
      !valid(x + w) || !valid(y + h)) {
    throw new RangeError(`Expected nonnegative integer coordinates and dimensions from 1 to ${max}`);
  }
  return { x0: x, y0: y, x1: x + w - 1, y1: y + h - 1 };
}

function observe(region) {
  if (region?.fog_of_war !== 'applied') throw new Error('Fog of war must be applied');
  const { z, origin, size, grid, liquids } = region;
  if (!valid(z) || !Array.isArray(origin) || !Array.isArray(size) ||
      !Array.isArray(grid) || grid.length !== size[1]) throw new Error('Invalid tile region');
  const [w, h] = size;
  const bounds = rectangle(origin[0], origin[1], w, h, 100);
  const { x0, y0 } = bounds;
  const tiles = [];
  for (const row of grid) {
    if (typeof row !== 'string' || row.length !== w) throw new Error('Invalid grid width');
    for (let i = 0; i < w; i++) tiles.push({ kind: terrain.get(row[i]) ?? 'unknown' });
  }
  const at = (x, y) => within(bounds, x, y) ? tiles[(y - y0) * w + (x - x0)] : undefined;
  const hidden = tiles.filter((tile) => tile.kind === 'hidden').length;
  if (region.hidden_tiles != null && region.hidden_tiles !== hidden)
    throw new Error('Hidden tile count does not match grid');

  // The Lua query paints buildings over liquid glyphs after collecting depths.
  for (const flow of Array.isArray(liquids) ? liquids : []) {
    if (!valid(flow?.x) || !valid(flow.y) || !['water', 'magma'].includes(flow.type) ||
        !valid(flow.depth) || flow.depth < 1 || flow.depth > 7) continue;
    const tile = at(flow.x, flow.y);
    if (!tile || tile.kind === 'hidden') continue;
    tile.liquid = flow.type;
    tile.depth = flow.depth;
    if (tile.kind === 'waterOrBrook' || tile.kind === 'magma') tile.kind = flow.type;
  }
  const limits = [
    'One observed level only. Hidden terrain, support, access, aquifers and other levels are unassessed.',
    'Wall symbols do not establish mineability. This is not a safety check.',
  ];
  if (region.truncated) limits.push('Only the returned portion of the request is visible.');
  if (region.liquids_truncated) limits.push('Liquid details are incomplete. Buildings may hide flows.');
  return { z, bounds, at, limits };
}

function group(groups, kind, x, y, depth) {
  const entry = groups[kind] ??= { count: 0, samples: [] };
  entry.count++;
  if (entry.samples.length < 6) entry.samples.push([x, y]);
  if (depth) entry.maxObservedDepth = Math.max(entry.maxObservedDepth ?? 0, depth);
}

function direction(x, y, { x0, y0, x1, y1 }) {
  const ns = y < y0 ? 'north' : y > y1 ? 'south' : '';
  const ew = x < x0 ? 'west' : x > x1 ? 'east' : '';
  return ns + ew || 'center';
}

/** Preview a rectangle in absolute map coordinates, including its one-tile border. */
export function preview(region, { x, y, width, height }) {
  const { z, bounds: observed, at, limits } = observe(region);
  const bounds = rectangle(x, y, width, height, 31);
  if (!within(observed, x, y) || !within(observed, bounds.x1, bounds.y1))
    throw new RangeError('Footprint outside the observed region');
  const counts = {}, adjacent = {}, obstructions = {}, hazards = {};
  for (let ty = y - 1; ty <= bounds.y1 + 1; ty++) {
    for (let tx = x - 1; tx <= bounds.x1 + 1; tx++) {
      const tile = at(tx, ty);
      const side = direction(tx, ty, bounds);
      const inside = side === 'center';
      const kind = tile?.kind ?? 'unobserved';
      tally(inside ? counts : (adjacent[side] ??= {}), kind);
      if (!tile || kind === 'hidden') continue;
      if (inside && !['wall', 'soilWall', 'floor', 'waterOrBrook', 'water', 'magma', 'openSpace'].includes(kind))
        group(obstructions, kind, tx, ty);
      const hazard = tile.liquid ?? kind;
      if (['openSpace', 'waterOrBrook', 'water', 'magma'].includes(hazard)) {
        group(hazards[inside ? 'inside' : side] ??= {}, hazard, tx, ty, tile.depth);
      }
    }
  }
  if (counts.hidden) limits.push('Hidden tiles inside the footprint are unresolved.');
  if (Object.values(adjacent).some((side) => side.hidden || side.unobserved))
    limits.push('The surrounding ring is only partly observed.');
  return { z, bounds, counts, obstructions, hazards, adjacent, limits };
}

function clusters(kind, cells, bounds) {
  const areas = [];
  const dx = Math.round((bounds.x1 - bounds.x0 + 1) / 3);
  const dy = Math.round((bounds.y1 - bounds.y0 + 1) / 3);
  const middle = {
    x0: bounds.x0 + dx, x1: bounds.x1 - dx, y0: bounds.y0 + dy, y1: bounds.y1 - dy,
  };
  for (const [key, start] of cells) {
    cells.delete(key);
    const [x, y] = start;
    const box = { x0: x, y0: y, x1: x, y1: y };
    const queue = [start];
    for (const [cx, cy] of queue) {
      box.x0 = Math.min(box.x0, cx);
      box.x1 = Math.max(box.x1, cx);
      box.y1 = Math.max(box.y1, cy);
      for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) {
        const id = nx + ',' + ny;
        if (cells.has(id)) {
          queue.push(cells.get(id));
          cells.delete(id);
        }
      }
    }
    areas.push({ kind, tiles: queue.length, bounds: box, anchor: start, direction: direction(x, y, middle) });
  }
  return areas.sort((a, b) => b.tiles - a.tiles);
}

/** Summarize observed landmarks as groups of orthogonally connected tiles. */
export function describe(region) {
  const { z, bounds, at, limits } = observe(region);
  const counts = {};
  const byKind = new Map(landmarks.map((kind) => [kind, new Map()]));
  for (let y = bounds.y0; y <= bounds.y1; y++) {
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      const tile = at(x, y);
      tally(counts, tile.kind);
      for (const key of [tile.kind, tile.liquid]) byKind.get(key)?.set(x + ',' + y, [x, y]);
    }
  }
  const areas = [], extra = [];
  for (const [kind, cells] of byKind) {
    if (!cells.size) continue;
    const [first, ...rest] = clusters(kind, cells, bounds);
    areas.push(first);
    extra.push(...rest);
  }
  const room = 32 - areas.length;
  areas.push(...extra.slice(0, room));
  limits.push('Bounds enclose visible groups, not individual buildings. A group can contain gaps.');
  return {
    z, bounds, counts, areas, omittedAreas: Math.max(0, extra.length - room),
    orientation: 'Absolute coordinates from the northwest. X increases east, Y south. Directions locate anchors within this window.',
    limits,
  };
}
