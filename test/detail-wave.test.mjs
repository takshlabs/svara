import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DETAIL_RATE, detailCache, measureSamples, readWav } from "../server/detail-wave.mjs";
import { Library } from "../server/library.mjs";
import { demo, render } from "../server/demo.mjs";

const rate = 22050;
const tone = (hz, seconds = 2, gain = 0.8) =>
  Float32Array.from({ length: rate * seconds }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / rate));
const bands = (bytes) => {
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < bytes.length; i++) sum[i % 4] += bytes[i];
  return sum.map((v) => v / (bytes.length / 4));
};

test("detail columns run at 150 per second with the band that carries the sound", () => {
  const low = measureSamples(tone(80), rate);
  assert.equal(low.length / 4, 2 * DETAIL_RATE);
  const [peak, l, m, h] = bands(low);
  assert.ok(peak > 200, "full-band peak near the top of the scale");
  assert.ok(l > 4 * m && l > 4 * h, `low band leads for 80 Hz (${l}, ${m}, ${h})`);
  const [, l2, m2, h2] = bands(measureSamples(tone(800), rate));
  assert.ok(m2 > 2 * l2 && m2 > h2, `mid band leads for 800 Hz (${l2}, ${m2}, ${h2})`);
  const [, l3, m3, h3] = bands(measureSamples(tone(6000), rate));
  assert.ok(h3 > 4 * l3 && h3 > m3, `high band leads for 6 kHz (${l3}, ${m3}, ${h3})`);
  assert.ok(measureSamples(new Float32Array(rate), rate).every((v) => v === 0), "silence stays at zero");
});

test("quiet passages stay quieter than loud ones on one scale", () => {
  const samples = new Float32Array(rate * 2);
  samples.set(tone(120, 1, 0.9));
  samples.set(tone(120, 1, 0.2), rate);
  const bytes = measureSamples(samples, rate);
  const half = bytes.length / 2;
  assert.ok(bands(bytes.subarray(0, half))[0] > 2 * bands(bytes.subarray(half))[0]);
});

test("generated sample tracks are read from their WAV", () => {
  const [track] = demo().tracks;
  const wav = readWav(render({ ...track, duration: 4 }));
  assert.equal(wav.rate, 16000);
  assert.equal(wav.samples.length, 64000);
  assert.ok(wav.samples.some((v) => Math.abs(v) > 0.1));
  assert.equal(readWav(Buffer.from("not a wav file at all, not at all, really not")), null);
});

test("the cache keys on file size and time and keeps one file per track", async () => {
  const dir = mkdtempSync(join(tmpdir(), "srava-detail-"));
  const cache = detailCache(dir);
  assert.equal(await cache.read("a", 10, 20), null);
  await cache.write("a", 10, 20, new Uint8Array([1, 2, 3, 4]));
  assert.deepEqual([...(await cache.read("a", 10, 20))], [1, 2, 3, 4]);
  assert.equal(await cache.read("a", 10, 21), null, "a changed file is measured again");
  await cache.write("a", 11, 21, new Uint8Array([5, 6, 7, 8]));
  assert.equal(readdirSync(join(dir, "detail-waves")).length, 1);
  await cache.clear("a");
  assert.equal(readdirSync(join(dir, "detail-waves")).length, 0);
});

test("the library measures a sample track once and serves the cache after that", async () => {
  const dir = mkdtempSync(join(tmpdir(), "srava-detail-lib-"));
  const lib = new Library(dir);
  const [track] = demo().tracks;
  lib.save({ ...track, duration: 6 });
  const first = await lib.detailWave(track.id);
  assert.equal(first.rate, DETAIL_RATE);
  assert.equal(first.columns, 6 * DETAIL_RATE);
  assert.equal(Buffer.from(first.data, "base64").length, first.columns * 4);
  assert.equal(readdirSync(join(dir, "detail-waves")).length, 1);
  assert.deepEqual(await lib.detailWave(track.id), first);
  lib.db.close();
});

test("a track without audio on this computer has no detail waveform and no error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "srava-detail-none-"));
  const lib = new Library(dir);
  const [track] = demo().tracks;
  lib.save({ ...track, id: "no-file", demo: false, path: undefined, duration: 6 });
  lib.save({ ...track, id: "moved", demo: false, path: join(dir, "missing.wav"), duration: 6 });
  assert.equal(await lib.detailWave("no-file"), null);
  assert.equal(await lib.detailWave("moved"), null);
  lib.db.close();
});
