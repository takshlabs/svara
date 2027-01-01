import { albumBlocker, importReferenceLibrary } from "./helpers/reference-library.mjs";
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { demo, render } from '../server/demo.mjs';

test('Windows desktop service supports Rekordbox setup and audio over private IPC', { skip: process.env.CI ? albumBlocker : false }, async (t) => {
  const root = mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'taal-desktop-'));
  const socketPath = process.platform === 'win32' ? `\\\\.\\pipe\\Svara-test-${randomUUID()}` : join(root, 'library.sock');
  const token = randomUUID();
  const referenceCount = await importReferenceLibrary(join(root, "data"));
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
    const headers = { host: 'svara.invalid', 'x-taal-desktop': token, 'x-taal': '1', ...options.headers };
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
  const library = await call('/library', { headers: { origin: 'https://svara.invalid' } });
  assert.equal(library.status, 200);
  const { tracks, picker, appearance, layout, setupPending } = JSON.parse(library.body);
  assert.ok(picker);
  assert.equal(tracks.length, referenceCount);
  assert.equal(setupPending, true);
  assert.equal(appearance.style, 'srava');
  assert.equal(layout, 'list');
  assert.equal((await call('/pick', { body: { folder: true } })).headers['x-taal-picker'], 'folder');
  assert.equal((await call('/pick', { body: { folder: false } })).headers['x-taal-picker'], 'files');
  const cancelled = await call('/pick', { headers: { 'x-taal-picker-result': '1' }, body: { paths: [] } });
  assert.deepEqual(JSON.parse(cancelled.body), {});


  const folder = join(root, 'Local music');
  mkdirSync(folder);
  const name = 'Björk #1 & 50%.wav';
  const trackPath = join(folder, name);
  const otherPath = join(folder, 'Second.wav');
  const wav = render({ ...demo().tracks[0], duration: 3 });
  writeFileSync(trackPath, wav);
  writeFileSync(otherPath, wav);
  const xml = join(root, 'Rekordbox.xml');
  const url = (path) => pathToFileURL(path).href.replace('file:///', 'file://localhost/').replaceAll('&', '&amp;');
  const trackUrl = url(join(root, 'Old music', name));
  const exactUrl = url(process.platform === 'win32' ? otherPath.toLowerCase() : otherPath);
  writeFileSync(xml, `<DJ_PLAYLISTS><COLLECTION>
    <TRACK TrackID="1" Location="${trackUrl}" Name="From Rekordbox" AverageBpm="130" Size="${wav.length}">
      <TEMPO Inizio="0.05" Bpm="130" Metro="4/4" Battito="1"/>
      <POSITION_MARK Name="Start" Type="4" Start="0.2" End="0.8" Num="0"/>
    </TRACK>
    <TRACK TrackID="2" Name="Exact file" Location="${exactUrl}"/>
    </COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT"><NODE Type="0" Name="Sets">
      <NODE Type="1" Name="Opening" KeyType="0"><TRACK Key="1"/><TRACK Key="2"/><TRACK Key="1"/></NODE>
    </NODE></NODE></PLAYLISTS></DJ_PLAYLISTS>`);

  const json = async (endpoint, options) => {
    const response = await call(endpoint, options);
    assert.equal(response.status, 200, response.body.toString());
    return JSON.parse(response.body);
  };
  async function choose(mode, path) {
    assert.equal((await call('/pick', { body: { mode } })).headers['x-taal-picker'], mode);
    const { source } = await json('/pick', {
      headers: { 'x-taal-picker-result': '1' },
      body: { mode, paths: [path] },
    });
    return source.token;
  }
  const sources = [await choose('music-folder', folder), await choose('rekordbox-xml', xml)];
  const stale = await call('/import', { body: { token: randomUUID(), selection: [0] } });
  assert.equal(stale.status, 400);
  assert.match(JSON.parse(stale.body).error, /select the import files again/);
  async function runImport(setup) {
    const review = await json('/review', { body: { sources } });
    assert.deepEqual(review.errors, []);
    assert.deepEqual(review.lists, ['Opening']);
    assert.equal(review.entries.length, 2);
    assert.ok(review.entries.every((entry) => !entry.missing));
    const request = { body: { token: review.token, selection: [0, 1], playlists: [0], setup } };
    await Promise.all([json('/import', request), json('/import', request)]);
    for (let i = 0; i < 120; i++) {
      const job = await json('/status');
      if (!job.busy) {
        assert.deepEqual(job.errors, []);
        await json('/import', request);
        assert.deepEqual(await json('/status'), job);
        return job.added;
      }
      await setTimeout(100);
    }
    assert.fail('Rekordbox import did not finish');
  }
  assert.equal(await runImport(true), 2);
  assert.equal(await runImport(false), 0);
  const imported = await json('/library');
  const importedTrack = imported.tracks.find((entry) => entry.path === trackPath);
  const audio = await call(`/audio?id=${importedTrack.id}`, { method: 'GET', headers: { range: 'bytes=0-31' } });
  assert.equal(audio.status, 206);
  assert.match(audio.headers['content-range'], /^bytes 0-31\//);
  assert.equal(audio.body.length, 32);
  const size = Number(audio.headers['content-range'].split('/')[1]);
  const tail = await call(`/audio?id=${importedTrack.id}`, { method: 'GET', headers: { range: 'bytes=-16' } });
  assert.equal(tail.status, 206);
  assert.equal(tail.headers['content-range'], `bytes ${size - 16}-${size - 1}/${size}`);
  assert.equal(tail.body.length, 16);
  const beyond = await call(`/audio?id=${importedTrack.id}`, { method: 'GET', headers: { range: `bytes=${size}-` } });
  assert.equal(beyond.status, 416);
  assert.equal(beyond.headers['content-range'], `bytes */${size}`);
  assert.equal(imported.setupPending, false);
  assert.equal(imported.tracks.length, referenceCount + 2);
  const track = imported.tracks.find((entry) => entry.path === trackPath);
  assert.equal(track.title, 'From Rekordbox');
  assert.deepEqual(track.rekordbox.tempos, [{ time: 0.05, bpm: 130, meter: '4/4', beat: 1 }]);
  assert.equal(track.cues[0].end, 0.8);
  assert.ok(Number.isFinite(track.audioProfile.integratedLufs));
  assert.equal(imported.lists.length, 1);
  assert.equal(imported.lists[0].origin, 'rekordbox');
  assert.deepEqual(imported.lists[0].folders, ['Sets']);
  const other = imported.tracks.find((entry) => entry.path === otherPath);
  assert.deepEqual(imported.lists[0].chapters[0].ids, [track.id, other.id, track.id]);
});
