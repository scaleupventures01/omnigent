import { readFile } from 'node:fs/promises';

// Room for the server clock running slightly ahead of this one.
const CLOCK_SKEW_MS = 30_000;
let lastProblem;

// Only free_gb_now counts. free_gb_after is from the last cleanup and can be hours old.
export function parseLinuxRecord(contents, now, maxAgeMs) {
  let record;
  try {
    record = JSON.parse(contents);
  } catch {
    throw new Error('record is not JSON');
  }
  const gb = record?.free_gb_now;
  if (typeof gb !== 'number' || !Number.isFinite(gb) || gb < 0) {
    throw new Error('record has no usable free_gb_now');
  }
  const time = record.now_utc;
  const measuredAt = typeof time === 'string' && /(Z|[+-]\d\d:?\d\d)$/.test(time) ? Date.parse(time) : NaN;
  if (!Number.isFinite(measuredAt)) throw new Error('record has no usable now_utc');
  if (measuredAt - now > CLOCK_SKEW_MS) throw new Error('record time is in the future');
  if (now - measuredAt > maxAgeMs) throw new Error('record is too old');
  return { freeBytes: Math.round(gb * 1e9), checkedAt: new Date(measuredAt).toISOString() };
}

/**
 * Linux free space from the file linux-record.sh saves, or undefined when it is not current.
 * Age comes from the record itself, never the file's time.
 */
export async function readLinuxDisk(file, { maxAgeMs, now = Date.now(), log = console.error }) {
  try {
    const reading = parseLinuxRecord(await readFile(file, 'utf8'), now, maxAgeMs);
    lastProblem = undefined;
    return reading;
  } catch (error) {
    const problem = error.code ?? error.message;
    // Log a problem once, not on every request it lasts.
    if (problem !== lastProblem) log('No current Linux free space:', problem);
    lastProblem = problem;
    return undefined;
  }
}
