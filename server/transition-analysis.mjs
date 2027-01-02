import { beatGrid, beatsBetween } from "../src/beatgrid.mjs";

// Detail columns contain full-band, low, mid and high peaks at 150 Hz.
// Fold positive band attacks into a beat histogram. A quiet passage has no
// vote. A strong pulse at another phase is evidence against a fixed grid.
function checkPulse(bytes, rate, bpm, initial) {
  const period = (rate * 60) / bpm;
  const bins = Math.round(period);
  const windows = [];
  const total = new Float64Array(bins);
  const length = bytes.length / 4;
  const span = 16 * period;
  for (let start = 0; start + span * 0.75 <= length; start += span) {
    const scores = new Float64Array(bins);
    let mass = 0;
    const attacks = new Uint16Array(bins);
    for (let i = Math.max(2, Math.ceil(start)); i < Math.min(length, start + span); i++) {
      let power = 0;
      for (let k = 4 * i + 1; k <= 4 * i + 3; k++) {
        const rise = Math.max(0, bytes[k] - Math.max(bytes[k - 4], bytes[k - 8]));
        power += rise * rise;
      }
      if (!power) continue;
      const bin = Math.round((((i + 0.5) % period) * bins) / period) % bins;
      if (power > 900) attacks[bin] |= 1 << Math.floor((i - start) / period);
      scores[bin] += power;
      mass += power;
    }
    if (mass < 12000) continue;
    // Normalize each window. A loud chorus must not drown out a quieter drift.
    const smooth = scores.map(
      (value, i) =>
        ((value + 0.7 * (scores[(i + 1) % bins] + scores[(i + bins - 1) % bins])) * bins) / (2.4 * mass),
    );
    const strength = Math.max(...smooth);
    if (strength < 2.7) continue;
    for (let i = 0; i < bins; i++) total[i] += smooth[i];
    windows.push({ time: start / rate, smooth, strength, attacks });
  }
  const peak = Math.max(...total);
  const center = total.indexOf(peak);
  const distance = (i) => Math.min(Math.abs(i - center), bins - Math.abs(i - center));
  const tolerance = Math.max(1, Math.round(Math.min(rate * 0.017, bins * 0.05)));
  const minimum = Math.max(3, Math.ceil((length / span) * 0.32));
  // Reject ambiguous subdivisions and phase flips, even with a plausible BPM.
  const runner = Math.max(...total.filter((_, i) => distance(i) > tolerance * 2));
  if (windows.length < minimum || peak < 1.22 * runner) return null;
  const support = [],
    conflicts = [];
  let sum = 0;
  for (const { time, smooth, strength, attacks } of windows) {
    let best = center;
    for (let i = 0; i < bins; i++) if (distance(i) <= tolerance && smooth[i] > smooth[best]) best = i;
    if (smooth[best] < Math.max(2.3, strength * 0.68)) {
      if (strength >= 3.5 && smooth[best] < strength * 0.42) conflicts.push(time);
      continue;
    }
    // Demand at least four distinct beats near this phase. One loud hit
    // plus unrelated noise can otherwise look like a stable pulse.
    let mask = 0,
      hits = 0;
    for (let i = 0; i < bins; i++) if (distance(i) <= tolerance) mask |= attacks[i];
    for (; mask; mask &= mask - 1) hits++;
    if (hits < 4) continue;
    const offset = best - center;
    sum += offset - Math.round(offset / bins) * bins;
    support.push(time);
  }
  if (
    support.length < minimum ||
    support.length < windows.length * 0.72 ||
    support.at(-1) - support[0] < (length / rate) * 0.4
  )
    return null;
  const beat = 60 / bpm;
  const phase = ((center + sum / support.length) * beat) / bins;
  const anchor = phase + Math.round((initial - phase) / beat) * beat;
  const checked = Array(Math.ceil(length / span)).fill(false);
  const index = (time) => Math.round((time * rate) / span);
  const excluded = new Set(conflicts.map(index));
  for (const t of support) checked[index(t)] = true;
  // Bridge at most one quiet window between matching pulses. A conflicting
  // phase blocks the bridge. Do not extrapolate into a beatless intro.
  const usable = checked.map((ok, i) => ok || !!(checked[i - 1] && checked[i + 1] && !excluded.has(i)));
  return { phase: Math.abs(anchor) <= 1 / rate + 1e-8 ? 0 : anchor, windows: usable, span: span / rate };
}

// Compare sustained changes across two and four bars. Favor the first
// substantial bass entrance and a late release with a full phrase before it.
function boundaries(track, bytes, rate, grid, pulse) {
  const length = bytes.length / 4;
  const power = new Float64Array(length + 1);
  for (let i = 0; i < length; i++)
    power[i + 1] = power[i] + (bytes[i * 4] / 255) ** 2.5 + 1.6 * (bytes[i * 4 + 1] / 255) ** 2.5;
  const frame = (time) => Math.min(length, Math.max(0, Math.round(time * rate)));
  function mean(a, b) {
    const start = frame(a),
      end = frame(b);
    return (power[end] - power[start]) / Math.max(1, end - start);
  }
  const duration = track.duration;
  const average = mean(0, duration);
  if (!(average > 0.001)) return {};
  // A beat phase alone cannot tell which beat starts the bar. Look for
  // repeated section boundaries on the same beat of a four-beat cycle.
  // Keep imported and edited bar numbers intact.
  if (pulse) {
    const beat = 60 / track.bpm;
    const votes = [0, 0, 0, 0];
    const changes = [];
    for (let k = 0; k * beat < duration; k++) {
      const t = pulse.phase + k * beat;
      changes.push(Math.abs(mean(t - 8 * beat, t) - mean(t, t + 8 * beat)));
    }
    for (let k = 8; k < changes.length - 8; k++) {
      const strength = changes[k];
      if (strength < 0.45 * average) continue;
      if (strength > changes[k - 1] && strength >= changes[k + 1]) votes[k % 4] += strength ** 2;
    }
    const best = Math.max(...votes);
    if (best > 1.5 * (votes.reduce((a, b) => a + b) - best) && best > average ** 2) {
      pulse.phase += votes.indexOf(best) * beat;
      grid = beatGrid({ ...track, phase: pulse.phase, tempoVariable: false });
    }
  }
  const marks = grid
    ? beatsBetween(grid, 0, duration, 50000).filter((b) => b.downbeat)
    : Array.from({ length: Math.ceil(duration * 4) }, (_, i) => ({ time: i / 4 }));
  const rises = [],
    falls = [];
  let intro, last;
  const bar = 240 / (track.bpm || 120);
  for (let i = 0; i < marks.length; i++) {
    const { time } = marks[i];
    const width = grid ? (marks[i + 1]?.time ?? time + bar) - time : bar;
    const next = mean(time, time + 2 * width);
    if (next > 0.12 * average) intro ??= time;
    if (mean(time, time + width) > average * 0.3) last = time;
    if (time < 4 * width || duration - time < 2 * width) continue;
    const prior = mean(time - 2 * width, time);
    const change =
      0.55 * (next - prior) + 0.45 * (mean(time, time + 4 * width) - mean(time - 4 * width, time));
    const phrase = grid && marks[i].barIndex % 8 === 0 ? 1.18 : 1;
    if (
      change > average * 0.4 &&
      next > average * 0.92 &&
      mean(time + width, time + 3 * width) > average * 0.8
    )
      rises.push({ time, score: change * phrase * Math.sqrt(next) });
    if (time > duration * 0.62 && -change > average * 0.3 && prior > average * 0.6)
      falls.push({ time, score: -change * phrase * Math.sqrt(prior) * (time / duration) ** 2 });
  }
  const best = (list) => list.reduce((a, b) => (!a || b.score > a.score ? b : a), null);
  const rise = best(rises);
  // Prefer the opening drop when a later reprise has a slightly larger contrast.
  const opening = rise && rises.find((r) => r.score >= (rise.score * 2) / 3);
  const first = opening && best(rises.filter((r) => r.time <= opening.time + bar));
  const alternatives = rises
    .filter((r) => r.score >= (rise.score * 2) / 3 && Math.abs(r.time - first.time) > 2 * bar)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((r) => r.time);
  return { intro, drop: first?.time, alternatives, release: best(falls)?.time ?? last };
}

export function analyzeTransitionDeck(track, detail) {
  const source = beatGrid(track);
  const authored = source && source.source !== "Estimate";
  const bytes = detail?.data && Buffer.from(detail.data, "base64");
  const rate = detail?.rate;
  const usable = bytes?.length >= 4 && rate > 0 && Math.abs(bytes.length / (4 * rate) - track.duration) < 0.5;
  const pulse =
    !authored &&
    usable &&
    track.bpm >= 30 &&
    track.bpm <= 320 &&
    (!track.detectedBpm || Math.abs(track.detectedBpm / track.bpm - 1) <= 0.015)
      ? checkPulse(bytes, rate, track.bpm, track.phase || 0)
      : null;
  const grid = authored
    ? source
    : pulse
      ? beatGrid({ ...track, tempoVariable: false, phase: pulse.phase })
      : null;
  return { pulse, ...(usable ? boundaries(track, bytes, rate, grid, pulse) : {}) };
}
