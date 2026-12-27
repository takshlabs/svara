import { test } from "node:test";
import assert from "node:assert/strict";
import { spectrumMeter } from "../server/spectrum.mjs";

test("RGB waveform color follows bass, mids and highs over time", () => {
  const rate = 16000;
  const meter = spectrumMeter(rate, 2);
  const frequencies = [80, 600, 4000];
  for (const hz of frequencies) {
    const frames = Float32Array.from({ length: rate * 2 }, (_, i) => {
      const signal =
        0.35 * Math.sin((2 * Math.PI * hz * Math.floor(i / 2)) / rate);
      return i % 2 ? -signal : signal;
    });
    meter.push(frames);
  }
  const { full, overview } = meter.waveforms();
  for (const encoded of [full, overview]) {
    const bytes = Buffer.from(encoded, "base64");
    const count = bytes.length / 4;
    frequencies.forEach((_, band) => {
      const pos = Math.floor((count * (band * 2 + 1)) / 6) * 4;
      assert.ok(bytes[pos] > 200);
      const color = Array.from(bytes.subarray(pos + 1, pos + 4));
      assert.equal(color.indexOf(Math.max(...color)), band);
      assert.equal(Math.max(...color), 255);
    });
  }
});

test("RGB waveform keeps silence at zero height", () => {
  const meter = spectrumMeter(48000, 1);
  meter.push(new Float32Array(4800));
  assert.ok(
    Buffer.from(meter.waveforms().full, "base64").every((byte) => byte === 0),
  );
});
