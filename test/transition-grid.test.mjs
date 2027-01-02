import assert from "node:assert/strict";
import test from "node:test";
import { analyzeTransitionDeck } from "../server/transition-analysis.mjs";
import { previewTrack, supported, transitionPlan } from "../src/grid.mjs";
import { deckTime, latch, loopRegion, moveCue, previewBeats } from "../src/preview-controls.mjs";
import { validateTransition } from "../server/transition.mjs";

const track = { bpm: 120, detectedBpm: 120, duration: 128, phase: 0, cues: [], tempoVariable: true };
const near = (a, b, eps = 0.001) => assert.ok(Math.abs(a - b) < eps, a + " vs " + b);
function measured({ offset = () => 0, double = false, skip = () => false, section = false } = {}) {
  const rate = 150;
  const bytes = Buffer.alloc(4 * track.duration * rate);
  for (let i = 0; i < track.duration * 2; i++) {
    if (skip(i)) continue;
    const k = Math.floor(rate * (i / 2 + offset(i)));
    const loud = !section || (i >= 65 && i < 129) || (i >= 161 && i < 225);
    for (const start of double ? [k, k + 37] : [k]) {
      for (let j = start; j < start + 8; j++) {
        bytes[j * 4] = bytes[j * 4 + 1] = loud ? 225 : 85;
        bytes[j * 4 + 3] = 95;
      }
    }
  }
  return analyzeTransitionDeck(track, { rate, data: bytes.toString("base64") });
}

test("A grid needs repeated evidence, one phase and a steady tempo", () => {
  assert.equal(measured({ skip: () => true }).pulse, null);
  assert.equal(measured({ skip: (i) => i > 30 }).pulse, null);
  assert.equal(measured({ double: true }).pulse, null);
  assert.equal(measured({ offset: (i) => (i >= 128 ? 0.25 : 0) }).pulse, null);
  assert.equal(measured({ offset: (i) => 0.00002 * i * i }).pulse, null);
  const result = measured({ offset: () => 0.072 });
  near(result.pulse.phase, 0.072, 0.007);
  assert.ok(supported(previewTrack(track, result), 8, 120));
  assert.equal(track.tempoVariable, true);
});

test("A local phase error blocks sync without moving either cue", () => {
  const a = previewTrack(track, measured());
  const b = previewTrack(track, measured({ offset: (i) => (i >= 96 && i < 112 ? 0.25 : 0) }));
  assert.ok(supported(b, 16, 32));
  assert.equal(supported(b, 48), false);
  const p = transitionPlan(a, b, { startA: 12.5, startB: 44.5, exactCues: true });
  assert.equal(p.canSync, false);
  assert.match(p.reason, /Weak beat/);
  near(p.out, 12.5);
  near(p.incoming, 44.5);
  near(p.speed, 1);
});

test("Repeated section changes set the bar offset. Manual cues and edited grids win.", () => {
  const result = measured({ section: true });
  near(result.pulse.phase, 0.5, 0.01);
  near(result.drop, 32.5, 0.01);
  near(result.release, 112.5, 0.01);
  const own = {
    ...track,
    beatGrid: [{ time: 0.125, bpm: 120, meter: "4/4", beat: 1 }],
    rekordbox: { tempos: [{ time: 1, bpm: 90, meter: "4/4", beat: 1 }] },
    cues: [
      { name: "Mix out", time: 80.125 },
      { name: "Drop", time: 32.125 },
    ],
  };
  const t = previewTrack(own, analyzeTransitionDeck(own, null));
  const p = transitionPlan(t, t);
  near(p.out, 80.125);
  near(p.incoming, 16.125);
  assert.equal(p.ga.source, "Edited");
  assert.ok(p.canSync);
  near(moveCue(t, p.out, 1), 80.625);
  const options = {
    startA: 80.625,
    startB: 16.125,
    exactCues: true,
    bars: 8,
    tail: 8,
    sync: true,
    bass: true,
  };
  near(validateTransition(t, t, options).out, 80.625);
  assert.throws(() => validateTransition(t, t, { ...options, exactCues: "yes" }));
  const free = transitionPlan(t, t, { ...options, startA: 80.659 });
  near(free.out, 80.659);
  assert.equal(free.canSync, false);
});

test("Scrub and loop use audible beats and preserve the cut in a late preview", () => {
  const t = { ...track, duration: 300, tempoVariable: false, drop: 216 };
  const plan = transitionPlan(t, t, { startB: 8 });
  const marks = previewBeats(t, t, plan);
  near(latch(marks, 2.19, plan.beat), 2);
  near(deckTime(plan, 1, plan.lead + plan.dropAt), 216);
  assert.deepEqual(loopRegion(marks, 2.2, 4, plan.beat), { start: 2, end: 4, size: 4 });
  assert.equal(loopRegion(marks, plan.total - 0.1, 8, plan.beat), null);
  assert.equal(moveCue(t, 1, -4), null);
  const silent = previewTrack(track, { pulse: null });
  assert.deepEqual(previewBeats(silent, silent, transitionPlan(silent, silent)), []);
  assert.equal(moveCue(silent, 1, 4), null);
});
