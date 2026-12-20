import { analyzer } from "../server/dsp.mjs";
import test from "node:test";
import assert from "node:assert/strict";
for (const bpm of [0, 84, 100, 120, 123.5, 128, 140, 172]) {
  test("Minor triad and regular kick at " + bpm, () => {
    const a = analyzer();
    for (let k = 0; k < 30; k++)
      a.push(
        Float32Array.from({ length: 12000 }, (_, j) => {
          const t = k + j / 12000;
          return bpm
            ? 0.2 * Math.sin(2 * Math.PI * t * 220) +
                0.2 * Math.sin(2 * Math.PI * t * 261.63) +
                0.2 * Math.sin(2 * Math.PI * t * 329.63) +
                0.45 *
                  Math.exp(-(t % (60 / bpm)) * 28) *
                  Math.sin(2 * Math.PI * t * 70)
            : 0;
        }),
      );
    const result = a.finish();
    assert.ok(
      Math.abs(result.bpm - bpm) < 0.5,
      "Found " + result.bpm + " at pulse strength " + result.pulse,
    );
    assert.equal(result.key, bpm ? "8A" : "");
    assert.equal(result.duration, 30);
  });
}
