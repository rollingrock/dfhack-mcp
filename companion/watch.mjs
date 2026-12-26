import { setTimeout as wait } from 'node:timers/promises';

const counters = {
  population: 'Residents', food: 'Food', prepared_meals: 'Meals', drinks: 'Drinks', wood: 'Logs', beds: 'Beds',
  stressed: 'Stressed', unmetNeeds: 'Unmet needs', suspendedJobs: 'Suspended jobs',
  visibleThreats: 'Visible threats',
};

function clean(value) {
  return String(value).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 240);
}

function reading({ identity, latest, changes, warnings = [] }, previous, resumed) {
  const fort = JSON.stringify([identity.world, identity.site, identity.save, latest.timeline]);
  const sameFort = previous?.fort === fort;
  const fields = [];
  const values = [];
  for (const [key, label] of Object.entries(counters)) {
    const value = latest[key];
    values.push(value);
    if (value == null) continue;
    const delta = changes?.[key];
    const trend = delta ? ` (${delta > 0 ? '+' : ''}${delta})` : '';
    fields.push(`${label} ${value}${trend}`);
  }
  const signature = JSON.stringify(values);
  const alerts = new Set(warnings.map(clean));
  const fresh = [...alerts].filter(message => !sameFort || !previous.alerts.has(message));
  const fewer = sameFort && previous.alerts.size > alerts.size;
  const changed = resumed || !sameFort || previous.signature !== signature || fresh.length || fewer;
  const site = /^\d+$/u.test(identity.site) ? `site ${identity.site}` : clean(identity.site);
  const line = [`${clean(identity.world)} / ${site} (${clean(identity.save)})`, `Year ${latest.year}`, ...fields];
  if (resumed && alerts.size) line.push([...alerts].join(' '));
  else if (fresh.length) line.push(fresh.join(' '));
  else if (fewer) line.push(alerts.size ? [...alerts].join(' ') : 'Warnings cleared.');
  const seen = sameFort ? previous.seen : new Set();
  const announcements = [];
  for (const event of (latest.events ?? []).toReversed()) {
    if (sameFort && !seen.has(event.id)) announcements.push(clean(event.text));
    seen.add(event.id);
  }
  while (seen.size > 60) seen.delete(seen.values().next().value);
  const lines = changed ? [line.join(' | ')] : [];
  for (const text of announcements) lines.push('Announcement | ' + text);
  return { fort, signature, alerts, seen, lines };
}

function failure(error) {
  return error?.code === 'NOT_CONNECTED' ? 'Waiting for DFHack to connect.'
    : error?.code === 'NO_FORT' ? 'Waiting for a fortress to load.'
    : `Check failed. ${clean(error?.message ?? error)}`;
}

export async function watch(check, {
  intervalSeconds = 60, signal, write = console.log, sleep = wait,
} = {}) {
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 15 || intervalSeconds > 86400)
    throw new RangeError('Watch interval must be 15 to 86400 whole seconds');

  let previous, waiting;
  while (!signal?.aborted) {
    let lines;
    try {
      previous = reading(await check(), previous, !!waiting);
      lines = previous.lines;
      waiting = undefined;
    } catch (error) {
      const message = failure(error);
      lines = message === waiting ? [] : [message];
      waiting = message;
    }
    if (signal?.aborted) return;
    for (const line of lines) write(`[${new Date().toISOString()}] ${line}`);
    try {
      await sleep(intervalSeconds * 1000, undefined, { signal });
    } catch (error) {
      if (signal?.aborted && error.name === 'AbortError') return;
      throw error;
    }
  }
}
