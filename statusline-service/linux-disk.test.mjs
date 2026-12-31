import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseLinuxRecord, readLinuxDisk } from './linux-disk.mjs';

const MINUTE = 60_000;
const T0 = Date.parse('2026-12-31T17:00:00Z');
const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const record = (fields) => JSON.stringify({ free_gb_after: 16.66, ...fields });
const fresh = (gb, at = T0) => record({ free_gb_now: gb, now_utc: new Date(at).toISOString() });

async function withDir(body) {
  const dir = await mkdtemp(path.join(tmpdir(), 'statusline-linux-'));
  try {
    return await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const readAt = (contents, now = T0, touch) => withDir(async (dir) => {
  const file = path.join(dir, 'record.json');
  await writeFile(file, contents);
  if (touch) await utimes(file, touch, touch);
  return readLinuxDisk(file, { now, maxAgeMs: 5 * MINUTE, log: () => {} });
});

test('a fresh record is served in decimal bytes with the time it was measured', async () => {
  assert.deepEqual(await readAt(fresh(41.25)), {
    freeBytes: 41_250_000_000,
    checkedAt: '2026-12-31T17:00:00.000Z',
  });
});

test('zero free space is a real reading, not a missing one', async () => {
  assert.equal((await readAt(fresh(0))).freeBytes, 0);
});

test('a record is served up to 5 minutes after it was measured, then omitted', async () => {
  assert.equal((await readAt(fresh(41), T0 + 5 * MINUTE)).freeBytes, 41e9);
  assert.equal(await readAt(fresh(41), T0 + 5 * MINUTE + 1), undefined);
});

test('an old record in a file written just now is still old', async () => {
  assert.equal(await readAt(fresh(41, T0 - 6 * MINUTE), T0, new Date(T0)), undefined);
});

test('a slightly fast server clock is accepted, a time further ahead is not', async () => {
  assert.equal((await readAt(fresh(41, T0 + 20_000))).freeBytes, 41e9);
  assert.equal(await readAt(fresh(41, T0 + 31_000)), undefined);
});

test('a missing file means no reading', async () => {
  const missing = path.join(tmpdir(), 'no-such-dir', 'record.json');
  assert.equal(await readLinuxDisk(missing, { now: T0, maxAgeMs: MINUTE, log: () => {} }), undefined);
});

// free_gb_after can be 6 hours old, so it must never stand in for free_gb_now.
for (const [name, contents] of [
  ['the older record without the live fields', record({})],
  ['a missing time', record({ free_gb_now: 41 })],
  ['an unreadable time', record({ free_gb_now: 41, now_utc: 'soon' })],
  ['a time without a zone', record({ free_gb_now: 41, now_utc: '2026-12-31T17:00:00' })],
  ['a null value', record({ free_gb_now: null, now_utc: '2026-12-31T17:00:00Z' })],
  ['a text value', record({ free_gb_now: '41', now_utc: '2026-12-31T17:00:00Z' })],
  ['a negative value', fresh(-1)],
  ['a value too large for a number', '{"free_gb_now":1e999,"now_utc":"2026-12-31T17:00:00Z"}'],
  ['a half-written file', fresh(41).slice(0, -12)],
  ['a list', '[]'],
  ['null', 'null'],
  ['text that is not JSON', 'Permission denied'],
  ['an empty file', ''],
]) {
  test(`omits Linux for ${name}`, async () => {
    assert.throws(() => parseLinuxRecord(contents, T0, 5 * MINUTE));
    assert.equal(await readAt(contents), undefined);
  });
}

test('a lasting problem is logged once', async () => {
  const lines = [];
  const missing = path.join(tmpdir(), 'no-such-dir', 'once.json');
  const options = { now: T0, maxAgeMs: MINUTE, log: (...parts) => lines.push(parts.join(' ')) };
  await readLinuxDisk(missing, options);
  await readLinuxDisk(missing, options);
  assert.equal(lines.length, 1);
});

// The background job, run with Apple's bash against a stand-in ssh program.
async function withJob(sshScript, body) {
  await withDir(async (dir) => {
    const ssh = path.join(dir, 'ssh');
    const out = path.join(dir, 'record.json');
    await writeFile(ssh, `#!/bin/bash\n${sshScript}\n`);
    await chmod(ssh, 0o755);
    const run = async (env = {}) => {
      const child = spawn('/bin/bash', [here('./linux-record.sh')], {
        env: {
          HOME: dir,
          PATH: '/usr/bin:/bin',
          SSH_DIR: dir,
          OMNI_LINUX_RECORD_HOST: 'reader@linux.test',
          OMNI_LINUX_RECORD_KEY: '/keys/k',
          OMNI_LINUX_RECORD_SSH: ssh,
          OMNI_LINUX_RECORD_FILE: out,
          ...env,
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      const [code] = await once(child, 'close');
      return { code, stderr };
    };
    await body({ dir, out, run });
  });
}

test('the job saves the record privately and asks only for read-record', async () => {
  await withJob(`printf '%s\\n' "$@" > "$SSH_DIR/args"\necho '${fresh(41)}'`, async ({ dir, out, run }) => {
    assert.deepEqual(await run(), { code: 0, stderr: '' });
    assert.equal((await readFile(out, 'utf8')).trim(), fresh(41));
    assert.equal((await stat(out)).mode & 0o777, 0o600);
    assert.deepEqual((await readFile(path.join(dir, 'args'), 'utf8')).trim().split('\n'), [
      '-n', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=15',
      '-i', '/keys/k', 'reader@linux.test', 'read-record',
    ]);
    assert.deepEqual((await readdir(dir)).sort(), ['args', 'record.json', 'ssh']);
  });
});

for (const [name, script] of [
  ['the server is unreachable', 'echo "No route to host" >&2; exit 255'],
  ['ssh fails after printing a good record', `echo '${fresh(99)}'; exit 1`],
  ['the record is cut short', `printf '%s' '${fresh(99).slice(0, -12)}'`],
  ['the answer is empty', 'true'],
  ['the answer is not an object', 'echo "[]"'],
]) {
  test(`the job leaves the last file alone when ${name}`, async () => {
    await withJob(script, async ({ dir, out, run }) => {
      await writeFile(out, fresh(41));
      const before = await stat(out);
      const { code, stderr } = await run();
      assert.notEqual(code, 0);
      assert.match(stderr, /Linux record/);
      assert.equal(await readFile(out, 'utf8'), fresh(41));
      const after = await stat(out);
      assert.deepEqual([after.ino, after.mtimeMs], [before.ino, before.mtimeMs]);
      assert.deepEqual((await readdir(dir)).filter((f) => f.includes('tmp')), []);
    });
  });
}

test('the job cuts off a server that hangs and leaves nothing running', async () => {
  await withJob('echo $$ > "$SSH_DIR/pid"\nexec sleep 60', async ({ dir, out, run }) => {
    await writeFile(out, fresh(41));
    const start = Date.now();
    const { code, stderr } = await run({ OMNI_LINUX_RECORD_TIMEOUT_S: '2' });
    assert.notEqual(code, 0);
    assert.match(stderr, /no answer in 2 s/);
    assert.ok(Date.now() - start < 6000);
    const pid = Number(await readFile(path.join(dir, 'pid'), 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    assert.equal(await readFile(out, 'utf8'), fresh(41));
  });
});

test('the job does nothing without a host', async () => {
  await withJob('touch "$SSH_DIR/ran"', async ({ dir, run }) => {
    const { code, stderr } = await run({ OMNI_LINUX_RECORD_HOST: '' });
    assert.notEqual(code, 0);
    assert.match(stderr, /OMNI_LINUX_RECORD_HOST/);
    assert.ok(!(await readdir(dir)).includes('ran'));
  });
});

async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

test('the service follows the record file and keeps its other readings', async () => {
  await withDir(async (dir) => {
    const data = path.join(dir, 'data.json');
    const file = path.join(dir, 'record.json');
    await writeFile(data, JSON.stringify({ updated: 1, cash: { value: 5 }, linux: { freeBytes: 1 } }));
    const port = await freePort();
    const child = spawn(process.execPath, [here('./serve-statusline.mjs')], {
      env: {
        HOME: dir,
        PATH: process.env.PATH,
        OMNI_STATUSLINE_PORT: String(port),
        OMNI_STATUSLINE_DATA: data,
        OMNI_STATUSLINE_LINUX_RECORD: file,
      },
      stdio: 'ignore',
    });
    const get = async () => (await fetch(`http://127.0.0.1:${port}/statusline`)).json();
    try {
      let body;
      for (let i = 0; i < 100 && !body; i += 1) {
        body = await get().catch(() => new Promise((resolve) => setTimeout(resolve, 50)));
      }
      assert.equal(body.linux, undefined);
      assert.equal(body.cash.value, 5);
      assert.ok(body.disk.freeBytes > 0);
      const now = Date.now();
      await writeFile(file, fresh(39, now));
      assert.deepEqual((await get()).linux, { freeBytes: 39e9, checkedAt: new Date(now).toISOString() });
      await writeFile(file, fresh(39, now - 6 * MINUTE));
      assert.equal((await get()).linux, undefined);
    } finally {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  });
});
