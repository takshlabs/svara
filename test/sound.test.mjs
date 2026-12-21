import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import {
  available,
  filters,
  frames,
  logMel,
  model,
  rate,
  repeatPad,
  soundVector,
  windowAudio,
  windowStarts,
} from "../ml/clap.mjs";
import {
  decodeVector,
  encodeVector,
  soundModel,
  trackVector,
} from "../src/sound.mjs";
import { Library } from "../server/library.mjs";
import { readLibrary } from "../server/learning.mjs";

const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

test("Windows sit at 25, 50 and 75% of the track, as Setgraph's", () => {
  assert.deepEqual(windowStarts(315.4278958333333), [73.857, 152.714, 231.571]);
  assert.deepEqual(windowStarts(576.0000416666667), [139, 283, 427]);
  assert.deepEqual(windowStarts(14), [0, 2, 4]);
  assert.deepEqual(windowStarts(10), [0]);
  assert.deepEqual(windowStarts(1.2), [0]);
});

test("Mel bands match librosa's Slaney filters for CLAP", () => {
  assert.equal(filters.length, 64);
  // Reference values from librosa.filters.mel(sr=48000, n_fft=1024, n_mels=64,
  // fmin=50, fmax=14000, htk=False, norm="slaney").
  for (const [m, first, last, sum] of [
    [0, 2, 3, 0.02096329815685749],
    [20, 25, 27, 0.021798275411128998],
    [63, 268, 298, 0.021328069269657135],
  ]) {
    const { first: f, w } = filters[m];
    assert.equal(f, first);
    assert.equal(f + w.length - 1, last);
    assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - sum) < 1e-8); // librosa keeps float32
  }
});

test("Log-mel matches librosa's STFT with CLAP's repeat padding", () => {
  const n = 7 * rate;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    x[i] =
      0.5 * Math.sin(2 * Math.PI * 440 * t) +
      (t > 2 ? 0.25 * Math.sin(2 * Math.PI * 3000 * t) : 0);
  }
  const mel = logMel(x);
  assert.equal(mel.length, frames * 64);
  assert.equal(frames, 1001);
  // From librosa on the same float32 signal (see the comment above).
  for (const [frame, band, want] of [
    [0, 5, 21.426499599762327],
    [100, 13, -38.32420732835535],
    [300, 40, -92.00884670860137],
    [800, 13, -100],
  ])
    assert.ok(
      Math.abs(mel[frame * 64 + band] - want) < 1e-3,
      `${frame},${band}: ${mel[frame * 64 + band]} vs ${want}`,
    );
  // A short clip repeats whole, then silence.
  const p = repeatPad(Float32Array.of(1, 2, 3));
  assert.deepEqual([...p.subarray(0, 7)], [1, 2, 3, 1, 2, 3, 1]);
  const q = repeatPad(new Float32Array(300000).fill(1));
  assert.equal(q[299999], 1);
  assert.equal(q[300000], 0);
});

test("Window audio is decoded from the start and averaged over two channels", () => {
  const dir = mkdtempSync(join(tmpdir(), "svara-sound-"));
  const file = join(dir, "tone.wav");
  // Left 440 Hz, right silent, 44.1 kHz.
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=44100:duration=24",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=44100:cl=mono",
    "-filter_complex",
    "[0][1]amerge=inputs=2,atrim=0:24",
    "-ac",
    "2",
    file,
  ]);
  return windowAudio(file, windowStarts(24)).then((audio) => {
    assert.equal(audio.length, 3);
    for (const a of audio) assert.equal(a.length, 10 * rate);
    const peak = Math.max(...audio[1].subarray(0, 48000).map(Math.abs));
    // FFmpeg's sine source peaks at 1/8; averaged with silence, 1/16.
    assert.ok(Math.abs(peak - 1 / 16) < 0.002, String(peak));
  });
});

test("Stored vectors keep their direction and the model name", () => {
  assert.equal(model, soundModel);
  const v = Float32Array.from({ length: 512 }, (_, i) => Math.sin(i * 0.37));
  const n = Math.hypot(...v);
  const unit = v.map((x) => x / n);
  const text = encodeVector(unit);
  assert.equal(text.length, 684);
  const back = decodeVector(text);
  assert.ok(dot(back, unit) > 0.9999);
  assert.ok(Math.abs(dot(back, back) - 1) < 1e-6);
  assert.equal(trackVector({ sound: { model: "other", v: text } }), undefined);
  assert.ok(trackVector({ sound: { model: soundModel, v: text } }));
});

test("Vectors stay out of the library payload and load separately", () => {
  const dir = mkdtempSync(join(tmpdir(), "svara-sound-lib-"));
  const lib = new Library(dir);
  const v = encodeVector(Float32Array.from({ length: 512 }, (_, i) => i % 7));
  lib.atomic(() => {
    lib.save({
      id: "a",
      title: "A",
      path: join(dir, "a.wav"),
      sound: { model: soundModel, v },
    });
    lib.save({ id: "b", title: "B", path: join(dir, "b.wav") });
  });
  const state = lib.library();
  assert.ok(state.tracks.every((t) => t.sound === undefined));
  assert.equal(state.sound.count, 1);
  assert.equal(state.sound.pending, 1);
  assert.deepEqual(lib.soundVectors(), {
    model: soundModel,
    ids: ["a"],
    vectors: [v],
  });
  lib.db.close();
  const read = readLibrary(dir).tracks;
  assert.equal(read.find((t) => t.id === "a").vector.length, 512);
  assert.equal(read.find((t) => t.id === "b").vector, undefined);
  assert.ok(read.every((t) => t.sound === undefined));
});

test(
  "Without the model, finding sound vectors says so",
  { skip: available() },
  () => {
    const lib = new Library(mkdtempSync(join(tmpdir(), "svara-sound-none-")));
    assert.throws(() => lib.backfillSound(), /not installed/);
    assert.equal(lib.library().sound.available, false);
  },
);

test(
  "With the model, a track gets a stable sound vector",
  { skip: !available() },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "svara-sound-model-"));
    const file = join(dir, "tone.wav");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=220:sample_rate=48000:duration=30",
      file,
    ]);
    const a = await soundVector(file, 30);
    assert.equal(a.vector.length, 512);
    assert.equal(a.windows.length, 3);
    assert.ok(Math.abs(dot(a.vector, a.vector) - 1) < 1e-5);
    const b = await soundVector(file, 30);
    assert.ok(dot(a.vector, b.vector) > 0.99999);
    // The job stores it with the track.
    const lib = new Library(dir);
    lib.save({ id: "t", title: "Tone", path: file, duration: 30 });
    const job = lib.backfillSound();
    while (job.busy) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(job.errors, []);
    assert.equal(job.updated, 1);
    assert.ok(dot(trackVector(lib.get("t")), a.vector) > 0.9999);
    assert.equal(lib.library().sound.pending, 0);
    lib.db.close();
    assert.ok(readFileSync(file).length > 0);
  },
);
