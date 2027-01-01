import { albumBlocker, importReferenceLibrary } from "./helpers/reference-library.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { demo, render } from "../server/demo.mjs";

test("Svara finds a Rekordbox export in Documents and offers updates when it changes", { skip: process.env.CI ? albumBlocker : false }, async (t) => {
  const home = mkdtempSync(join(process.platform === "win32" ? tmpdir() : "/tmp", "svara-auto-"));
  const socketPath = process.platform === "win32" ? `\\\\.\\pipe\\Svara-auto-${randomUUID()}` : join(home, "library.sock");
  const token = randomUUID();
  const music = join(home, "Music", "Tracks");
  mkdirSync(music, { recursive: true });
  mkdirSync(join(home, "Documents"));
  const wav = render({ ...demo().tracks[0], duration: 3 });
  const track = join(music, "Opener.wav");
  writeFileSync(track, wav);
  const location = pathToFileURL(track).href.replace("file:///", "file://localhost/");
  const xml = join(home, "Documents", "rekordbox.xml");
  const exportXml = (name, minutesAgo, missing = false) => {
    const extra = missing
      ? `<TRACK TrackID="2" Name="Missing" Location="${pathToFileURL(join(music, "Missing.wav")).href}"/>`
      : "";
    writeFileSync(xml, `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0"><PRODUCT Name="rekordbox" Version="7.1.3" Company="AlphaTheta"/>
<COLLECTION Entries="${missing ? 2 : 1}"><TRACK TrackID="1" Name="${name}" Location="${location}" AverageBpm="124" Size="${wav.length}"/>${extra}</COLLECTION>
<PLAYLISTS><NODE Type="0" Name="ROOT"><NODE Type="1" Name="Warm up" KeyType="0"><TRACK Key="1"/><TRACK Key="${missing ? 2 : 1}"/></NODE></NODE></PLAYLISTS></DJ_PLAYLISTS>`);
    const time = new Date(Date.now() - minutesAgo * 60000);
    utimesSync(xml, time, time);
  };
  exportXml("Opener", 30);

  await importReferenceLibrary(join(home, "data"));
  const child = spawn(process.execPath, ["server/main.mjs"], {
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      APPDATA: join(home, "AppData", "Roaming"),
      OneDrive: "",
      OneDriveConsumer: "",
      OneDriveCommercial: "",
      TAAL_HOME: join(home, "data"),
      TAAL_PARENT: "1",
      TAAL_DESKTOP_PIPE: socketPath,
      TAAL_DESKTOP_TOKEN: token,
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.stdin.end();
      await once(child, "exit");
    }
    rmSync(home, { recursive: true, force: true });
  });
  const [ready] = await once(child.stdout, "data");
  assert.equal(String(ready).trim(), "ready");

  async function call(path, body) {
    const headers = { host: "svara.invalid", "x-taal-desktop": token, "x-taal": "1" };
    const response = await new Promise((resolve, reject) => {
      const req = request({ socketPath, path, method: "POST", headers }, async (res) => {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() });
      });
      req.on("error", reject);
      req.end(JSON.stringify(body ?? {}));
    });
    assert.equal(response.status, 200, response.body);
    return JSON.parse(response.body);
  }
  async function importReview(review) {
    await call("/import", { token: review.token, selection: review.entries.map((_, i) => i), playlists: review.lists.map((_, i) => i) });
    for (let i = 0; i < 100; i++) {
      const job = await call("/status");
      if (!job.busy) return job;
      await setTimeout(100);
    }
    assert.fail("Import did not finish");
  }

  const [found] = await call("/rekordbox-exports");
  assert.equal(found.name, "rekordbox.xml");
  assert.equal(found.folder, "Documents");
  assert.equal(found.tracks, 1);
  assert.equal(found.linked, false);
  assert.ok(!("path" in found), "The page receives a token, not the file path");
  assert.equal((await call("/library")).rekordboxXml, null);

  const review = await call("/review", { sources: [found.token] });
  assert.deepEqual(review.lists, ["Warm up"]);
  assert.deepEqual((await importReview(review)).errors, []);
  let status = await call("/rekordbox-status");
  assert.equal(status.name, "rekordbox.xml");
  assert.equal(status.changed, false);
  assert.equal((await call("/rekordbox-exports"))[0].linked, true);

  exportXml("Opener (Extended)", 0);
  status = await call("/rekordbox-status");
  assert.equal(status.changed, true);
  const update = await call("/rekordbox-update");
  assert.equal(update.entries.length, 1);
  assert.ok(update.entries[0].old, "The update matches the existing track");
  const applied = await importReview(update);
  assert.equal(applied.added, 0);
  assert.equal(applied.updated, 1);
  // Importing the same export again changes nothing.
  const again = await importReview(await call("/rekordbox-update"));
  assert.equal(again.updated, 0);
  assert.equal((await call("/library")).tracks.find((x) => x.path === track).title, "Opener (Extended)");
  assert.equal((await call("/rekordbox-status")).changed, false);

  const previous = (await call("/library")).lists[0];
  assert.equal(previous.chapters[0].ids.length, 2);
  exportXml("Opener (Extended)", 0, true);
  const partial = await call("/rekordbox-update");
  assert.equal(partial.entries.filter((entry) => entry.missing).length, 1);
  await importReview(partial);
  assert.deepEqual((await call("/library")).lists[0], previous);
  assert.equal((await call("/rekordbox-status")).changed, true);

  exportXml("Opener (Radio)", -1);
  assert.equal((await call("/rekordbox-status")).changed, true);
  await call("/change", { action: "dismiss-rekordbox" });
  assert.equal((await call("/rekordbox-status")).changed, false);
});
