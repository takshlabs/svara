import { beatGrid, beatsAt, beatsBetween, quantize, timeAtBeats } from "./beatgrid.mjs";
import { supported } from "./grid.mjs";

export function previewClock(time) {
  const ticks = Math.round(Math.max(0, time) * 100);
  return Math.floor(ticks / 6000) + ":" + ((ticks % 6000) / 100).toFixed(2).padStart(5, "0");
}

export function deckTime(plan, deck, position) {
  const t = position - plan.lead;
  if (deck === 0) return plan.out + t;
  const skipped = plan.skip && t >= plan.skip.at ? plan.skip.omitted : 0;
  return plan.incoming + (t + skipped) * plan.speed;
}

// One shared transport. Use A's beats through the fade, then B's beats.
// Never interpolate a beat through a cut or a section with conflicting attacks.
export function previewBeats(a, b, plan) {
  const marks = [];
  const handoff = plan.lead + plan.duration;
  const splice = plan.skip ? plan.lead + plan.skip.at : plan.total;
  function add(track, deck, start, end) {
    const grid = beatGrid(track);
    if (!grid || end <= start) return;
    const speed = deck === 0 ? 1 : plan.speed;
    const from = deckTime(plan, deck, start);
    for (const beat of beatsBetween(grid, from, from + (end - start) * speed)) {
      const pos = start + (beat.time - from) / speed;
      if (pos > end + 1e-6 || pos < -1e-6 || !supported(track, beat.time)) continue;
      if (!marks.length || pos - marks.at(-1) > 0.01) marks.push(Math.max(0, pos));
    }
  }
  add(a, 0, 0, handoff);
  add(b, 1, handoff, splice);
  add(b, 1, splice, plan.total);
  return marks;
}

export function latch(marks, value, beat) {
  let distance = beat * 0.55,
    result = value;
  for (const point of marks) {
    if (Math.abs(point - value) <= distance) {
      distance = Math.abs(point - value);
      result = point;
    }
  }
  return result;
}

export function moveCue(track, start, beats) {
  const grid = beatGrid(track);
  if (!grid) return null;
  // A manual jump moves by the requested beat distance, including when
  // the destination is in a break. In a break, leave the offset intact
  // and let the plan disable automatic sync.
  const raw = timeAtBeats(grid, beatsAt(grid, start) + beats);
  const value = supported(track, raw) ? quantize(grid, raw) : raw;
  return value >= 0 && value <= track.duration - 0.25 ? value : null;
}

export function loopRegion(marks, value, size, beat) {
  const index = marks.findLastIndex((t) => t <= value + 0.001);
  if (index < 0 || value - marks[index] > beat * 1.12 || index + size >= marks.length) return null;
  for (let i = index; i < index + size; i++) {
    const delta = (marks[i + 1] - marks[i]) / beat;
    if (delta < 0.44 || delta > 2.24) return null;
  }
  return { start: marks[index], end: marks[index + size], size };
}
