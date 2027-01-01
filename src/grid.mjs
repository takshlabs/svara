export function gridAt(track, seconds) {
  const grid = track.rekordbox?.tempos;
  if (grid?.length) {
    const i = grid.findLastIndex((segment) => segment.time <= seconds);
    const current = grid[Math.max(i, 0)];
    const next = grid[Math.max(i, 0) + 1];
    return { ...current, next: next?.time, source: "Rekordbox" };
  }
  if (
    !track.bpm ||
    track.tempoVariable ||
    (track.detectedBpm && Math.abs(track.detectedBpm / track.bpm - 1) > 0.015)
  )
    return null;
  return {
    time: track.phase || 0,
    bpm: track.bpm,
    meter: "4/4",
    beat: 1,
    source: "Estimate",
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
    grid.source === "Rekordbox" &&
    result < grid.time &&
    track.rekordbox.tempos[0] !== undefined &&
    grid.time !== track.rekordbox.tempos[0].time
  )
    return seconds;
  return result;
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
export function dropTarget(track) {
  const valid = (n) => Number.isFinite(n) && n > 0 && n < track.duration;
  const cue = track.cues.find(
    (c) => !c.suggested && /\bdrop\b/i.test(c.name) && valid(c.time),
  );
  if (cue) return { time: cue.time, label: "Drop cue" };
  const peak = track.cues.find(
    (c) => !c.suggested && /^peak$/i.test(c.name) && valid(c.time),
  );
  if (peak) return { time: peak.time, label: "Peak cue" };
  if (valid(track.drop)) return { time: track.drop, label: "Estimated peak" };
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
    tail = 8,
    target,
    nudge = 0,
    bass = true,
  } = {},
) {
  const drop =
    target === undefined
      ? dropTarget(b)
      : target === null
        ? null
        : { time: target, label: "Cue" };
  const bar = (g) => ((parseInt(g?.meter) || 4) * 60) / (g?.bpm || 120);
  const hintA =
    startA ?? nearestNamedCue(a, ["mix out", "outro"]) ?? a.duration;
  const aBar = bar(gridAt(a, hintA) || { bpm: a.bpm });
  const limit = Math.max(0, a.duration - (fadeSeconds ?? bars * aBar));
  const autoA = Math.max(0, Math.min(hintA, limit));
  const snap = (track, time) => {
    const point = positionOnGrid(track, time, true);
    return point === time ? positionOnGrid(track, time, true, "after") : point;
  };
  const gridMode = !!gridAt(a, autoA) && !!gridAt(b, startB ?? drop?.time ?? 0);
  const snapCues = sync && gridMode;
  const out =
    startA === undefined
      ? gridMode ? positionOnGrid(a, autoA, true, "before") : autoA
      : snapCues ? snap(a, startA) : startA;
  const ga = gridAt(a, out);
  const beat = 60 / (ga?.bpm || a.bpm || 120);
  const barA = beat * (parseInt(ga?.meter) || 4);
  const desired = Math.min(80, fadeSeconds ?? bars * barA);
  const intro =
    nearestNamedCue(b, ["intro", "mix in"]) ?? gridAt(b, 0)?.time ?? 0;
  const hintB = startB ?? drop?.time ?? intro;
  const localB = gridAt(b, hintB);
  const initial = tempoChange(ga?.bpm, localB?.bpm);
  const rate =
    sync && initial.shift !== null && Math.abs(initial.shift) <= 0.12
      ? 1 + initial.shift
      : 1;
  const overlap = Math.min(desired, a.duration - out);
  const autoB = drop
    ? Math.max(0, drop.time - overlap * rate)
    : Math.max(0, intro);
  const downbeat =
    startB === undefined ? (gridMode ? snap(b, autoB) : autoB) : (snapCues ? snap(b, startB) : startB);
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
    desired,
    after,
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
    drop,
    dropAt,
    skip,
    tail: end - duration,
  };
}
