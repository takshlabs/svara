import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyze } from "../server/analyze.mjs";
import { Library } from "../server/library.mjs";
import { setTimeout as delay } from "node:timers/promises";

async function fixture(t, filter) {
  const dir = await mkdtemp(join(tmpdir(), "taal-profile-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "Signal.wav");
  execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", filter, "-c:a", "pcm_f32le", path,
  ]);
  return path;
}

function near(actual, expected, delta) {
  assert.ok(Math.abs(actual - expected) <= delta, `${actual} not near ${expected}`);
}

test("both loudness and spectrum survive opposite-phase stereo", async (t) => {
  const path = await fixture(t, "aevalsrc=0.5*sin(2*PI*1000*t)|-0.5*sin(2*PI*1000*t):s=48000:d=5");
  const { audioProfile } = await analyze({ path });
  assert.ok(audioProfile, "missing audio profile");
  near(audioProfile.integratedLufs, -6, 0.3);
  near(audioProfile.truePeakDbtp, -6, 0.2);
  near(audioProfile.loudnessRangeLu, 0, 0.2);
  assert.equal(audioProfile.spectrum.channels, 2);
  assert.ok(audioProfile.spectrum.mid > 99);
  near(audioProfile.spectrum.centroidHz, 1000, 3);
});

test("spectral measures separate a bass tone from a high tone", async (t) => {
  const bass = await analyze({ path: await fixture(t, "sine=f=100:r=48000:d=4") });
  const high = await analyze({ path: await fixture(t, "sine=f=14000:r=48000:d=4") });
  assert.ok(bass.audioProfile?.spectrum && high.audioProfile?.spectrum, "missing spectral measures");
  assert.ok(bass.audioProfile.spectrum.low > 99);
  near(bass.audioProfile.spectrum.centroidHz, 100, 3);
  assert.ok(high.audioProfile.spectrum.high > 99);
  near(high.audioProfile.spectrum.centroidHz, 14000, 3);
  assert.equal(high.audioProfile.spectrum.upperHz, 20000);
});

test("per-channel spectra use power shares and respect the source bandwidth", async (t) => {
  const path = await fixture(t, "aevalsrc=0.5*sin(2*PI*100*t)|0.25*sin(2*PI*3000*t):s=16000:d=1");
  const { audioProfile: { spectrum } } = await analyze({ path });
  near(spectrum.low, 80, 0.2);
  near(spectrum.high, 20, 0.2);
  near(spectrum.centroidHz, 680, 3);
  assert.equal(spectrum.upperHz, 8000);
});

test("silence and short clips do not get invented loudness or range values", async (t) => {
  const silent = await analyze({ path: await fixture(t, "anullsrc=r=48000:cl=mono:d=4") });
  const short = await analyze({ path: await fixture(t, "sine=f=100:r=48000:d=0.2") });
  assert.ok(silent.audioProfile && short.audioProfile, "missing audio profile");
  assert.equal(silent.audioProfile.integratedLufs, null);
  assert.equal(silent.audioProfile.loudnessRangeLu, null);
  assert.equal(silent.audioProfile.truePeakDbtp, null);
  assert.equal(silent.audioProfile.spectrum, null);
  assert.equal(short.audioProfile.integratedLufs, null);
  assert.equal(short.audioProfile.loudnessRangeLu, null);
  near(short.audioProfile.truePeakDbtp, -18.1, 0.2);
});

test("backfill reads existing files without changing metadata, edits or grids", async (t) => {
  const path = await fixture(t, "sine=f=300:r=44100:d=4");
  const dir = await mkdtemp(join(tmpdir(), "taal-profile-db-"));
  const lib = new Library(dir);
  t.after(async () => {
    lib.db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const existing = {
    id: "existing", path, title: "My edit", bpm: 128, bpmSource: "Manual",
    key: "5A", tags: ["warmup"], cues: [{ time: 2, name: "Start" }],
    wave: [1, 2, 3], edits: ["bpm", "cues"],
  };
  lib.save({ ...existing, audioProfile: { spectrum: null, integratedLufs: -18 } });
  lib.save({ id: "missing", path: join(dir, "missing.wav"), title: "Missing" });
  assert.equal(lib.library().pendingProfiles, 2);
  const job = lib.backfillProfiles();
  assert.throws(() => lib.backfillProfiles(), /active/i);
  for (let i = 0; job.busy && i < 500; i++) await delay(10);
  assert.equal(job.busy, false);
  assert.equal(job.done, 2);
  assert.equal(job.updated, 1);
  assert.equal(job.errors.length, 1);
  const { audioProfile, waveColors, ...unchanged } = lib.get(existing.id);
  assert.ok(waveColors.full);
  assert.equal(lib.library().tracks.find(t => t.id === existing.id).rgbOverview, waveColors.overview);
  assert.deepEqual(unchanged, existing);
  assert.ok(Number.isFinite(audioProfile.integratedLufs));
  assert.equal(lib.library().pendingProfiles, 1);
  assert.equal(lib.backfillProfiles(existing.id).total, 0);
  const refresh = lib.backfillProfiles(existing.id, true);
  assert.equal(refresh.total, 1);
  lib.edit({ids:[existing.id], patch:{dance:6,addTag:"live"}});
  for (let i = 0; refresh.busy && i < 500; i++) await delay(10);
  assert.equal(refresh.updated, 1);
  assert.equal(lib.get(existing.id).dance, 6);
  assert.deepEqual(lib.get(existing.id).tags, ["warmup","live"]);
});

test("catalog reference stays separate from track data and accepts only exact release links", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "taal-catalog-db-"));
  const lib = new Library(dir);
  t.after(async () => {
    lib.db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const track = { id: "local", path: join(dir, "Local.wav"), title: "Local", bpm: 127, key: "8A", genre: "House" };
  lib.save(track);
  const id = "0DiWol3AO6WpXZgp0goxAV";
  const save = (chosic) => lib.edit({ ids: [track.id], patch: { chosic } });
  assert.throws(() => save({ link: "https://www.chosic.com.example/music-genre-finder/?track=" + id }), /Chosic or Spotify/);
  save({ link: "https://open.spotify.com/track/" + id + "?si=ignored", bpm: "123", key: "D Major", genre: "French house", length: "5:20" });
  const { chosic, ...stored } = lib.get(track.id);
  assert.deepEqual(chosic, { id, bpm: 123, key: "10B", genre: "French house", duration: 320 });
  assert.deepEqual(stored, { ...track, edits: [] });
  save(null);
  assert.equal(lib.get(track.id).chosic, undefined);
});
