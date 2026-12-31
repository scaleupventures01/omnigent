import { execFile } from 'node:child_process';
import path from 'node:path';

const MINUTE_MS = 60_000;

const positiveNumber = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
};

// The host has no default because this repository is public. Without one, Linux is omitted.
export function readLinuxDiskConfig(env, home) {
  return {
    host: env.OMNI_STATUSLINE_LINUX_HOST ?? '',
    key: env.OMNI_STATUSLINE_LINUX_KEY ?? path.join(home, '.ssh', 'steward_svr_read_ed25519'),
    ssh: env.OMNI_STATUSLINE_LINUX_SSH ?? '/usr/bin/ssh',
    intervalMs: positiveNumber(env.OMNI_STATUSLINE_LINUX_INTERVAL_MS, MINUTE_MS),
    timeoutMs: positiveNumber(env.OMNI_STATUSLINE_LINUX_TIMEOUT_MS, 20_000),
    maxAgeMs: positiveNumber(env.OMNI_STATUSLINE_LINUX_MAX_AGE_MS, 5 * MINUTE_MS),
  };
}

// The key is limited on the server to this one read-only command.
export function runReadRecord({ ssh, key, host, timeoutMs }) {
  const args = [
    '-n',
    '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes',
    '-o', 'ConnectTimeout=15',
    '-i', key,
    host,
    'read-record',
  ];
  return new Promise((resolve, reject) => {
    execFile(ssh, args, { timeout: timeoutMs, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      const reason = stderr.trim().split('\n').pop();
      if (error) reject(new Error(error.killed ? `no answer in ${timeoutMs} ms` : `ssh failed (${error.code}) ${reason}`));
      else resolve(stdout);
    });
  });
}

// Only free_gb_now counts. free_gb_after is from the last cleanup and can be hours old.
export function parseLinuxRecord(output, now, maxAgeMs) {
  let record;
  try {
    record = JSON.parse(output);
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
  if (Math.abs(now - measuredAt) > maxAgeMs) throw new Error('record time is not current');
  // A server clock slightly ahead must not stretch the age limit.
  return { freeBytes: Math.round(gb * 1e9), measuredAt: Math.min(measuredAt, now) };
}

export function createLinuxDiskReader({ run, maxAgeMs, now = Date.now, log = console.error }) {
  let last;
  let reading = false;
  let lastProblem;

  async function refresh() {
    if (reading) return;
    reading = true;
    try {
      const output = await run();
      last = parseLinuxRecord(output, now(), maxAgeMs);
      if (lastProblem) log('Linux free space is readable again');
      lastProblem = undefined;
    } catch (error) {
      // Log a problem once, not every minute it lasts.
      if (error.message !== lastProblem) log('Failed to read Linux free space:', error.message);
      lastProblem = error.message;
    } finally {
      reading = false;
    }
  }

  function current() {
    if (!last || now() - last.measuredAt > maxAgeMs) return undefined;
    return { freeBytes: last.freeBytes, checkedAt: new Date(last.measuredAt).toISOString() };
  }

  return { refresh, current };
}

/** Reads in the background and returns a lookup that never waits on the server. */
export function startLinuxDiskReader(env, home) {
  const config = readLinuxDiskConfig(env, home);
  if (!config.host) return () => undefined;
  const reader = createLinuxDiskReader({ run: () => runReadRecord(config), maxAgeMs: config.maxAgeMs });
  void reader.refresh();
  setInterval(() => void reader.refresh(), config.intervalMs);
  return reader.current;
}
