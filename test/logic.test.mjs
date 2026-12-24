import test from "node:test";
import assert from "node:assert/strict";
import { demo } from "../server/demo.mjs";
import {
  camelot,
  note,
  keys,
  match,
  harmony,
  arrange,
  cuesFor,
} from "../src/music.mjs";
import { parseLibrary, serialize } from "../server/formats.mjs";
import { Library } from "../server/library.mjs";
import { mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";

// Drive-less fixture paths resolve against the current drive on Windows.
const native = (path) => (process.platform === "win32" ? resolve(path) : path);
import { tmpdir } from "node:os";
const { tracks } = demo();
test("Camelot spelling, wraparound and relative keys", () => {
  for (const k of keys) assert.equal(camelot(note(k)), k);
  assert.equal(camelot("A minor"), "8A");
  assert.equal(camelot("G#m"), "1A");
  assert.equal(camelot("C major"), "8B");
  // Enharmonic spellings, Open Key, and an uppercase B that is not a flat sign.
  assert.equal(camelot("Cb"), "1B");
  assert.equal(camelot("E#"), "7B");
  assert.equal(camelot("B#m"), "5A");
  assert.equal(camelot("1d"), "8B");
  assert.equal(camelot("1m"), "8A");
  assert.equal(camelot("12m"), "7A");
  assert.equal(camelot("EBM"), "");
  assert.equal(harmony("1A", "12A")[0], 0.9);
  assert.equal(harmony("7A", "7B")[0], 0.94);
  assert.ok(harmony("1A", "8B")[0] < 0.2);
});
test("Half-time transitions and every sort preserve track IDs", () => {
  assert.equal(
    match({ ...tracks[0], bpm: 64 }, { ...tracks[1], bpm: 128 }).factor,
    0.5,
  );
  for (const k of ["rise", "arc", "smooth", "mood", "energy", "bpm", "dance"])
    assert.deepEqual(new Set(arrange(tracks, k)), new Set(tracks));
  assert.equal(arrange(tracks, "smooth")[0], tracks[0]);
});
test("Cue times are valid for short tracks", () => {
  for (const duration of [1, 3, 31, 71, 298])
    for (const c of cuesFor(duration, 127, 0.25))
      assert.ok(c.time >= 0 && c.time < duration);
});
test("Rekordbox XML and M3U8 preserve paths, playlist order and UTF-8", () => {
  const entries = tracks.slice(0, 3).map((t, i) => ({
    ...t,
    path: native("/tmp/Mé & #" + i + ".flac"),
    title: 'Mix "a" & <b>',
  }));
  for (const type of ["xml", "m3u8", "crate"]) {
    const parsed = parseLibrary(
      "sample." + type,
      Buffer.from(serialize("A & B", entries, type)),
    );
    assert.deepEqual(
      parsed.lists[0].paths,
      entries.map((t) => t.path),
    );
    if (type === "xml") {
      const meta = parsed.tracks.get(entries[1].path);
      assert.equal(meta.title, entries[1].title);
      assert.deepEqual(meta.cues, entries[1].cues);
    }
  }
});
test("Traktor NML, VirtualDJ, Apple plist and Serato crate references", () => {
  // Traktor stores the drive letter as the volume on Windows and the disk name on macOS.
  const volume = process.platform === "win32" ? "C:" : "HD";
  const nmlPath = process.platform === "win32" ? "C:\\tmp\\a.wav" : "/tmp/a.wav";
  const nml = `<NML><COLLECTION><ENTRY TITLE="Song"><LOCATION DIR="/:tmp/:" FILE="a.wav" VOLUME="${volume}"/><CUE_V2 NAME="start" START="1234"/></ENTRY></COLLECTION><NODE TYPE="PLAYLIST" NAME="mix"><PRIMARYKEY KEY="${volume}/:tmp/:a.wav"/></NODE></NML>`;
  const parsed = parseLibrary("/tmp/a.nml", Buffer.from(nml));
  assert.equal(parsed.lists[0].paths[0], nmlPath);
  assert.equal(parsed.tracks.get(nmlPath).cues[0].time, 1.234);
  const vdj =
    '<VirtualDJ_Database><Song FilePath="/tmp/b.mp3"><Tags Author="Mike"/></Song></VirtualDJ_Database>';
  assert.equal(
    parseLibrary("a.xml", Buffer.from(vdj)).tracks.get(native("/tmp/b.mp3"))
      .artist,
    "Mike",
  );
  // Music on Windows writes drive-qualified URLs.
  const appleUrl =
    process.platform === "win32" ? "file:///C:/tmp/b.mp3" : "file:///tmp/b.mp3";
  const apple =
    `<plist><dict><key>Tracks</key><dict><key>1</key><dict><key>Location</key><string>${appleUrl}</string></dict></dict><key>Playlists</key><array><dict><key>Name</key><string>Tunes</string><key>Playlist Items</key><array><dict><key>Track ID</key><integer>1</integer></dict></array></dict></array></dict></plist>`;
  assert.equal(
    parseLibrary("b.xml", Buffer.from(apple)).lists[0].paths[0],
    process.platform === "win32" ? "C:\\tmp\\b.mp3" : "/tmp/b.mp3",
  );
  function chunk(name, data) {
    const head = Buffer.alloc(8);
    head.write(name);
    head.writeUInt32BE(data.length, 4);
    return Buffer.concat([head, data]);
  }
  const crate = chunk(
    "otrk",
    chunk("ptrk", Buffer.from("tmp/a.mp3", "utf16le").swap16()),
  );
  assert.equal(
    parseLibrary("mix.crate", crate).lists[0].paths[0],
    native("/tmp/a.mp3"),
  );
});
test("Library transactions roll back failed changes and persist successful edits", () => {
  const home = mkdtempSync(join(tmpdir(), "taal-test-"));
  const db = new Library(home);
  db.save({ ...tracks[0], demo: false });
  const id = tracks[0].id;
  assert.throws(() => db.edit({ ids: [id, "gone"], patch: { title: "X" } }));
  assert.equal(db.get(id).title, tracks[0].title);
  db.edit({ ids: [id], patch: { title: "New" } });
  db.db.close();
  const again = new Library(home);
  assert.equal(again.get(id).title, "New");
  assert.ok(again.snapshot().endsWith(".sqlite"));
  again.mutate({ action: "remove", ids: [id] });
  assert.ok(
    !again.lists().some((l) => l.chapters.some((c) => c.ids.includes(id))),
  );
  again.db.close();
});
test("Repeated tracks keep all positions after arrangement", () => {
  const sorted = arrange([tracks[0], tracks[1], tracks[0]], "arc");
  assert.equal(sorted.filter((t) => t === tracks[0]).length, 2);
  assert.ok(sorted.includes(tracks[1]));
});
