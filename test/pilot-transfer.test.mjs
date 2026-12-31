import { albumBlocker, importReferenceLibrary } from "./helpers/reference-library.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { Library } from "../server/library.mjs";
import { demo } from "../server/demo.mjs";
import { exportLibrary, restoreLibrary } from "../server/library-transfer.mjs";

const headers = { "x-taal": "1" };
const code = "7c14e7d4-3412-4f32-a0c0-e2292ef92df7";
const buffer = Buffer.alloc(1024 * 1024 + 19, 42);

test("A backup restores edits, repeated set positions, mixes, preferences, artwork and copied audio", async () => {
  const dir = await mkdtemp(join(tmpdir(), "svara-transfer-"));
  const signal = new AbortController().signal;
  const source = new Library(join(dir, "alpha"));
  const next = new Library(join(dir, "next"));
  const damaged = new Library(join(dir, "damaged"));
  try {
    const track = { ...demo().tracks[0], id: "new-track", demo: false };
    track.path = join(source.dir, "audio", "a".repeat(64) + ".wav");
    await writeFile(track.path, buffer);
    await writeFile(source.cover(track.id), "artwork");
    await writeFile(join(source.dir, "trial.json"), "activation");
    source.save(track);
    source.save(demo().tracks[1]);
    source.edit({ ids: [track.id], patch: { title: "Edited", notes: "Mix in after 32 bars", cues: [{ time: 12, name: "Mix" }] } });
    source.mutate({ action: "save", list: {
      id: "pilot-set", name: "Pilot set", kind: "set",
      chapters: [{ name: "Opening", ids: [track.id, "demo-1", track.id], target: 12 }],
    } });
    source.setting("appearance", { style: "ink", font: "outfit" });
    source.setting("mixes", { '["new-track","demo-1"]': { cue: 12 } });
    const external = { ...track, id: "external", path: join(dir, "missing.wav") };
    source.save(external);

    const file = await exportLibrary(source, dir, signal);
    assert.equal((await restoreLibrary(next, file, signal)).missing, 1);
    assert.deepEqual(next.get(track.id), { ...source.get(track.id), path: join(next.dir, "audio", "a".repeat(64) + ".wav") });
    assert.deepEqual(await readFile(next.get(track.id).path), buffer);
    assert.equal(await readFile(next.cover(track.id), "utf8"), "artwork");
    assert.deepEqual(next.lists(), source.lists());
    assert.deepEqual(next.setting("mixes"), source.setting("mixes"));
    assert.deepEqual(next.setting("appearance"), source.setting("appearance"));
    assert.equal(next.setting("setupPending"), false);
    await assert.rejects(readFile(join(next.dir, "trial.json")), { code: "ENOENT" });
    await assert.rejects(restoreLibrary(next, file, signal), /during setup/);

    const archive = new DatabaseSync(file);
    archive.exec("UPDATE svara_assets SET data=zeroblob(length(data)) WHERE kind='audio' AND part=1");
    archive.close();
    await assert.rejects(restoreLibrary(damaged, file, signal), /valid Svara library backup/);
    assert.equal(damaged.library().tracks.length, 0);
    const legacy = new DatabaseSync(file);
    legacy.exec("DROP TABLE svara_checksums");
    legacy.prepare("UPDATE svara_assets SET data=? WHERE kind='audio' AND part=1")
      .run(buffer.subarray(1024 * 1024));
    legacy.close();
    const legacyTarget = new Library(join(dir, "legacy"));
    try {
      assert.equal((await restoreLibrary(legacyTarget, file, signal)).missing, 1);
      assert.deepEqual(await readFile(legacyTarget.get(track.id).path), buffer);
    } finally {
      legacyTarget.db.close();
    }
    const outOfOrder = new DatabaseSync(file);
    outOfOrder.exec("UPDATE svara_assets SET part=99 WHERE kind='audio' AND part=1");
    outOfOrder.close();
    await assert.rejects(restoreLibrary(damaged, file, signal), /valid Svara library backup/);
    assert.equal(damaged.setting("setupPending"), true);
    assert.equal(damaged.library().tracks.length, 0);
  } finally {
    for (const library of [source, next, damaged]) library.db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("An expired pilot still exports, and a fresh version restores", { timeout: 30_000 }, { skip: process.env.CI ? albumBlocker : false }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "svara-pilot-transfer-"));
  const stops = [];
  const ui = "// Test interface";
  let expires = 0;
  const licensing = createServer(async (req, res) => {
    let input = "";
    for await (const chunk of req) input += chunk;
    const checked = JSON.parse(input);
    const now = Date.now();
    if (checked.code !== code || (expires && expires <= now)) {
      res.writeHead(403);
      return res.end(JSON.stringify({ status: checked.code !== code ? "invalid" : "expired" }));
    }
    expires ||= now + 2500;
    res.end(JSON.stringify({ expires, now, ui: checked.load ? ui : undefined }));
  });
  licensing.listen(0, "127.0.0.1");
  await once(licensing, "listening");
  t.after(async () => {
    await Promise.all(stops.map((stop) => stop()));
    licensing.close();
    await rm(dir, { recursive: true, force: true });
  });
  const stage = join(dir, "server.mjs");
  execFileSync(process.execPath, [
    "--input-type=module", "-e",
    `import { build } from "esbuild";
     import { createHash } from "node:crypto";
     await build({entryPoints:["server/main.mjs"],outfile:process.argv[1],bundle:true,
       format:"esm",platform:"node",inject:["desktop/gate.mjs"],
       define:{TRIAL_URL:JSON.stringify(process.argv[2]),
         TRIAL_VERSION:JSON.stringify(createHash("sha256").update(process.argv[3]).digest("hex"))}});`,
    stage, "http://127.0.0.1:" + licensing.address().port, ui,
  ]);

  async function start(entry, home) {
    const child = spawn(process.execPath, [entry], {
      env: { ...process.env, PORT: "0", TAAL_HOME: join(dir, home), TAAL_PARENT: "1" },
      stdio: ["pipe", "pipe", "inherit"],
    });
    const stop = async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exit = once(child, "exit");
      child.stdin.end();
      await exit;
    };
    stops.push(stop);
    try {
      const [line] = await Promise.race([
        once(child.stdout, "data"),
        once(child, "exit").then(() => { throw Error("Local service stopped."); }),
      ]);
      const origin = String(line).trim();
      return {
        get: (path, options) => fetch(origin + path, options),
        post: (path, body) => fetch(origin + path, { method: "POST", headers, body, duplex: "half" }),
        stop,
      };
    } catch (error) {
      await stop();
      throw error;
    }
  }
  await importReferenceLibrary(join(dir, "alpha"));
  const seeded = new Library(join(dir, "alpha"));
  seeded.save({ ...demo().tracks[3], demo: false });
  seeded.db.close();
  const alpha = await start(stage, "alpha");
  assert.equal((await alpha.post("/library-backup")).status, 403);
  const activation = await alpha.post("/trial", JSON.stringify({ code }));
  assert.equal((await activation.json()).active, true);
  assert.equal((await alpha.post("/edit", JSON.stringify({
    ids: ["demo-3"], patch: { notes: "Pilot edit" },
  }))).status, 200);
  await delay(Math.max(0, expires - Date.now()) + 100);
  assert.equal((await alpha.post("/library")).status, 403);
  assert.equal((await alpha.post("/edit")).status, 403);
  assert.equal((await alpha.get("/app.js")).status, 403);
  assert.match(await (await alpha.get("/")).text(), /Your trial has ended/);
  await alpha.stop();

  // The saved deadline still applies when the invite service is offline.
  licensing.close();
  const reopened = await start(stage, "alpha");
  assert.match(await (await reopened.get("/")).text(), /Save library backup/);
  assert.equal((await reopened.post("/library-restore")).status, 403);
  const { url } = await (await reopened.post("/library-backup")).json();
  const prefix = await reopened.get(url, { headers: { Range: "bytes=0-15" } });
  assert.equal(prefix.status, 206);
  assert.equal((await prefix.arrayBuffer()).byteLength, 16);
  const download = await reopened.get(url);
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-disposition"), /attachment.*\.svara/);
  const file = await download.arrayBuffer();
  assert.deepEqual(await (await reopened.get(url)).arrayBuffer(), file);

  const next = await start("server/main.mjs", "next");
  let releaseUpload;
  const uploadReady = new Promise((resolve) => { releaseUpload = resolve; });
  async function* upload() {
    yield new Uint8Array(file, 0, 16);
    await uploadReady;
    yield new Uint8Array(file, 16);
  }
  const restore = next.post("/library-restore", upload());
  try {
    let restoring = false;
    for (let i = 0; i < 50 && !restoring; i++) {
      const result = await next.post("/change", JSON.stringify({ action: "invalid-fixture" }));
      restoring = /restore to finish/.test((await result.json()).error);
      if (!restoring) await delay(20);
    }
    assert.ok(restoring, "Restore must block concurrent library writes");
  } finally {
    releaseUpload();
  }
  const restored = await restore;
  assert.deepEqual(await restored.json(), { restored: true, missing: 0 });
  const library = await (await next.post("/library")).json();
  assert.equal(library.setupPending, false);
  assert.equal(library.tracks.find((track) => track.id === "demo-3").notes, "Pilot edit");
});
