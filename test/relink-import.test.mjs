import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Library } from "../server/library.mjs";
import { demo, render } from "../server/demo.mjs";
import { nativePath } from "../server/formats.mjs";

async function until(check) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await delay(25);
  }
  assert.fail("Import did not finish");
}
const location = (p) =>
  "file://localhost" + (process.platform === "win32" ? "/" + p.replaceAll("\\", "/") : p);

test("A Rekordbox import relinks a moved file to the existing track and keeps its edits", async () => {
  const dir = mkdtempSync(join(tmpdir(), "svara-relink-"));
  const lib = new Library(join(dir, "data"));
  try {
    const before = join(dir, "old"), after = join(dir, "new");
    mkdirSync(before);
    mkdirSync(after);
    const audio = render({ ...demo().tracks[0], duration: 2 });
    const original = join(before, "Moved Track.wav");
    writeFileSync(original, audio);
    const first = await lib.prepare([{ path: before }]);
    lib.start({ token: first.token, selection: [0] });
    await until(() => !lib.job.busy);
    const [track] = lib.library().tracks;
    lib.edit({ ids: [track.id], patch: { notes: "Keep me" } });

    // The file moves. The Rekordbox export still lists the old location.
    const moved = join(after, "Moved Track.wav");
    renameSync(original, moved);
    const xml = join(dir, "rekordbox.xml");
    writeFileSync(xml, `<DJ_PLAYLISTS><COLLECTION><TRACK TrackID="1" Location="${location(original)}" Size="${audio.length}" Name="Moved Track"/></COLLECTION>
<PLAYLISTS><NODE Type="0" Name="ROOT"><NODE Type="1" Name="Set" KeyType="0"><TRACK Key="1"/></NODE></NODE></PLAYLISTS></DJ_PLAYLISTS>`);
    const review = await lib.prepare([{ path: after }, { path: xml }]);
    assert.equal(review.relinked, 1);
    const index = review.entries.findIndex((entry) => !entry.missing);
    assert.equal(review.entries[index].old, track.id);
    lib.start({ token: review.token, selection: [index], playlists: [0] });
    await until(() => !lib.job.busy);
    assert.deepEqual(lib.job.errors, []);
    const { tracks, lists } = lib.library();
    assert.equal(tracks.length, 1);
    assert.equal(lib.get(track.id).path, moved);
    assert.equal(lib.get(track.id).notes, "Keep me");
    assert.deepEqual(lists.find((list) => list.name === "Set").chapters[0].ids, [track.id]);
  } finally {
    lib.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Paths from another system are not treated as local files", () => {
  assert.equal(nativePath("/Users/me/Music/a.mp3", "win32"), false);
  assert.equal(nativePath("C:\\Music\\a.mp3", "win32"), true);
  assert.equal(nativePath("\\\\nas\\share\\a.mp3", "win32"), true);
  assert.equal(nativePath("/Users/me/Music/a.mp3", "darwin"), true);
  assert.equal(nativePath("C:\\Music\\a.mp3", "darwin"), false);
});

test("A library with tracks keeps a recent recovery snapshot", () => {
  const dir = mkdtempSync(join(tmpdir(), "svara-snapshot-"));
  try {
    let lib = new Library(dir);
    assert.equal(readdirSync(join(dir, "backups")).length, 0);
    lib.save({ ...demo().tracks[0], demo: false });
    lib.db.close();
    lib = new Library(dir);
    assert.equal(readdirSync(join(dir, "backups")).length, 1);
    lib.db.close();
    // A second launch on the same day reuses the snapshot.
    lib = new Library(dir);
    assert.equal(readdirSync(join(dir, "backups")).length, 1);
    lib.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("A failed edit rolls back so the next write still commits", () => {
  const dir = mkdtempSync(join(tmpdir(), "svara-rollback-"));
  try {
    const lib = new Library(dir);
    assert.throws(() => lib.atomic(() => {
      lib.setting("probe", 1);
      throw Error("Enter a title");
    }), /Enter a title/);
    assert.equal(lib.setting("probe"), null);
    lib.atomic(() => lib.setting("probe", 2));
    lib.db.close();
    const reopened = new Library(dir);
    assert.equal(reopened.setting("probe"), 2);
    reopened.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Finding sound vectors does not replace a paused import", () => {
  const dir = mkdtempSync(join(tmpdir(), "svara-paused-"));
  try {
    const lib = new Library(dir);
    lib.job = { busy: false, paused: true, kind: "import", done: 1, total: 2 };
    assert.throws(() => lib.backfillSound(), /active library job/);
    assert.equal(lib.job.paused, true);
    lib.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
