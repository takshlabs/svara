import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';

test('Windows desktop service uses private IPC for authorization, file selection, and audio ranges', async (t) => {
  const root = mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'taal-desktop-'));
  const socketPath = process.platform === 'win32' ? `\\\\.\\pipe\\Taalsamhit-test-${randomUUID()}` : join(root, 'library.sock');
  const token = randomUUID();
  const child = spawn(process.execPath, ['server/main.mjs'], {
    env: { ...process.env, TAAL_HOME: join(root, 'data'), TAAL_PARENT: '1', TAAL_DESKTOP_PIPE: socketPath, TAAL_DESKTOP_TOKEN: token },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.stdin.end();
      await once(child, 'exit');
    }
    rmSync(root, { recursive: true, force: true });
  });
  const ready = await Promise.race([
    once(child.stdout, 'data').then(([line]) => String(line).trim()),
    once(child, 'exit').then(([exit]) => assert.fail(`Desktop service exited before startup: ${exit}`)),
  ]);
  assert.equal(ready, 'ready');

  function call(path, options = {}) {
    const headers = { host: 'taalsamhit.invalid', 'x-taal-desktop': token, 'x-taal': '1', ...options.headers };
    return new Promise((resolve, reject) => {
      const req = request({ socketPath, path, method: options.method ?? 'POST', headers }, async (res) => {
        try {
          const chunks = [];
          for await (const chunk of res) chunks.push(chunk);
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
        } catch (error) { reject(error); }
      });
      req.on('error', reject);
      req.end(options.body == null ? undefined : JSON.stringify(options.body));
    });
  }

  assert.equal((await call('/library', { headers: { 'x-taal-desktop': 'invalid' } })).status, 403);
  assert.equal((await call('/library', { headers: { host: 'localhost' } })).status, 403);
  assert.equal((await call('/library', { headers: { origin: 'https://other.invalid' } })).status, 403);
  const library = await call('/library', { headers: { origin: 'https://taalsamhit.invalid' } });
  assert.equal(library.status, 200);
  const { tracks, picker } = JSON.parse(library.body);
  assert.ok(picker);
  assert.ok(tracks.length > 0);
  assert.equal((await call('/pick', { body: { folder: true } })).headers['x-taal-picker'], 'folder');
  assert.equal((await call('/pick', { body: { folder: false } })).headers['x-taal-picker'], 'files');
  const cancelled = await call('/pick', { headers: { 'x-taal-picker-result': '1' }, body: { paths: [] } });
  assert.deepEqual(JSON.parse(cancelled.body), {});
  const audio = await call(`/audio?id=${tracks[0].id}`, { method: 'GET', headers: { range: 'bytes=0-31' } });
  assert.equal(audio.status, 206);
  assert.match(audio.headers['content-range'], /^bytes 0-31\//);
  assert.equal(audio.body.length, 32);
});
