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

// A kick whose tempo follows bpmAt(t). The phase accumulates so tempo changes are smooth.
function kickTrack(seconds, bpmAt) {
  const a = analyzer();
  let beat = 0;
  for (let k = 0; k < seconds; k++)
    a.push(
      Float32Array.from({ length: 12000 }, (_, j) => {
        const t = k + j / 12000;
        beat += bpmAt(t) / 60 / 12000;
        const since = ((beat % 1) * 60) / bpmAt(t);
        return (
          0.2 * Math.sin(2 * Math.PI * t * 220) +
          0.2 * Math.sin(2 * Math.PI * t * 261.63) +
          0.45 * Math.exp(-since * 28) * Math.sin(2 * Math.PI * t * 70)
        );
      }),
    );
  return a.finish();
}
test("A slow tempo drift is reported as variable, a long steady track is not", () => {
  const steady = kickTrack(240, () => 128);
  assert.equal(steady.bpm, 128);
  assert.equal(steady.tempoVariable, false);
  // 125 to 128 BPM over six minutes passes the per-section vote, but a fixed grid slides over a beat.
  const drifting = kickTrack(360, (t) => 125 + (3 * t) / 360);
  assert.equal(drifting.tempoVariable, true);
});
