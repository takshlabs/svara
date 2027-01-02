import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { Library, schemaVersion } from "../server/library.mjs";
import { inventory } from "../server/source.mjs";
import { demo, render } from "../server/demo.mjs";

const home = () => mkdtempSync(join(tmpdir(), "svara-robust-"));
const old = (path) => {
  const time = new Date(Date.now() - 2 * 3600e3);
  utimesSync(path, time, time);
};

test("A new library records its schema version and refuses a newer one", () => {
  const dir = home();
  const lib = new Library(dir);
  assert.equal(lib.db.prepare("PRAGMA user_version").get().user_version, schemaVersion);
  lib.db.exec("PRAGMA user_version=99");
  lib.db.close();
  assert.throws(() => new Library(dir), /newer version of Svara/);
});

test("Libraries from the schema 2 desktop build open and retain their sync state", (t) => {
  const dir = home();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = new Library(dir);
  const track = { ...demo().tracks[0], demo: false };
  original.save(track);
  original.db.exec(`
    CREATE TABLE IF NOT EXISTS sync_state(
      kind TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, hash TEXT NOT NULL,
      base TEXT, PRIMARY KEY(kind,id));
    INSERT INTO sync_state VALUES ('track', 'fixture', 4, 'saved-hash', '{"rating":4}');
    PRAGMA user_version=2;
  `);
  original.db.close();

  const reopened = new Library(dir);
  try {
    assert.equal(reopened.get(track.id).title, track.title);
    assert.deepEqual(
      { ...reopened.db.prepare("SELECT seq, hash, base FROM sync_state WHERE id='fixture'").get() },
      { seq: 4, hash: "saved-hash", base: '{"rating":4}' },
    );
  } finally {
    reopened.db.close();
  }
});

test("A damaged database is moved aside and the newest backup is restored", () => {
  const dir = home();
  const lib = new Library(dir);
  for (const track of demo().tracks.slice(0, 2)) lib.save({ ...track, demo: false });
  const id = lib.library().tracks[0].id;
  lib.edit({ ids: [id], patch: { title: "Before damage" } });
  lib.snapshot();
  lib.db.close();
  writeFileSync(join(dir, "backups", "2099-01-01T00-00-00.000Z.sqlite"), "");
  const orphan = join(dir, "audio", "c".repeat(64) + ".wav");
  writeFileSync(orphan, "Audio from after the snapshot");
  old(orphan);
  writeFileSync(join(dir, "library.sqlite"), Buffer.alloc(8192, 7));
  const restored = new Library(dir);
  assert.equal(restored.get(id).title, "Before damage");
  assert.ok(existsSync(orphan));
  assert.ok(readdirSync(dir).some((name) => name.startsWith("library.damaged-")));
  restored.db.close();
});

test("An interrupted import resumes after reopening and keeps playlist order", { timeout: 20_000 }, async () => {
  const dir = home();
  let lib = new Library(dir);
  async function until(check) {
    for (let i = 0; i < 1000; i++) {
      if (check()) return;
      await delay(5);
    }
    assert.fail("Import did not reach the expected state");
  }
  try {
    const wav = (index) => render({ ...demo().tracks[index], duration: 2 });
    const first = await lib.upload(Readable.from([wav(0)]), "First.wav");
    const second = await lib.upload(Readable.from([wav(1)]), "Second.wav");
    const playlist = join(dir, "Set.m3u");
    writeFileSync(playlist, [first.path, second.path, first.path].join("\n"));
    const review = await lib.prepare([first, second, { path: playlist }]);
    const request = { token: review.token, selection: [0, 1], playlists: [0], setup: true };
    assert.throws(() => lib.start({ ...request, selection: [0, 0] }), /Invalid import selection/);
    lib.start(request);
    await until(() => lib.job.done >= 1);
    assert.equal(lib.job.done, 1);
    lib.jobController.abort();
    await until(() => !lib.job.busy);
    const id = lib.library().tracks[0].id;
    old(second.path);
    lib.db.close();

    lib = new Library(dir);
    assert.equal(lib.job.paused, true);
    assert.equal(lib.job.done, 1);
    assert.ok(existsSync(second.path));
    lib.controlImport("resume");
    await until(() => !lib.job.busy);
    assert.deepEqual(lib.job.errors, []);
    const library = lib.library();
    assert.equal(library.setupPending, false);
    assert.equal(library.tracks.length, 2);
    const other = library.tracks.find((track) => track.id !== id);
    assert.deepEqual(library.lists[0].chapters[0].ids, [id, other.id, id]);
    assert.deepEqual(library.recent, [id, other.id]);
    assert.equal(lib.setting("importQueue"), null);
  } finally {
    lib.jobController?.abort();
    await until(() => !lib.job.busy);
    lib.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("One unreadable row or setting does not hide the rest of the library", () => {
  const lib = new Library(home());
  const count = lib.library().tracks.length;
  lib.db.prepare("INSERT INTO tracks VALUES(?,?,?)").run("broken", null, "{not json");
  lib.db.prepare("INSERT INTO lists VALUES(?,?)").run("broken", "[1,");
  lib.db.prepare("INSERT OR REPLACE INTO settings VALUES(?,?)").run("layout", "{");
  const library = lib.library();
  assert.equal(library.tracks.length, count);
  assert.equal(library.layout, "list");
  lib.db.close();
});

test("Hidden track columns stay with the library and accept only optional columns", () => {
  const dir = home();
  const lib = new Library(dir);
  assert.deepEqual(lib.library().hiddenTrackColumns, []);
  lib.mutate({ action: "track-columns", value: ["bitrate", "genre", "bitrate"] });
  assert.deepEqual(lib.library().hiddenTrackColumns, ["bitrate", "genre"]);
  assert.throws(() => lib.mutate({ action: "track-columns", value: ["title"] }), /Invalid track columns/);
  assert.throws(() => lib.mutate({ action: "track-columns", value: "genre" }), /Invalid track columns/);
  lib.db.close();
  const reopened = new Library(dir);
  assert.deepEqual(reopened.library().hiddenTrackColumns, ["bitrate", "genre"]);
  reopened.db.close();
});

test("The cached library follows every change", () => {
  const lib = new Library(home());
  for (const track of demo().tracks.slice(0, 2)) lib.save({ ...track, demo: false });
  const [first] = lib.library().tracks;
  assert.equal(lib.library().tracks, lib.library().tracks, "Unchanged data reuses the parse");
  lib.edit({ ids: [first.id], patch: { title: "Renamed" } });
  assert.equal(lib.library().tracks.find((t) => t.id === first.id).title, "Renamed");
  // A write from another connection also invalidates the cache.
  const other = new DatabaseSync(join(lib.dir, "library.sqlite"));
  const row = JSON.parse(other.prepare("SELECT data FROM tracks WHERE id=?").get(first.id).data);
  other.prepare("UPDATE tracks SET data=? WHERE id=?").run(JSON.stringify({ ...row, title: "Elsewhere" }), first.id);
  other.close();
  assert.equal(lib.library().tracks.find((t) => t.id === first.id).title, "Elsewhere");
  lib.db.close();
});

test("Saved lists are validated and keep server-owned fields", () => {
  const lib = new Library(home());
  for (const track of demo().tracks.slice(0, 2)) lib.save({ ...track, demo: false });
  const [a, b] = lib.library().tracks;
  const save = (list) => lib.mutate({ action: "save", list });
  assert.throws(() => save({ name: "No id", chapters: [{ ids: [] }] }), /Invalid playlist/);
  assert.throws(() => save(null), /Invalid playlist/);
  assert.throws(() => save({ id: "x", name: " ", chapters: [{ ids: [] }] }), /Enter a name/);
  save({
    id: "mine",
    name: "  Warm up  ",
    kind: "weird",
    origin: "rekordbox",
    folders: ["Club", 7],
    chapters: [{ name: "", ids: [a.id, "ghost", 3, b.id], target: "x", energy: "arc" }],
  });
  const saved = lib.lists().find((l) => l.id === "mine");
  assert.equal(saved.name, "Warm up");
  assert.equal(saved.kind, "playlist");
  assert.equal(saved.origin, undefined, "The page cannot claim a Rekordbox origin");
  assert.deepEqual(saved.folders, ["Club"]);
  assert.deepEqual(saved.chapters, [{ name: "Tracks", ids: [a.id, b.id], target: 0, energy: "arc" }]);
  lib.db.close();
});

test("Edited cues and tags are reduced to valid values", () => {
  const lib = new Library(home());
  for (const track of demo().tracks.slice(0, 2)) lib.save({ ...track, demo: false });
  const t = lib.library().tracks.find((x) => x.duration > 10);
  const [edited] = lib.edit({
    ids: [t.id],
    patch: {
      tags: ["a", "", 5],
      cues: [
        null,
        { time: 1, name: 9, type: 4, num: 2, end: 0.5, color: [1, 2, 300], extra: "drop" },
        { time: 2.5, name: "Drop", type: 0, num: 1, color: [255, 0, 0] },
        { time: -1, name: "Before" },
        { time: t.duration + 5, name: "After" },
      ],
    },
  });
  assert.deepEqual(edited.tags, ["a", "5"]);
  assert.deepEqual(edited.cues, [
    { name: "Cue", time: 1, type: 0, num: 2 },
    { name: "Drop", time: 2.5, type: 0, num: 1, color: [255, 0, 0] },
  ]);
  lib.db.close();
});

test("Removing a track deletes its cover and transcode, and startup sweeps orphans", () => {
  const dir = home();
  const lib = new Library(dir);
  for (const track of demo().tracks.slice(0, 2)) lib.save({ ...track, demo: false });
  const [t] = lib.library().tracks;
  const cover = lib.cover(t.id);
  const transcode = join(dir, "audio", t.id + ".m4a");
  writeFileSync(cover, "jpg");
  writeFileSync(transcode, "m4a");
  lib.mutate({ action: "remove", ids: [t.id] });
  assert.ok(!existsSync(cover) && !existsSync(transcode));

  const orphan = join(dir, "covers", "00000000-0000-0000-0000-000000000000.jpg");
  const part = join(dir, "audio", "upload.part");
  const upload = join(dir, "audio", "a".repeat(64) + ".wav");
  const fresh = join(dir, "covers", "11111111-1111-1111-1111-111111111111.jpg");
  for (const path of [orphan, part, upload, fresh]) writeFileSync(path, "x");
  for (const path of [orphan, part, upload]) old(path);
  lib.db.close();
  new Library(dir).db.close();
  assert.ok(!existsSync(orphan) && !existsSync(part) && !existsSync(upload));
  assert.ok(existsSync(fresh), "Recent files may belong to another process");
});

test("Backups keep the newest ten", () => {
  const dir = home();
  const lib = new Library(dir);
  for (let i = 0; i < 12; i++)
    writeFileSync(join(dir, "backups", `2020-01-${String(i + 1).padStart(2, "0")}T00-00-00.000Z.sqlite`), "");
  const latest = lib.snapshot();
  const kept = readdirSync(join(dir, "backups")).sort();
  assert.equal(kept.length, 10);
  assert.ok(kept.includes(latest.split(/[\\/]/).at(-1)));
  assert.ok(!kept.includes("2020-01-01T00-00-00.000Z.sqlite"));
  lib.db.close();
});

test("A collection scan skips system folders and reports unreadable entries instead of failing", async () => {
  const root = home();
  const wav = render({ ...demo().tracks[0], duration: 1 });
  writeFileSync(join(root, "Track.wav"), wav);
  mkdirSync(join(root, "$RECYCLE.BIN"));
  writeFileSync(join(root, "$RECYCLE.BIN", "Deleted.wav"), wav);
  // Same name in two Unicode forms. Some file systems store both.
  writeFileSync(join(root, "Café.wav"), wav);
  writeFileSync(join(root, "Café.wav"), wav);
  const { files, summary } = await inventory(root);
  const names = [...files.values()].map((f) => f.path.split(/[\\/]/).at(-1).normalize("NFC"));
  assert.ok(names.includes("Track.wav"));
  assert.ok(!names.includes("Deleted.wav"));
  assert.equal(names.filter((n) => n === "Café.wav").length, 1);
  assert.ok(Array.isArray(summary.issues));
});

test("An upload over its limit stops and leaves no partial file", async () => {
  const { Readable } = await import("node:stream");
  const lib = new Library(home());
  const body = () => Readable.from([Buffer.alloc(600, 1), Buffer.alloc(600, 2)]);
  await assert.rejects(lib.upload(body(), "Big.wav", 1000), /too large/);
  assert.ok(!readdirSync(join(lib.dir, "audio")).some((n) => n.endsWith(".part")));
  const kept = await lib.upload(body(), "Fine.wav", 4096);
  assert.ok(existsSync(kept.path));
  await assert.rejects(lib.upload(Readable.from([]), "Empty.wav"), /empty/);
  lib.db.close();
});

test("Fresh libraries are empty and upgrades keep tracks used by saved sets", () => {
  const lib = new Library(home());
  assert.deepEqual(lib.library().tracks, []);
  assert.deepEqual(lib.library().lists, []);
  assert.equal(lib.library().setupPending, true);

  const { tracks, lists } = demo();
  tracks.forEach(track => lib.save(track));
  lists.forEach(list => lib.saveList(list));
  lib.setting("samples", true);
  assert.deepEqual(lib.library().tracks, []);
  assert.deepEqual(lib.library().lists, []);

  const saved = { ...lists[0], name: "My saved set", folders: [] };
  lib.saveList(saved);
  const visible = lib.library();
  assert.deepEqual(visible.lists.map(list => list.name), [saved.name]);
  assert.deepEqual(visible.tracks.map(track => track.id), saved.chapters.flatMap(chapter => chapter.ids));
  lib.db.close();
});
