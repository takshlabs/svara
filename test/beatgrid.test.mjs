import test from "node:test";
import assert from "node:assert/strict";
import {
  barBeatAt,
  barBeatLabel,
  barsLabel,
  beatDistance,
  beatGrid,
  beatsAt,
  beatsBetween,
  buildGrid,
  countdownLabel,
  editableGrid,
  gridSource,
  quantize,
  setDownbeat,
  setTempo,
  shiftGrid,
  timeAtBeats,
} from "../src/beatgrid.mjs";

const grid = (...segments) => buildGrid({ segments, source: "Rekordbox" });
const label = (g, t) => barBeatLabel(barBeatAt(g, t));
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test("bar.beat on a steady 4/4 grid", () => {
  const g = grid({ time: 0.5, bpm: 120, meter: "4/4", beat: 1 });
  assert.equal(label(g, 0.5), "1.1");
  assert.equal(label(g, 0.99), "1.1");
  assert.equal(label(g, 1.0), "1.2");
  assert.equal(label(g, 2.5), "2.1");
  // 237 beats after bar 1 beat 1: bar 60, beat 2.
  assert.equal(label(g, 0.5 + 237 * 0.5), "60.2");
  const p = barBeatAt(g, 0.75);
  close(p.fraction, 0.5);
  assert.equal(p.downbeat, true);
  assert.equal(p.bpm, 120);
});

test("lead-in bars are negative and there is no bar 0", () => {
  const g = grid({ time: 2, bpm: 120, meter: "4/4", beat: 1 });
  assert.equal(label(g, 1.5), "-1.4");
  assert.equal(label(g, 1.0), "-1.3");
  assert.equal(label(g, 0.0), "-1.1");
  assert.equal(label(g, 1.99), "-1.4");
  assert.equal(label(g, 2.0), "1.1");
});

test("the marker's beat number places bar 1", () => {
  const g = grid({ time: 1, bpm: 120, meter: "4/4", beat: 3 });
  assert.equal(label(g, 1), "1.3");
  assert.equal(label(g, 1.5), "1.4");
  assert.equal(label(g, 2), "2.1");
  assert.equal(label(g, 0.5), "1.2");
  assert.equal(label(g, 0), "1.1");
  assert.equal(label(g, -0.5), "-1.4");
});

test("3/4 bars", () => {
  const g = grid({ time: 0, bpm: 90, meter: "3/4", beat: 1 });
  const beat = 60 / 90;
  assert.equal(label(g, 2 * beat), "1.3");
  assert.equal(label(g, 3 * beat), "2.1");
  assert.equal(label(g, 7 * beat), "3.2");
  assert.equal(barBeatAt(g, 0).meter, 3);
});

test("dynamic grids count bars across tempo changes", () => {
  // 16 beats at 120 BPM = 8 s, then 125 BPM.
  const g = grid(
    { time: 0, bpm: 120, meter: "4/4", beat: 1 },
    { time: 8, bpm: 125, meter: "4/4", beat: 1 },
  );
  assert.equal(label(g, 7.9), "4.4");
  assert.equal(label(g, 8), "5.1");
  assert.equal(label(g, 8 + 0.48), "5.2");
  assert.equal(barBeatAt(g, 9).bpm, 125);
  close(beatsAt(g, 8 + 0.48 * 3), 19);
  close(timeAtBeats(g, 19), 8 + 0.48 * 3);
  close(timeAtBeats(g, 15), 7.5);
  close(beatDistance(g, 7.5, 8.48), 2);
});

test("a marker that restarts the bar keeps its own beat number", () => {
  // Predicted beat 3 at 5 s, but Rekordbox marks beat 1: a new bar starts there.
  const g = grid(
    { time: 0, bpm: 120, meter: "4/4", beat: 1 },
    { time: 5, bpm: 120, meter: "4/4", beat: 1 },
  );
  assert.equal(label(g, 4.5), "3.2");
  assert.equal(label(g, 5), "4.1");
  // One beat early: still a new bar, so no label repeats.
  const early = grid(
    { time: 0, bpm: 120, meter: "4/4", beat: 1 },
    { time: 4.5, bpm: 120, meter: "4/4", beat: 1 },
  );
  assert.equal(label(early, 4), "3.1");
  assert.equal(label(early, 4.5), "4.1");
  // A later beat number than expected stays in the running bar.
  const late = grid(
    { time: 0, bpm: 120, meter: "4/4", beat: 1 },
    { time: 4, bpm: 120, meter: "4/4", beat: 4 },
  );
  assert.equal(label(late, 3.5), "2.4");
  assert.equal(label(late, 4), "3.4");
  assert.equal(label(late, 4.5), "4.1");
});

test("meter changes between segments", () => {
  const g = grid(
    { time: 0, bpm: 120, meter: "4/4", beat: 1 },
    { time: 4, bpm: 120, meter: "3/4", beat: 1 },
  );
  assert.equal(label(g, 4), "3.1");
  assert.equal(label(g, 5), "3.3");
  assert.equal(label(g, 5.5), "4.1");
});

test("beats in a window carry downbeats and bar numbers once", () => {
  const g = grid(
    { time: 0, bpm: 120, meter: "4/4", beat: 1 },
    { time: 8, bpm: 125, meter: "4/4", beat: 1 },
  );
  const beats = beatsBetween(g, 7, 9);
  assert.deepEqual(
    beats.map((b) => [+b.time.toFixed(3), b.bar, b.beat, b.downbeat]),
    [
      [7, 4, 3, false],
      [7.5, 4, 4, false],
      [8, 5, 1, true],
      [8.48, 5, 2, false],
      [8.96, 5, 3, false],
    ],
  );
  const lead = beatsBetween(grid({ time: 1, bpm: 120, meter: "4/4", beat: 1 }), 0, 1);
  assert.deepEqual(lead.map((b) => [b.time, b.bar, b.beat]), [[0, -1, 3], [0.5, -1, 4], [1, 1, 1]]);
});

test("quantize snaps to beats and bars and never past the next marker", () => {
  const g = grid({ time: 0.25, bpm: 120, meter: "4/4", beat: 1 });
  close(quantize(g, 1.1), 1.25);
  close(quantize(g, 0.95), 0.75);
  close(quantize(g, 1.01, "beat", "before"), 0.75);
  close(quantize(g, 0.76, "beat", "after"), 1.25);
  close(quantize(g, 0.75, "beat", "after"), 0.75);
  close(quantize(g, 1.4, "bar"), 2.25);
  close(quantize(g, 1.2, "bar"), 0.25);
  close(quantize(g, 1.1, 0.5), 1.0);
  const two = grid(
    { time: 0, bpm: 120, meter: "4/4", beat: 1 },
    { time: 1.2, bpm: 100, meter: "4/4", beat: 1 },
  );
  close(quantize(two, 1.15), 1.2);
  assert.equal(quantize(null, 3.3), 3.3);
});

test("countdown and distance labels", () => {
  assert.equal(countdownLabel(13), "3.1");
  assert.equal(countdownLabel(12), "3.0");
  assert.equal(countdownLabel(0.4), "0.1");
  assert.equal(countdownLabel(5, 3), "1.2");
  assert.equal(countdownLabel(-2), "0.0");
  assert.equal(barsLabel(64), "+16.0 bars");
  assert.equal(barsLabel(-6), "−1.5 bars");
  assert.equal(barsLabel(4), "+1.0 bar");
});

test("grid source: edited grid, then Rekordbox, then a steady estimate", () => {
  const tempos = [{ time: 0.1, bpm: 128, meter: "4/4", beat: 1 }];
  const edited = [{ time: 0.2, bpm: 127.5, meter: "4/4", beat: 1 }];
  assert.equal(gridSource({ beatGrid: edited, rekordbox: { tempos } }).source, "Edited");
  assert.equal(gridSource({ rekordbox: { tempos } }).source, "Rekordbox");
  assert.deepEqual(gridSource({ bpm: 124, phase: 0.3 }).segments, [{ time: 0.3, bpm: 124, meter: "4/4", beat: 1 }]);
  assert.equal(gridSource({ bpm: 124, tempoVariable: true }), null);
  assert.equal(gridSource({ bpm: 124, detectedBpm: 130 }), null);
  assert.equal(gridSource({}), null);
  const t = { bpm: 124, phase: 0.3 };
  assert.equal(beatGrid(t), beatGrid(t), "built once per track object");
});

test("grid edits keep bar 1 at the start of the track", () => {
  const g = grid({ time: 0.3, bpm: 120, meter: "4/4", beat: 1 });
  assert.ok(editableGrid(g));
  // Downbeat at 10.1 s: the first beat at or after 0 is 0.1 s and 10.1 s is a beat 1.
  const down = buildGrid({ segments: setDownbeat(g, 10.1) });
  close(down.segments[0].time, 0.1);
  assert.equal(barBeatAt(down, 10.1).beat, 1);
  assert.equal(label(down, 10.1).split(".")[1], "1");
  const shifted = buildGrid({ segments: shiftGrid(g, -10) });
  close(shifted.segments[0].time, 0.29);
  const faster = buildGrid({ segments: setTempo(g, 121, 60) });
  assert.equal(faster.segments[0].bpm, 121);
  // The beat nearest 60 s stays where it was and keeps its beat number.
  const pinned = quantize(g, 60);
  close(quantize(faster, pinned), pinned, 1e-5);
  assert.equal(barBeatAt(faster, pinned + 1e-4).beat, barBeatAt(g, pinned + 1e-4).beat);
  const dynamic = grid(
    { time: 0, bpm: 120, meter: "4/4", beat: 1 },
    { time: 8, bpm: 125, meter: "4/4", beat: 1 },
  );
  assert.equal(editableGrid(dynamic), false);
  assert.deepEqual(setTempo(dynamic, 130), [
    { time: 0, bpm: 120, meter: "4/4", beat: 1 },
    { time: 8, bpm: 125, meter: "4/4", beat: 1 },
  ]);
  assert.equal(shiftGrid(dynamic, 5)[1].time, 8.005);
});
