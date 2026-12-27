import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { sync as scan } from "../server/source.mjs";
import { Library } from "../server/library.mjs";
import { computeSid } from "../server/sid.mjs";
import { demo, render } from "../server/demo.mjs";
import { exportLibrary, restoreLibrary } from "../server/library-transfer.mjs";

function library(t) {
  const dir = mkdtempSync(join(tmpdir(), "svara-sync-"));
  const lib = new Library(dir);
  t.after(() => {
    lib.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return lib;
}
const sample = { ...demo().tracks[0], duration: 2 };
const wav = render(sample);
const fields = {
  title: "Away",
  artist: "A",
  duration: 200,
  cues: [{ name: "c", time: 5 }],
};
const state = { seq: 2, hash: "abc", base: { title: "Test" } };
test("Migration 2 stores bases and sequences", (t) => {
  const lib = library(t);
  assert.equal(lib.db.prepare("PRAGMA user_version").get().user_version, 2);
  lib.setSyncState("track", "id", state);
  assert.deepEqual(lib.syncState("track", "id"), state);
  assert.deepEqual(lib.allSyncState().get("track\0id"), {
    seq: 2,
    hash: "abc",
  });
});
test("Song IDs are stable when two files share a name and size", async (t) => {
  const lib = library(t);
  for (const id of ["first", "second"]) {
    mkdirSync(join(lib.dir, id));
    const path = join(lib.dir, id, "t.wav");
    writeFileSync(path, wav);
    lib.save({ id, path });
  }
  const sid = computeSid({ path: "t.wav" }, wav.length);
  assert.equal(await lib.ensureSids(), 2);
  assert.equal(lib.get("first").sid, sid);
  assert.equal(lib.get("second").sid, sid + ".2");
  assert.equal(await lib.ensureSids(), 0);
});
test("A placeholder appears in the library but has no audio or analysis job", (t) => {
  const lib = library(t);
  const id = lib.createPlaceholder("fabc", {
    ...fields,
    path: "/private",
    art: true,
  });
  assert.equal(lib.get(id).path, null);
  assert.equal(lib.library().tracks[0].away, true);
  assert.throws(() => lib.source(lib.get(id)), /unavailable/);
  assert.equal(lib.backfillProfiles().total, 0);
  lib.mutate({ action: "local-only", value: true });
  assert.equal(lib.library().localOnly, true);
});
test("A file matches a hidden placeholder by name and size", (t) => {
  const lib = library(t);
  const path = join(lib.dir, "t.wav");
  writeFileSync(path, wav);
  const id = lib.createPlaceholder(
    computeSid({ path: "x/t.wav" }, wav.length),
    fields,
  );
  lib.mutate({ action: "remove", ids: [id] });
  assert.equal(lib.get(id).hidden, true);
  assert.equal(lib.library().tracks.length, 0);
  assert.deepEqual(lib.setting("syncHidden"), [lib.get(id).sid]);
  assert.equal(lib.claimPlaceholder({ path, size: wav.length }), id);
  lib.saveList({ id: "list", chapters: [{ ids: [id] }] });
  assert.equal(lib.library().tracks[0].id, id);
});
test("Only one match by song and duration can claim a placeholder", (t) => {
  const lib = library(t);
  const id = lib.createPlaceholder("f1", fields);
  assert.equal(lib.claimPlaceholder({ ...fields, duration: 201.5 }), id);
  assert.equal(lib.claimPlaceholder({ ...fields, duration: 202 }), null);
  lib.createPlaceholder("f2", fields);
  assert.equal(lib.claimPlaceholder(fields), null);
});
test("Removing a file removes Svara copies only", (t) => {
  const lib = library(t);
  const name = "a".repeat(64) + ".wav";
  mkdirSync(join(lib.dir, "music"));
  for (const id of ["music", "audio"]) {
    const path = join(lib.dir, id, name);
    writeFileSync(path, wav);
    lib.save({ id, path });
    lib.mutate({ action: "remove", ids: [id] });
    assert.equal(existsSync(path), id === "music");
  }
});
test("Restore clears the account, cursor and sync state", async (t) => {
  const lib = library(t),
    other = library(t);
  lib.setSyncState("track", "id", state);
  lib.setting("syncAccount", { id: "a", email: "private@example.org" });
  lib.setting("syncCursor", 5);
  lib.createPlaceholder("ftest", fields);
  const signal = new AbortController().signal;
  const backup = await exportLibrary(lib, lib.dir, signal);
  const saved = new DatabaseSync(backup, { readOnly: true });
  try {
    assert.equal(saved.prepare("SELECT * FROM sync_state").get(), undefined);
    assert.equal(
      saved
        .prepare(
          "SELECT * FROM settings WHERE k IN ('syncAccount','syncCursor')",
        )
        .get(),
      undefined,
    );
  } finally {
    saved.close();
  }
  assert.ok(!readFileSync(backup).includes("private@example.org"));
  assert.deepEqual(lib.syncState("track", "id"), state);
  other.setSyncState("track", "id", state);
  await restoreLibrary(other, backup, signal);
  assert.equal(other.library().tracks[0].title, fields.title);
  assert.equal(other.syncState("track", "id"), null);
  assert.equal(other.setting("syncCursor"), null);
  assert.equal(other.setting("syncAccount"), null);
});
test("Rekordbox export omits placeholders", (t) => {
  const lib = library(t);
  const id = lib.createPlaceholder("fabc", fields);
  lib.save(sample);
  const xml = lib.export({ ids: [id, sample.id], name: "test", type: "xml" });
  assert.doesNotMatch(xml, /Away/);
  assert.match(xml, /Solar Flare/);
});
test("Import preserves the local ID, cue and manual tempo", async (t) => {
  const lib = library(t);
  const path = join(lib.dir, "t.wav");
  writeFileSync(path, wav);
  const sid = computeSid({ path }, wav.length);
  const id = lib.createPlaceholder(sid, {
    title: "Renamed",
    bpm: 120,
    bpmSource: "Manual",
    cues: [{ time: 1 }],
  });
  lib.mutate({ action: "remove", ids: [id] });
  const job = { done: 0, added: 0, updated: 0, total: 1, errors: [] };
  await lib.run(
    job,
    { entries: [{ path, meta: {} }], lists: [], xml: [] },
    new AbortController().signal,
  );
  assert.deepEqual(job.errors, []);
  const track = lib.get(id);
  assert.equal(track.path, path);
  assert.equal(track.sid, sid);
  assert.equal(track.title, "Renamed");
  assert.equal(track.bpm, 120);
  assert.deepEqual(track.cues, [{ time: 1 }]);
  assert.equal(track.hidden, undefined);
  assert.equal(track.away, undefined);
  assert.deepEqual(lib.setting("syncHidden"), []);
});

test("A collection scan fills a placeholder and keeps its set position", async (t) => {
  const lib = library(t);
  const root = join(lib.dir, "music");
  mkdirSync(root);
  const path = join(root, "t.wav");
  writeFileSync(path, wav);
  const sid = computeSid({ path }, wav.length);
  const id = lib.createPlaceholder(sid, {
    title: "Local edit",
    notes: "Keep this",
  });
  lib.saveList({ id: "test", name: "A", chapters: [{ ids: [id] }] });
  const job = {};
  await scan(lib, { root }, job);
  assert.deepEqual(job.errors, []);
  assert.equal(lib.get(id).path, path);
  assert.equal(lib.get(id).notes, "Keep this");
  assert.equal(lib.get(id).title, "Local edit");
  assert.equal(lib.get(id).sid, sid);
  assert.equal(lib.library().tracks.length, 1);
  assert.deepEqual(lib.lists()[0].chapters[0].ids, [id]);
});
