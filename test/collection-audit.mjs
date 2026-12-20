import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseLibrary, serialize } from "../server/formats.mjs";
import { inventory } from "../server/source.mjs";
import assert from "node:assert/strict";
const [dataDir, fixtureDir] = process.argv.slice(2);
if (!dataDir) throw Error("Supply the Taalsamhit data folder.");
const db = new DatabaseSync(join(dataDir, "library.sqlite"), {
  readOnly: true,
});
const collection = JSON.parse(
  db.prepare("SELECT v FROM settings WHERE k='collection'").get().v,
);
const { files, rb, aliases } = await inventory(collection.root, collection.xml);
const tracks = db
  .prepare("SELECT path,data FROM tracks WHERE path IS NOT NULL")
  .all()
  .map((row) => ({ ...JSON.parse(row.data), path: row.path }))
  .filter((t) => t.sourceRoot === collection.root);
assert.equal(tracks.length, files.size);
const byPath = new Map(tracks.map((t) => [t.path.normalize("NFC"), t]));
const byId = new Map(tracks.map((t) => [t.id, t]));
const linked = tracks.filter((track) => !!track.rekordbox);
let gridCount = 0,
  markCount = 0;
for (const row of files.values()) {
  if (!row.meta.rekordbox) continue;
  const track = byPath.get(row.path.normalize("NFC"));
  assert.deepEqual(track.rekordbox, row.meta.rekordbox);
  if (!track.edits?.includes("cues"))
    assert.deepEqual(track.cues, row.meta.rekordbox.marks);
  gridCount += track.rekordbox.tempos.length;
  markCount += track.rekordbox.marks.length;
}
const lists = db
  .prepare("SELECT data FROM lists")
  .all()
  .map((row) => JSON.parse(row.data))
  .filter((l) => l.origin === "rekordbox");
const expected = rb.lists
  .map((list) => ({
    ...list,
    paths: list.paths
      .map((p) => p.normalize("NFC"))
      .map((p) => aliases.get(p) || p)
      .map((p) => byPath.get(p)?.path)
      .filter(Boolean),
  }))
  .filter((list, i) => list.paths.length || !rb.lists[i].paths.length);
assert.deepEqual(
  lists.map((l) => ({
    name: l.name,
    folders: l.folders,
    paths: l.chapters[0].ids.map((id) => byId.get(id).path),
  })),
  expected,
);
const xml = serialize("Linked collection", tracks, "xml", expected);
const parsed = parseLibrary(join(dataDir, "Audit.xml"), Buffer.from(xml));
assert.deepEqual(parsed.lists, expected);
for (const t of linked) {
  assert.deepEqual(
    parsed.tracks.get(t.path).rekordbox.tempos,
    t.rekordbox.tempos,
  );
  assert.deepEqual(parsed.tracks.get(t.path).rekordbox.marks, t.cues);
}
if (fixtureDir) {
  mkdirSync(fixtureDir, { recursive: true });
  const selected = tracks
    .filter((t) => t.cues.some((c) => c.type === 4))
    .slice(0, 4);
  writeFileSync(
    join(fixtureDir, "Taalsamhit-Interop-Check.xml"),
    serialize("Taalsamhit Interop Check", selected, "xml"),
  );
}
const withTempo = linked.filter((t) => t.bpm > 0);
const withKey = linked.filter((t) => t.key);
const rawTempo = withTempo.filter(
  (t) => Math.abs(t.bpm - t.detectedBpm) <= t.bpm * 0.01,
).length;
const keyExact = withKey.filter((t) => t.key === t.detectedKey).length;
console.log({
  tracks: tracks.length,
  linked: linked.length,
  lists: lists.length,
  gridCount,
  markCount,
  relinked: aliases.size,
  positions: expected.reduce((total, l) => total + l.paths.length, 0),
  tempoWithinOnePercent: rawTempo,
  withTempo: withTempo.length,
  keyAgreement: keyExact,
  withKey: withKey.length,
  modelTagged: tracks.filter((t) => t.ml).length,
});
db.close();
