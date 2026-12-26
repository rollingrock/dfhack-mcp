import { createHash } from 'node:crypto';
import {
  closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';

const MAX_CHECKS = 120;
const MAX_NOTES = 256;
const MAX_EVENTS = 12;
const metrics = [
  'population', 'drinks', 'food', 'prepared_meals', 'wood', 'beds', 'stressed', 'unmetNeeds', 'suspendedJobs',
  'visibleThreats',
];

function label(value, name, max = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new TypeError(`${name} must be a nonempty string of at most ${max} characters`);
  return value;
}

function count(value, name) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new TypeError(`${name} must be a nonnegative integer`);
  return value;
}

function location(root, id) {
  if (!isAbsolute(root)) throw new TypeError('History root must be an absolute path');
  const identity = {
    world: label(id.world, 'world'), site: label(id.site, 'site'), save: label(id.save, 'save'),
  };
  const key = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return { identity, file: join(root, `fort-${key}.json`) };
}

function load({ identity, file }) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, identity, history: [], notes: [] };
    throw error;
  }
  if (data?.version !== 1 || !Array.isArray(data.history) || !Array.isArray(data.notes) ||
      Object.keys(identity).some(key => data.identity?.[key] !== identity[key]))
    throw new Error('Unrecognized fortress history or mismatched save identity');
  return data;
}

function update(root, id, edit) {
  const target = location(root, id);
  mkdirSync(root, { recursive: true });
  const staging = target.file + '.tmp';
  const fd = openSync(staging, 'wx');
  try {
    let result, data;
    try {
      data = load(target);
      result = edit(data);
      if (result) {
        writeFileSync(fd, JSON.stringify(data) + '\n');
        fsyncSync(fd);
      }
    } finally {
      closeSync(fd);
    }
    if (!result) {
      rmSync(staging);
      return view(data);
    }
    renameSync(staging, target.file);
    return result;
  } catch (error) {
    rmSync(staging, { force: true });
    throw error;
  }
}

function summaries(events, limit = MAX_EVENTS) {
  const unique = new Map();
  for (const event of events) {
    if (!event || event.announced === false || event.announcement === false ||
        event.flags?.announcement === false) continue;
    const { id, year, tick, type, text } = event;
    if (![id, year, tick].every(n => Number.isSafeInteger(n) && n >= 0) ||
        typeof type !== 'string' || !type.trim() || typeof text !== 'string' || !text.trim() ||
        unique.has(id)) continue;
    unique.set(id, {
      id, type: type.slice(0, 80).trim(), year, tick,
      text: text.replace(/\s+/gu, ' ').trim().slice(0, 320).toWellFormed(),
    });
  }
  return [...unique.values()].sort((a, b) => b.year - a.year || b.tick - a.tick || b.id - a.id)
    .slice(0, limit);
}

function observation(snapshot, previous) {
  const { year, tick, observedAt } = snapshot;
  if (typeof observedAt !== 'string' || observedAt.length > 64 || !Number.isFinite(Date.parse(observedAt)))
    throw new TypeError('observedAt must be an ISO timestamp');
  count(year, 'year');
  count(tick, 'tick');
  const rewound = !!previous && (year < previous.year || (year === previous.year && tick < previous.tick));
  const timeline = (previous?.timeline ?? 1) + Number(rewound);
  const entry = { year, tick, observedAt, timeline, rewound };
  for (const name of metrics) {
    if (snapshot[name] != null || ['population', 'drinks', 'food'].includes(name))
      entry[name] = count(snapshot[name], name);
  }
  return entry;
}

function warningsFor(latest, changes) {
  const warnings = [];
  if (!latest) return warnings;
  if (latest.rewound) warnings.push('Earlier in-game date loaded. Starting a new trend.');
  if (latest.visibleThreats) warnings.push(`Visible threats reported (${latest.visibleThreats}).`);
  for (const resource of ['drinks', 'food']) {
    if (latest[resource] === 0 && latest.population > 0) warnings.push(`No ${resource} counted.`);
    else if (changes?.[resource] < 0)
      warnings.push(`Stored ${resource} fell by ${-changes[resource]} since the previous check.`);
  }
  if (latest.beds < latest.population)
    warnings.push(`${latest.beds} beds for ${latest.population} residents. Check sleeping arrangements.`);
  if (latest.stressed) warnings.push(`${latest.stressed} stressed. Review recent thoughts.`);
  if (latest.unmetNeeds) warnings.push(`Unmet needs reported (${latest.unmetNeeds}).`);
  if (latest.suspendedJobs) warnings.push(`Suspended jobs reported (${latest.suspendedJobs}).`);
  return warnings;
}

function differences(latest, previous) {
  if (!previous || previous.timeline !== latest.timeline) return null;
  const changes = {};
  for (const name of metrics) {
    if (latest[name] != null && previous[name] != null) changes[name] = latest[name] - previous[name];
  }
  return changes;
}

function view({ identity, history, notes }, limit = 5) {
  const [latest = null, previous] = history;
  const changes = differences(latest, previous);
  return { identity, latest, changes, warnings: warningsFor(latest, changes), history: history.slice(0, limit), notes };
}

export function record(root, snapshot, { automatic = false } = {}) {
  return update(root, snapshot.identity, data => {
    const previous = data.history[0];
    const entry = observation(snapshot, previous);
    if (!automatic) entry.milestone = true;
    const events = Array.isArray(snapshot.events) ? snapshot.events : [];
    if (previous && entry.year === previous.year && entry.tick === previous.tick &&
        metrics.every(key => entry[key] === previous[key])) {
      const merged = summaries([...events, ...(previous.events ?? [])]);
      const same = JSON.stringify(merged) === JSON.stringify(previous.events ?? []);
      if (same && (automatic || previous.milestone)) return null;
      if (!automatic || !previous.milestone) {
        if (!automatic) previous.milestone = true;
        previous.events = merged;
        return view(data);
      }
    }
    entry.events = summaries(events);
    data.history.unshift(entry);
    if (data.history.length > MAX_CHECKS) data.history.length = MAX_CHECKS;
    return view(data);
  });
}

function announcementsSince(start, readings, limit) {
  const seen = new Set((start.events ?? []).map(event => event.id));
  const collected = [];
  let possibleGap = false;
  for (const reading of readings) {
    const events = summaries(Array.isArray(reading.events) ? reading.events : []);
    if (events.length === MAX_EVENTS && events.every(event => !seen.has(event.id)))
      possibleGap = true;
    for (const event of events) {
      if (event.year < start.year || (event.year === start.year && event.tick < start.tick)) continue;
      if (!seen.has(event.id)) collected.push(event);
      seen.add(event.id);
    }
  }
  const events = summaries(collected, limit);
  return { events, omitted_events: collected.length - events.length, possible_event_gap: possibleGap };
}

function interimExtremes(start, samples, latest) {
  const interim = {};
  for (const name of ['drinks', 'food', 'visibleThreats', 'stressed', 'suspendedJobs']) {
    if (start[name] == null || latest[name] == null) continue;
    const low = name === 'drinks' || name === 'food';
    let value = low ? Math.min(start[name], latest[name]) : Math.max(start[name], latest[name]);
    for (const sample of samples) {
      if (sample[name] == null || (low ? sample[name] >= value : sample[name] <= value)) continue;
      value = sample[name];
      interim[name] = { [low ? 'minimum' : 'maximum']: value, year: sample.year, tick: sample.tick };
    }
  }
  return interim;
}

export function recap(root, snapshot, limit = MAX_EVENTS) {
  const { identity, history } = load(location(root, snapshot.identity));
  const latest = observation(snapshot, history[0]);
  const samples = [];
  for (const entry of history) {
    if (entry.timeline !== latest.timeline) break;
    samples.push(entry);
    if (entry.milestone) break;
  }
  const start = samples.pop();
  const changes = differences(latest, start);
  const result = { identity, latest, changes, warnings: warningsFor(latest, null), baseline: null };
  if (!start) return result;
  const { year, tick, observedAt } = start;
  samples.reverse();
  return {
    ...result,
    baseline: { year, tick, observedAt, source: start.milestone ? 'check_in' : 'oldest_available' },
    interim: interimExtremes(start, samples, latest),
    ...announcementsSince(start, [...samples, snapshot], count(limit, 'limit')),
  };
}

export function recall(root, identity, limit = 5) {
  return view(load(location(root, identity)), count(limit, 'limit'));
}

export function addNote(root, identity, text) {
  const message = label(text, 'note', 1000).trim();
  return update(root, identity, data => {
    if (data.notes.length >= MAX_NOTES) throw new Error('Note limit reached. Existing notes are unchanged.');
    const latest = data.history[0];
    const note = { text: message, observedAt: new Date().toISOString() };
    if (latest) Object.assign(note, { year: latest.year, tick: latest.tick, timeline: latest.timeline });
    data.notes.unshift(note);
    return note;
  });
}
