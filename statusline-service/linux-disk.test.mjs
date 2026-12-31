import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLinuxDiskReader, parseLinuxRecord, readLinuxDiskConfig, runReadRecord } from './linux-disk.mjs';

const MINUTE = 60_000;
const T0 = Date.parse('2026-12-31T17:00:00Z');
const record = (fields) => JSON.stringify({ free_gb_after: 16.66, ...fields });
const fresh = (gb, at = T0) => record({ free_gb_now: gb, now_utc: new Date(at).toISOString() });
const settle = () => new Promise((resolve) => setImmediate(resolve));

function harness(run) {
  let now = T0;
  const reader = createLinuxDiskReader({ run, now: () => now, maxAgeMs: 5 * MINUTE, log: () => {} });
  return { reader, setNow: (value) => { now = value; } };
}

test('a fresh record is served in decimal bytes with the time it was measured', async () => {
  const { reader } = harness(async () => fresh(41.25));
  await reader.refresh();
  assert.deepEqual(reader.current(), { freeBytes: 41_250_000_000, checkedAt: '2026-12-31T17:00:00.000Z' });
});

test('zero free space is a real reading, not a missing one', async () => {
  const { reader } = harness(async () => fresh(0));
  await reader.refresh();
  assert.equal(reader.current().freeBytes, 0);
});

test('nothing is served before the first good read', () => {
  assert.equal(harness(async () => fresh(41)).reader.current(), undefined);
});

test('the last good reading survives a failed read, then disappears after 5 minutes', async () => {
  let up = true;
  const { reader, setNow } = harness(async () => {
    if (!up) throw new Error('ssh: connect: Operation timed out');
    return fresh(41);
  });
  await reader.refresh();
  up = false;
  setNow(T0 + 5 * MINUTE);
  await reader.refresh();
  assert.equal(reader.current().freeBytes, 41e9);
  setNow(T0 + 5 * MINUTE + 1);
  assert.equal(reader.current(), undefined);
});

test('a record measured more than 5 minutes ago is not current just because it was read now', async () => {
  const { reader } = harness(async () => fresh(41, T0 - 5 * MINUTE - 1));
  await reader.refresh();
  assert.equal(reader.current(), undefined);
});

// free_gb_after can be 6 hours old, so it must never stand in for free_gb_now.
for (const [name, output] of [
  ['the older record without the live fields', record({})],
  ['a missing time', record({ free_gb_now: 41 })],
  ['an unreadable time', record({ free_gb_now: 41, now_utc: 'soon' })],
  ['a time without a zone', record({ free_gb_now: 41, now_utc: '2026-12-31T17:00:00' })],
  ['a null value', record({ free_gb_now: null, now_utc: '2026-12-31T17:00:00Z' })],
  ['a text value', record({ free_gb_now: '41', now_utc: '2026-12-31T17:00:00Z' })],
  ['a negative value', fresh(-1)],
  ['a value too large for a number', '{"free_gb_now":1e999,"now_utc":"2026-12-31T17:00:00Z"}'],
  ['a time far in the future', fresh(41, T0 + 6 * MINUTE)],
  ['a list', '[]'],
  ['null', 'null'],
  ['text that is not JSON', 'Permission denied'],
  ['no output', ''],
]) {
  test(`omits Linux for ${name}`, async () => {
    assert.throws(() => parseLinuxRecord(output, T0, 5 * MINUTE));
    const { reader } = harness(async () => output);
    await reader.refresh();
    assert.equal(reader.current(), undefined);
  });
}

test('only one read runs at a time', async () => {
  let started = 0;
  let finish;
  const { reader } = harness(() => {
    started += 1;
    return new Promise((resolve) => { finish = resolve; });
  });
  const first = reader.refresh();
  // Not awaited: without the guard this second read would never settle.
  void reader.refresh();
  await settle();
  assert.equal(started, 1);
  finish(fresh(41));
  await first;
  const next = reader.refresh();
  await settle();
  assert.equal(started, 2);
  finish(fresh(42));
  await next;
  assert.equal(reader.current().freeBytes, 42e9);
});

test('settings come from the environment, and bad numbers fall back to the defaults', () => {
  const defaults = readLinuxDiskConfig({}, '/home/me');
  assert.equal(defaults.host, '');
  assert.equal(defaults.intervalMs, MINUTE);
  assert.equal(defaults.maxAgeMs, 5 * MINUTE);
  assert.ok(defaults.timeoutMs < defaults.intervalMs);
  assert.ok(defaults.key.startsWith('/home/me/.ssh/'));
  const custom = readLinuxDiskConfig({
    OMNI_STATUSLINE_LINUX_HOST: 'reader@linux.test',
    OMNI_STATUSLINE_LINUX_KEY: '/keys/k',
    OMNI_STATUSLINE_LINUX_INTERVAL_MS: '1000',
    OMNI_STATUSLINE_LINUX_MAX_AGE_MS: '0',
    OMNI_STATUSLINE_LINUX_TIMEOUT_MS: 'soon',
  }, '/home/me');
  assert.equal(custom.host, 'reader@linux.test');
  assert.equal(custom.key, '/keys/k');
  assert.equal(custom.intervalMs, 1000);
  assert.equal(custom.maxAgeMs, 5 * MINUTE);
  assert.equal(custom.timeoutMs, defaults.timeoutMs);
});

async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

// Runs the real service against a stand-in ssh program.
async function withService(sshScript, env, body) {
  const dir = await mkdtemp(path.join(tmpdir(), 'statusline-linux-'));
  const ssh = path.join(dir, 'ssh');
  const data = path.join(dir, 'data.json');
  await writeFile(ssh, `#!/bin/bash\n${sshScript}\n`);
  await chmod(ssh, 0o755);
  await writeFile(data, JSON.stringify({ updated: 1, cash: { value: 5 }, linux: { freeBytes: 1 } }));
  const port = await freePort();
  const child = spawn(process.execPath, [fileURLToPath(new URL('./serve-statusline.mjs', import.meta.url))], {
    env: {
      HOME: dir,
      PATH: process.env.PATH,
      SSH_DIR: dir,
      OMNI_STATUSLINE_PORT: String(port),
      OMNI_STATUSLINE_DATA: data,
      OMNI_STATUSLINE_LINUX_HOST: 'reader@linux.test',
      OMNI_STATUSLINE_LINUX_KEY: '/keys/k',
      OMNI_STATUSLINE_LINUX_SSH: ssh,
      ...env,
    },
    stdio: 'ignore',
  });
  const get = async () => {
    const start = performance.now();
    const response = await fetch(`http://127.0.0.1:${port}/statusline`);
    return { body: await response.json(), status: response.status, ms: performance.now() - start };
  };
  const until = async (ready) => {
    for (let i = 0; i < 100; i += 1) {
      const result = await get().catch(() => null);
      if (result && ready(result)) return result;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('the service never reached the expected state');
  };
  try {
    await body({ dir, get, until });
  } finally {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await exited;
    await rm(dir, { recursive: true, force: true });
  }
}

const LIVE_RECORD = `echo "{\\"free_gb_after\\":16.66,\\"free_gb_now\\":39,\\"now_utc\\":\\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\\"}"`;

test('the service adds linux beside the other readings and asks only for read-record', async () => {
  await withService(`printf '%s\\n' "$@" > "$SSH_DIR/args"\n${LIVE_RECORD}`, {}, async ({ dir, until }) => {
    const { body } = await until((r) => r.body.linux?.freeBytes === 39e9);
    assert.ok(Math.abs(Date.now() - Date.parse(body.linux.checkedAt)) < 10_000);
    assert.equal(body.cash.value, 5);
    assert.ok(body.disk.freeBytes > 0);
    assert.deepEqual((await readFile(path.join(dir, 'args'), 'utf8')).trim().split('\n'), [
      '-n', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=15',
      '-i', '/keys/k', 'reader@linux.test', 'read-record',
    ]);
  });
});

test('a server that hangs never delays the page, never stacks reads, and is cut off', async () => {
  await withService('echo $$ >> "$SSH_DIR/pids"\nexec sleep 60', {
    OMNI_STATUSLINE_LINUX_INTERVAL_MS: '100',
    OMNI_STATUSLINE_LINUX_TIMEOUT_MS: '1500',
  }, async ({ dir, get, until }) => {
    const pids = async () => (await readFile(path.join(dir, 'pids'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
    await until(() => true);
    for (let i = 0; i < 100 && (await pids()).length === 0; i += 1) await new Promise((r) => setTimeout(r, 20));
    const during = await get();
    assert.equal(during.status, 200);
    assert.ok(during.ms < 500, `took ${during.ms} ms`);
    assert.equal(during.body.linux, undefined);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const [first, ...rest] = await pids();
    assert.equal(rest.length, 0);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.throws(() => process.kill(Number(first), 0), { code: 'ESRCH' });
    assert.ok((await pids()).length > 1);
  });
});

test('an unreachable server leaves every other reading in place', async () => {
  await withService('echo "Operation timed out" >&2; exit 255', {}, async ({ until }) => {
    const { body } = await until(() => true);
    assert.equal(body.linux, undefined);
    assert.equal(body.cash.value, 5);
    assert.ok(body.disk.freeBytes > 0);
  });
});

test('a failed read names the reason ssh gave', async () => {
  const options = { key: '/keys/k', host: '-c', timeoutMs: 5000 };
  await assert.rejects(runReadRecord({ ...options, ssh: '/bin/ls' }), /ssh failed \(\d+\) \S+/);
});

test('with no host set, ssh is never started and linux is omitted', async () => {
  await withService('touch "$SSH_DIR/ran"', { OMNI_STATUSLINE_LINUX_HOST: '' }, async ({ dir, until }) => {
    const { body } = await until(() => true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(body.linux, undefined);
    await assert.rejects(readFile(path.join(dir, 'ran')), { code: 'ENOENT' });
  });
});
