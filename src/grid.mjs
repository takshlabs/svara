import { beatGrid, segmentAt } from "./beatgrid.mjs";

// A checked preview is temporary. Never replace a DJ's grid or write an
// inferred phase back to the collection.
export function previewTrack(track, analysis) {
  const grid = beatGrid(track);
  const authored = grid && grid.source !== "Estimate";
  return {
    ...track,
    analysis,
    ...(!authored && {
      tempoVariable: !analysis.pulse,
      phase: analysis.pulse?.phase ?? track.phase,
    }),
  };
}

export function supported(track, start, end = start) {
  const pulse = track.analysis?.pulse;
  if (!pulse) return !!beatGrid(track);
  const { span, windows } = pulse;
  const first = Math.floor((start + 0.001) / span);
  const last = Math.max(first, Math.floor((end - 0.001) / span));
  for (let i = first; i <= last; i++) {
    if (!windows[i]) return false;
  }
  return true;
}

export function gridAt(track, seconds) {
  const grid = beatGrid(track);
  if (!grid) return null;
  const s = segmentAt(grid, seconds);
  return {
    time: s.time,
    bpm: s.bpm,
    meter: s.meterText,
    beat: s.beatInBar + 1,
    next: grid.segments[grid.segments.indexOf(s) + 1]?.time,
    source: track.analysis?.pulse ? "Checked" : grid.source,
  };
}
export function positionOnGrid(
  track,
  seconds,
  byBar = false,
  direction = "nearest",
) {
  const grid = gridAt(track, seconds);
  if (!grid) return seconds;
  const beatsPerBar = parseInt(grid.meter) || 4;
  const step = 60 / grid.bpm;
  const anchor = grid.time + (byBar ? (1 - grid.beat) * step : 0);
  const interval = step * (byBar ? beatsPerBar : 1);
  const offset = (seconds - anchor) / interval;
  const n =
    direction === "before"
      ? Math.floor(offset + 1e-8)
      : direction === "after"
        ? Math.ceil(offset - 1e-8)
        : Math.round(offset);
  const result = anchor + n * interval;
  if (
    result < 0 ||
    result >= track.duration ||
    (grid.next !== undefined && result > grid.next)
  )
    return seconds;
  if (
    grid.source !== "Estimate" &&
    grid.source !== "Checked" &&
    result < grid.time &&
    grid.time !== beatGrid(track).segments[0].time
  )
    return seconds;
  return result;
}
function manualCue(track, pattern) {
  return track.cues.find(
    (c) =>
      !c.suggested &&
      pattern.test(c.name) &&
      c.time >= 0 &&
      c.time < track.duration,
  )?.time;
}
export function nearestNamedCue(track, names) {
  const cues = [...track.cues, ...(track.suggested || [])];
  return names
    .map((name) => cues.find((c) => c.name.toLowerCase() === name))
    .find(Boolean)?.time;
}
export function tempoChange(from, to) {
  if (!from || !to) return { factor: 1, shift: null };
  return [1, 0.5, 2].reduce(
    (best, factor) => {
      const shift = from / (to * factor) - 1;
      return best.shift === null || Math.abs(shift) < Math.abs(best.shift)
        ? { factor, shift }
        : best;
    },
    { factor: 1, shift: null },
  );
}
// Prefer a DJ's own drop marker. A measured peak is only an estimate.
export function dropTarget(track, fade = 0) {
  const valid = (n) => Number.isFinite(n) && n > 0 && n < track.duration;
  const cue = track.cues.find(
    (c) => !c.suggested && /\bdrop\b/i.test(c.name) && valid(c.time),
  );
  if (cue) return { time: cue.time, label: "Drop cue" };
  const peak = track.cues.find(
    (c) => !c.suggested && /^peak$/i.test(c.name) && valid(c.time),
  );
  if (peak) return { time: peak.time, label: "Peak cue" };
  if (valid(track.analysis?.drop)) {
    const { drop, alternatives } = track.analysis;
    // A later reprise is preferable to a lead-in without a reliable pulse.
    const time =
      [drop, ...(alternatives || [])].find(
        (t) => t >= fade && supported(track, t - fade, t + 0.01),
      ) ?? drop;
    return { time, label: "Bass rise", inferred: true };
  }
  if (valid(track.drop))
    return { time: track.drop, label: "Estimated peak", inferred: true };
  return null;
}

export function transitionPlan(
  a,
  b,
  {
    bars = 8,
    fadeSeconds,
    tailSeconds,
    sync = true,
    startA,
    startB,
    exactCues = false,
    tail = 8,
    target,
    nudge = 0,
    bass = true,
  } = {},
) {
  const bar = (g) => ((parseInt(g?.meter) || 4) * 60) / (g?.bpm || 120);
  const manualA = manualCue(a, /^(mix[ -]?out|outro)\b/i);
  const release = a.analysis?.release;
  const hintA =
    startA ??
    manualA ??
    release ??
    nearestNamedCue(a, ["mix out", "outro"]) ??
    a.duration;
  const aBar = bar(gridAt(a, hintA) || { bpm: a.bpm });
  const fade = Math.min(80, fadeSeconds ?? bars * aBar);
  const limit = Math.max(0, a.duration - fade);
  const autoA = Math.max(
    0,
    Math.min(manualA === undefined && release ? release - fade : hintA, limit),
  );
  const snap = (track, time) => {
    const point = positionOnGrid(track, time, true);
    return point === time ? positionOnGrid(track, time, true, "after") : point;
  };
  const out =
    startA === undefined
      ? (manualA ?? positionOnGrid(a, autoA, true, "before"))
      : sync && !exactCues
        ? snap(a, startA)
        : startA;
  const ga = gridAt(a, out);
  const beat = 60 / (ga?.bpm || a.bpm || 120);
  const barA = beat * (parseInt(ga?.meter) || 4);
  const desired = Math.min(80, fadeSeconds ?? bars * barA);
  const overlap = Math.min(desired, a.duration - out);
  const shiftB = tempoChange(ga?.bpm, b.bpm).shift;
  const targetFade =
    sync && Math.abs(shiftB) <= 0.12 ? overlap * (1 + shiftB) : overlap;
  const suggested = dropTarget(b, targetFade);
  const drop =
    target === undefined
      ? suggested
      : target === null
        ? null
        : { time: target, label: "Cue" };
  const intro =
    manualCue(b, /^(mix[ -]?in|intro)\b/i) ??
    b.analysis?.intro ??
    nearestNamedCue(b, ["intro", "mix in"]) ??
    gridAt(b, 0)?.time ??
    0;
  const hintB = startB ?? drop?.time ?? intro;
  const localB = gridAt(b, hintB);
  const initial = tempoChange(ga?.bpm, localB?.bpm);
  const rate =
    sync && initial.shift !== null && Math.abs(initial.shift) <= 0.12
      ? 1 + initial.shift
      : 1;
  const autoB = drop
    ? Math.max(0, drop.time - overlap * rate)
    : Math.max(0, intro);
  const mixIn =
    target === undefined && (!drop || drop.inferred)
      ? manualCue(b, /^mix[ -]?in\b/i)
      : undefined;
  const downbeat =
    startB === undefined
      ? (mixIn ?? snap(b, autoB))
      : sync && !exactCues
        ? snap(b, startB)
        : startB;
  const incoming = Math.max(0, Math.min(b.duration, downbeat + nudge / 1000));
  const gb = gridAt(b, downbeat);
  const { factor, shift } = tempoChange(ga?.bpm, gb?.bpm);
  const crosses = (grid, end) =>
    grid?.next !== undefined && end > grid.next + 0.001;
  const aligned = (g, t) => {
    if (!g) return false;
    const delta = ((t - g.time) * g.bpm) / 60;
    return Math.abs(delta - Math.round(delta)) < 0.001;
  };
  const reason =
    !ga || !gb || ![ga.bpm, gb.bpm].every((n) => n >= 30 && n <= 320)
      ? "No stable beat grid"
      : !aligned(ga, out) || !aligned(gb, downbeat)
        ? "Cue outside the grid"
        : shift === null || Math.abs(shift) > 0.12
          ? "Tempo difference exceeds 12%"
          : crosses(ga, out + overlap) ||
              crosses(gb, incoming + overlap * (1 + shift))
            ? "Grid changes during the fade"
            : !supported(a, out, out + overlap) ||
                !supported(b, downbeat, downbeat + overlap * (1 + shift))
              ? "Weak beat grid in the fade"
              : "";
  // When sync is unavailable, keep manual cue times exact.
  if (reason && sync) {
    return {
      ...transitionPlan(a, b, {
        bars,
        fadeSeconds,
        tailSeconds,
        sync: false,
        startA,
        startB,
        exactCues,
        tail,
        target,
        nudge,
        bass,
      }),
      reason,
      canSync: false,
    };
  }
  const canSync = !reason;
  const speed = sync && canSync ? 1 + shift : 1;
  const available = Math.max(0, (b.duration - incoming) / speed);
  const duration = Math.max(0, Math.min(overlap, available));
  const lead = Math.min(out, 2 * barA, 8);
  let dropAt = drop ? (drop.time - incoming) / speed : null;
  const after = tailSeconds ?? tail * barA;
  const continuousEnd = Math.min(
    available,
    Math.max(duration, dropAt ?? 0) + after,
  );
  let end = Math.min(120, continuousEnd);
  let skip = null;
  if (continuousEnd > 120 && dropAt !== null && dropAt > duration + 3 * barA) {
    // Keep the chosen cue and the whole fade. Cut only the long solo section.
    const barB = bar(gb || { bpm: b.bpm }) / speed;
    const at = Math.ceil((duration + Math.min(barA, 8)) / barB - 1e-8) * barB;
    const minimum = dropAt - Math.min(2 * barA, 8);
    const omitted = Math.floor((minimum - at) / barB) * barB;
    if (omitted > 0) {
      skip = { at, omitted };
      dropAt -= omitted;
      end = Math.min(120, continuousEnd - omitted);
    }
  }
  const total = lead + end;
  return {
    out,
    incoming,
    downbeat,
    duration,
    bass,
    speed,
    canSync,
    reason,
    shift,
    factor,
    ga,
    gb,
    lead,
    total,
    beat,
    barA,
    suggested,
    drop,
    dropAt,
    skip,
    tail: end - duration,
  };
}
