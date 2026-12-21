import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demo, render } from "../server/demo.mjs";
import { Library } from "../server/library.mjs";
import { applyXml, inventory, sync } from "../server/source.mjs";
import { energyRanks } from "../server/energy.mjs";
import { gridAt, positionOnGrid, transitionPlan } from "../src/grid.mjs";
import { parseLibrary } from "../server/formats.mjs";

test("Relink a moved track, retain repeated playlist positions, and preserve user edits on rescan", async () => {
  const temp = mkdtempSync(join(tmpdir(), "taal-source-"));
  const root = join(temp, "music");
  mkdirSync(root);
  const path = join(root, "Track #1.wav"),
    old = join(root, "old", "Track #1.wav");
  const audio = render({ ...demo().tracks[0], duration: 10 });
  writeFileSync(path, audio);
  // Keep "#" literal, as some exports do. Windows paths need a leading slash and forward slashes.
  const location = (p) =>
    "file://localhost" +
    (process.platform === "win32" ? "/" + p.replaceAll("\\", "/") : p)
      .replaceAll(" ", "%20");
  const xml = join(temp, "snapshot.xml");
  const content = (
    name,
  ) => `<DJ_PLAYLISTS><COLLECTION><TRACK TrackID="1" Location="${location(path)}" Size="${audio.length}" Name="${name}" AverageBpm="126" Tonality="08A">
  <TEMPO Inizio="0.13" Bpm="126" Metro="4/4" Battito="1"/><POSITION_MARK Name="Loop" Start="2" End="4" Num="2" Type="4"/>
  </TRACK><TRACK TrackID="2" Location="${location(old)}" Size="${audio.length}"/></COLLECTION>
  <PLAYLISTS><NODE Type="0" Name="ROOT"><NODE Type="1" Name="Mix" KeyType="0"><TRACK Key="2"/><TRACK Key="1"/></NODE></NODE></PLAYLISTS></DJ_PLAYLISTS>`;
  writeFileSync(xml, content("Snapshot title"));
  const { summary } = await inventory(root, xml);
  assert.equal(summary.relinked, 1);
  const lib = new Library(join(temp, "data"));
  let job = {};
  await sync(lib, { root, xml }, job);
  assert.deepEqual(job.errors, []);
  const track = lib.library().tracks[0],
    list = lib.library().lists[0];
  assert.equal(track.key, "8A");
  assert.equal(track.bpm, 126);
  assert.deepEqual(list.chapters[0].ids, [track.id, track.id]);
  assert.equal(track.cues[0].type, 4);
  assert.equal(track.cues[0].num, 2);
  lib.edit({ ids: [track.id], patch: { title: "Local edit", cues: [] } });
  writeFileSync(xml, content("New source title"));
  job = {};
  await sync(lib, { root, xml }, job);
  assert.equal(job.updated, 0);
  assert.equal(lib.get(track.id).title, "Local edit");
  assert.deepEqual(lib.get(track.id).cues, []);
  const exported = lib.export({
    name: "Mix",
    ids: list.chapters[0].ids,
    type: "xml",
  });
  const parsed = parseLibrary(xml, Buffer.from(exported));
  assert.deepEqual(parsed.lists[0].paths, [path, path]);
  assert.deepEqual(parsed.tracks.get(path).rekordbox.marks, []);
  assert.equal(parsed.tracks.get(path).rekordbox.tempos[0].time, 0.13);
  lib.edit({
    ids: [track.id],
    patch: {
      chosic: {
        link: "https://www.chosic.com/music-genre-finder/?track=0DiWol3AO6WpXZgp0goxAV",
        length: "0:10",
      },
    },
  });
  writeFileSync(path, render({ ...demo().tracks[0], duration: 11 }));
  job = {};
  await sync(lib, { root, xml }, job);
  assert.equal(job.updated, 1);
  assert.equal(lib.get(track.id).chosic?.duration, 10);
  assert.equal(lib.get(track.id).duration, 11);
  lib.db.close();
});

test("Beat and bar snaps use the meter and local tempo from the current grid segment", () => {
  const track = {
    duration: 100,
    bpm: 140,
    cues: [],
    rekordbox: {
      tempos: [
        { time: 0.25, bpm: 120, meter: "4/4", beat: 1 },
        { time: 10, bpm: 150, meter: "3/4", beat: 2 },
      ],
    },
  };
  assert.equal(positionOnGrid(track, 2.2, true), 2.25);
  assert.equal(gridAt(track, 12).bpm, 150);
  assert.ok(Math.abs(positionOnGrid(track, 10.9, true) - 10.8) < 1e-9);
  const contender = { ...track, rekordbox: undefined, bpm: 150 };
  assert.equal(transitionPlan(track, contender, { startA: 7 }).canSync, false);
  assert.equal(transitionPlan(track, contender, { startA: 15 }).canSync, true);
});

test("Energy ranks spread a dense collection, preserve ties, and increase with signal", () => {
  const tracks = Array.from({ length: 100 }, (_, i) => ({
    id: i,
    db: -14 + i * 0.08,
    pulse: 0.2,
    bottom: 0.3,
    brightness: 0.4,
  }));
  tracks[1] = { ...tracks[0], id: 1 };
  const ranks = energyRanks(tracks);
  assert.equal(ranks.get(0), ranks.get(1));
  assert.equal(ranks.get(0), 1);
  assert.equal(ranks.get(99), 10);
  assert.equal(new Set(ranks.values()).size, 10);
});
