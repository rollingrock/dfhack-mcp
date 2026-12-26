import { setTimeout as wait } from 'node:timers/promises';

const counters = {
  population: 'Residents', food: 'Food', prepared_meals: 'Meals', drinks: 'Drinks', wood: 'Logs', beds: 'Beds',
  stressed: 'Stressed', unmetNeeds: 'Unmet needs', suspendedJobs: 'Suspended jobs',
};

function clean(value) {
  return String(value).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 240);
}

function reading({ identity, latest, changes, warnings = [] }, previous) {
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
  const changed = !sameFort || previous.signature !== signature || fresh.length || fewer;
  const site = /^\d+$/u.test(identity.site) ? `site ${identity.site}` : clean(identity.site);
  const line = [`${clean(identity.world)} / ${site} (${clean(identity.save)})`, `Year ${latest.year}`, ...fields];
  if (fresh.length) line.push(fresh.join(' '));
  else if (fewer) line.push(alerts.size ? [...alerts].join(' ') : 'Warnings cleared.');
  return { fort, signature, alerts, line: changed ? line.join(' | ') : null };
}

function failure(error, previous) {
  const message = error?.code === 'NOT_CONNECTED' ? 'Waiting for DFHack to connect.'
    : error?.code === 'NO_FORT' ? 'Waiting for a fortress to load.'
    : `Check failed. ${clean(error?.message ?? error)}`;
  const failureKey = error?.code ?? message;
  return { failureKey, line: failureKey === previous?.failureKey ? null : message };
}

export async function watch(check, {
  intervalSeconds = 60, signal, write = console.log, sleep = wait,
} = {}) {
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 15 || intervalSeconds > 86400)
    throw new RangeError('Watch interval must be 15 to 86400 whole seconds');

  let previous;
  while (!signal?.aborted) {
    let next;
    try {
      next = reading(await check(), previous);
    } catch (error) {
      next = failure(error, previous);
    }
    if (signal?.aborted) return;
    if (next.line) write(`[${new Date().toISOString()}] ${next.line}`);
    previous = next;
    try {
      await sleep(intervalSeconds * 1000, undefined, { signal });
    } catch (error) {
      if (signal?.aborted && error.name === 'AbortError') return;
      throw error;
    }
  }
}
