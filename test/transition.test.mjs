import { test } from "node:test";
import assert from "node:assert/strict";
import { transitionPlan, dropTarget } from "../src/grid.mjs";
import { stretch, rate, mix } from "../server/mix.mjs";
const track = (bpm, phase = 0) => ({
  duration: 250,
  bpm,
  cues: [],
  rekordbox: { tempos: [{ time: phase, beat: 1, meter: "4/4", bpm }] },
});
const near = (a, b, tol = 0.0001) =>
  assert.ok(Math.abs(a - b) < tol, a + " should be near " + b);
test("Cue priority, offset downbeats, speed and play-on time agree", () => {
  const a = track(120, 0.23),
    b = track(125, 0.13);
  b.drop = 42;
  b.cues = [{ time: 0.13 + (64 * 60) / 125, name: "First drop" }];
  const p = transitionPlan(a, b);
  assert.equal(p.drop.label, "Drop cue");
  near(p.speed, 0.96);
  near(p.out, 232.23);
  near(p.incoming, 0.13 + (32 * 60) / 125);
  near(p.dropAt, 16);
  near(p.total, 36);
  near(p.total - p.lead - p.dropAt, 16);
  const custom = transitionPlan(a, b, { startA: 50.1, startB: 5.95, tail: 16 });
  near(custom.out, 50.23);
  near(custom.incoming, 5.89);
  near(custom.total - custom.lead - custom.dropAt, 32);
  const raw = transitionPlan(a, b, { sync: false, startA: 50.1, startB: 5.95 });
  near(raw.incoming, 5.95);
  near(raw.out, 50.1);
  assert.equal(raw.speed, 1);
});
test("Half and double tempo, short files and uncertain grids", () => {
  for (const bpm of [60, 240]) {
    const p = transitionPlan(track(120), { ...track(bpm), drop: 48 });
    near(p.speed, 1);
    near(p.dropAt, 16);
  }
  const short = transitionPlan(
    { ...track(120), duration: 5 },
    { ...track(120), duration: 7, drop: 4 },
  );
  assert.equal(short.total, 7);
  assert.equal(short.duration, 5);
  assert.equal(dropTarget({ cues: [], drop: 0, duration: 10 }), null);
  assert.equal(transitionPlan(track(120), track(148)).canSync, false);
  assert.equal(
    transitionPlan(track(120), {
      bpm: 120,
      tempoVariable: true,
      cues: [],
      duration: 33,
    }).canSync,
    false,
  );
});
test("Beat transients stay sample aligned through 32 beats in both stretch directions", () => {
  const period = 60 / 127;
  for (const bpm of [117, 135]) {
    const speed = 127 / bpm;
    const input = new Float32Array(
      Math.round(rate * ((32 * 60) / bpm + 0.15)) * 2,
    );
    for (let j = 0; j < 32; j++) {
      const ix = Math.round((j * rate * 60) / bpm) * 2;
      input[ix] = 1;
      input[ix + 1] = -0.5;
    }
    const y = stretch(
      input,
      Math.round(32 * period * rate),
      speed,
      60 / bpm / speed,
    );
    let n = 0;
    for (let i = 0; i < y.length; i += 2)
      if (y[i] > 0.01) {
        near(i / 2, Math.round(n * rate * period), 1.01);
        near(y[i + 1], -0.5);
        n++;
      }
    assert.equal(n, 32);
  }
});
test("A stretched 440 Hz sine holds pitch and keeps stereo phase", () => {
  const speed = 1.06,
    seconds = 4;
  const x = new Float32Array(2 * rate * (seconds + 1));
  for (let i = 0; i < x.length; i += 2) {
    x[i] = Math.sin((Math.PI * i * 440) / rate);
    x[i + 1] = x[i] * 0.5;
  }
  const y = stretch(x, seconds * rate, speed, 0.5);
  let rising = 0;
  for (let i = 2; i < y.length; i += 2) {
    if (y[i] > 0 && y[i - 2] <= 0) rising++;
    if (i % 500 === 0) near(y[i + 1], y[i] / 2);
  }
  near(rising / seconds, 440, 3);
  assert.ok(y.slice(-600).some((v) => Math.abs(v) > 0.5));
});
test("The mixed buffer plays through the incoming drop with headroom", () => {
  const p = transitionPlan(track(120), { ...track(120), drop: 32 });
  const a = new Float32Array((p.lead + p.duration) * rate * 2).fill(1);
  const b = new Float32Array((p.total - p.lead) * rate * 2).fill(1);
  const { output } = mix(a, b, p);
  assert.equal(output.length, 2 * p.total * rate);
  assert.ok(output[(p.lead + p.dropAt + 5) * rate * 2] > 0.6);
  assert.ok(output.every((v) => Math.abs(v) < 0.981));
  assert.throws(() => mix(a, b.slice(0, rate), p), /Audio ends/);
});
test("A late drop keeps the selected entrance and plays beyond the drop", () => {
  const a = track(120);
  const b = { ...track(125), drop: 208 };
  const plan = transitionPlan(a, b, { startB: 24, tail: 8 });
  const { lead, duration, dropAt, total, skip, speed } = plan;
  assert.ok(skip.at > duration && dropAt > skip.at);
  near(dropAt + skip.omitted, (b.drop - plan.incoming) / speed);
  near(total - lead - dropAt, 16);
  const pcm = (seconds, sample) =>
    new Float32Array(2 * Math.ceil(seconds * rate)).fill(sample);
  const sampleA = pcm(lead + duration + 0.1, 0.25);
  const sampleB = pcm(skip.at * speed + 0.1, 0.4);
  const late = pcm((total - lead - skip.at) * speed + 0.1, 0.8);
  const { output } = mix(sampleA, sampleB, plan, late);
  assert.ok(output[2 * Math.round((lead + skip.at - 0.5) * rate)] < 0.5);
  assert.ok(output[2 * Math.round((lead + dropAt + 3) * rate)] > 0.7);
});
test("Bass swap retains the outgoing low end through an incoming breakdown", () => {
  const plan = transitionPlan(track(120), track(120));
  const signal = new Float32Array(
    2 * Math.round((plan.lead + plan.duration) * rate),
  ).fill(0.5);
  const quiet = new Float32Array(
    2 * Math.round((plan.total - plan.lead) * rate),
  );
  const { output } = mix(signal, quiet, plan);
  const afterMiddle = 2 * Math.round((plan.lead + plan.duration * 0.61) * rate);
  assert.ok(output[afterMiddle] > 0.45);
});
