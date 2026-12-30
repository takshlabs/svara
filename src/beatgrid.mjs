// Beat grid model for the player, the cue tools and the tests.
//
// A grid is a list of Rekordbox <TEMPO> segments: { time, bpm, meter: "4/4", beat } where `beat` (Battito) is the
// beat number in the bar at `time`. Each segment runs until the next one. The first segment also runs backwards to
// the start of the track, so a track with a lead-in has bars before bar 1.
//
// Bar numbers follow Rekordbox and the CDJ-3000: bar 1 holds the first grid beat, there is no bar 0, and the bar
// before bar 1 is -1. A position shows as "bar.beat", for example "60.2" or "-1.3".

const grids = new WeakMap();

function beatsPerBar(meter) {
  const n = parseInt(meter, 10);
  return Number.isInteger(n) && n >= 1 && n <= 16 ? n : 4;
}

function validSegment(s) {
  return s && Number.isFinite(s.time) && Number.isFinite(s.bpm) && s.bpm >= 20 && s.bpm <= 999;
}

// The segments that a track uses, or null when the track has no usable grid. An edited grid (`beatGrid`) wins
// over the imported Rekordbox grid. Without either, a steady detected tempo gives an estimated 4/4 grid.
export function gridSource(track) {
  if (!track) return null;
  const own = track.beatGrid?.length ? track.beatGrid : null;
  const imported = track.rekordbox?.tempos?.length ? track.rekordbox.tempos : null;
  const tempos = own ?? imported;
  if (tempos) {
    const segments = tempos.filter(validSegment).map((s) => ({
      time: s.time,
      bpm: s.bpm,
      meter: typeof s.meter === "string" ? s.meter : "4/4",
      beat: Number.isInteger(s.beat) ? s.beat : 1,
    }));
    if (segments.length) return { segments, source: own ? "Edited" : "Rekordbox" };
  }
  if (
    !(track.bpm >= 20) ||
    track.tempoVariable ||
    (track.detectedBpm && Math.abs(track.detectedBpm / track.bpm - 1) > 0.015)
  )
    return null;
  return {
    segments: [{ time: Number.isFinite(track.phase) ? track.phase : 0, bpm: track.bpm, meter: "4/4", beat: 1 }],
    source: "Estimate",
  };
}

// Build the grid once per track object. Track objects are replaced on every edit, so the cache never goes stale.
export function beatGrid(track) {
  if (!track || typeof track !== "object") return null;
  if (grids.has(track)) return grids.get(track);
  const grid = buildGrid(gridSource(track));
  grids.set(track, grid);
  return grid;
}

export function buildGrid(input) {
  if (!input?.segments?.length) return null;
  const sorted = [...input.segments].sort((a, b) => a.time - b.time);
  const segments = [];
  for (const s of sorted) {
    // Two markers at the same time: keep the later one, as Rekordbox does when it reads the list in order.
    if (segments.length && Math.abs(segments.at(-1).time - s.time) < 1e-6) segments.pop();
    const meter = beatsPerBar(s.meter);
    segments.push({
      time: s.time,
      bpm: s.bpm,
      meter,
      meterText: s.meter,
      beatLength: 60 / s.bpm,
      // Zero-based beat in the bar at `time`.
      beatInBar: (((Math.round(s.beat) - 1) % meter) + meter) % meter,
      // Filled below: beats since bar 1 beat 1 and the zero-based bar index at `time`.
      beats: 0,
      bar: 0,
    });
  }
  segments[0].beats = segments[0].beatInBar;
  segments[0].bar = 0;
  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1],
      seg = segments[i];
    const span = (seg.time - prev.time) / prev.beatLength;
    // Rekordbox places tempo markers on beats. Round small drift away, keep a real fraction if there is one.
    const whole = Math.abs(span - Math.round(span)) < 0.02 ? Math.round(span) : Math.floor(span);
    const position = prev.beatInBar + whole;
    let bar = prev.bar + Math.floor(position / prev.meter);
    const predicted = position % prev.meter;
    // Trust the marker's own beat number. An earlier beat number than expected means a new bar started at the
    // marker; a later one stays in the running bar. Bars never repeat a label.
    if (seg.beatInBar < predicted) bar += 1;
    seg.bar = bar;
    seg.beats = prev.beats + span;
  }
  return { segments, source: input.source ?? "Rekordbox" };
}

function segmentIndex(grid, seconds) {
  const list = grid.segments;
  let lo = 0,
    hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid].time <= seconds + 1e-9) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function segmentAt(grid, seconds) {
  return grid ? grid.segments[segmentIndex(grid, seconds)] : null;
}

// Continuous beats since bar 1 beat 1. Negative before bar 1.
export function beatsAt(grid, seconds) {
  const s = segmentAt(grid, seconds);
  return s ? s.beats + (seconds - s.time) / s.beatLength : NaN;
}

export function timeAtBeats(grid, beats) {
  if (!grid) return NaN;
  const list = grid.segments;
  let i = list.length - 1;
  while (i > 0 && list[i].beats > beats + 1e-9) i--;
  const s = list[i];
  return s.time + (beats - s.beats) * s.beatLength;
}

// Bar index (zero-based from bar 1) and zero-based beat in the bar for a beat that starts `k` beats after the
// segment marker.
function barOf(s, k) {
  const position = s.beatInBar + k;
  return {
    bar: s.bar + Math.floor(position / s.meter),
    beat: ((position % s.meter) + s.meter) % s.meter,
  };
}

// Displayed bar number for a zero-based bar index: 0 -> 1, -1 -> -1. There is no bar 0.
export const barNumber = (index) => (index >= 0 ? index + 1 : index);

// The bar and beat at a time. `fraction` is the progress through the current beat (0..1).
export function barBeatAt(grid, seconds) {
  const s = segmentAt(grid, seconds);
  if (!s) return null;
  const exact = (seconds - s.time) / s.beatLength;
  const k = Math.floor(exact + 1e-7);
  const { bar, beat } = barOf(s, k);
  return {
    bar: barNumber(bar),
    beat: beat + 1,
    fraction: Math.min(1, Math.max(0, exact - k)),
    meter: s.meter,
    bpm: s.bpm,
    downbeat: beat === 0,
  };
}

export function barBeatLabel(position) {
  return position ? position.bar + "." + position.beat : "";
}

// Beats inside [from, to], in time order. Used to draw grid lines and to quantize.
export function beatsBetween(grid, from, to, limit = 4096) {
  const out = [];
  if (!grid || !(to >= from)) return out;
  const list = grid.segments;
  for (let i = segmentIndex(grid, from); i < list.length && out.length < limit; i++) {
    const s = list[i];
    const end = i + 1 < list.length ? list[i + 1].time : Infinity;
    if (s.time > to) break;
    // Segment 0 also runs back before its marker.
    const start = i === 0 ? from : Math.max(from, s.time);
    let k = Math.ceil((start - s.time) / s.beatLength - 1e-7);
    for (; out.length < limit; k++) {
      const time = s.time + k * s.beatLength;
      if (time > to + 1e-9 || time >= end - 1e-6) break;
      const { bar, beat } = barOf(s, k);
      out.push({ time, bar: barNumber(bar), barIndex: bar, beat: beat + 1, downbeat: beat === 0, meter: s.meter });
    }
  }
  return out;
}

// Snap a time to the grid. `unit` is "beat", "bar" or a beat fraction such as 0.5.
export function quantize(grid, seconds, unit = "beat", direction = "nearest") {
  if (!grid || !Number.isFinite(seconds)) return seconds;
  const s = segmentAt(grid, seconds);
  const step = unit === "bar" ? s.meter : typeof unit === "number" && unit > 0 ? unit : 1;
  const origin = unit === "bar" ? -s.beatInBar : 0;
  const exact = (seconds - s.time) / s.beatLength - origin;
  const round = direction === "before" ? Math.floor : direction === "after" ? Math.ceil : Math.round;
  const n = round(exact / step - (direction === "after" ? 1e-7 : direction === "before" ? -1e-7 : 0));
  let time = s.time + (origin + n * step) * s.beatLength;
  // A snap must not land past the next tempo marker. The marker is a beat by definition, so it is also a candidate.
  const next = grid.segments[grid.segments.indexOf(s) + 1];
  if (next) {
    if (time > next.time) time = next.time;
    else if (direction === "nearest" && unit !== "bar" && Math.abs(next.time - seconds) < Math.abs(time - seconds))
      time = next.time;
  }
  return time;
}

// Beats from `from` to `to` (positive when `to` is later).
export function beatDistance(grid, from, to) {
  return beatsAt(grid, to) - beatsAt(grid, from);
}

// "12.3" = 12 bars and 3 beats. Whole beats only, counted down like the CDJ-3000 beat countdown.
export function countdownLabel(beats, meter = 4) {
  if (!Number.isFinite(beats)) return "";
  const whole = Math.max(0, Math.ceil(beats - 1e-6));
  return Math.floor(whole / meter) + "." + (whole % meter);
}

// "+16.0 bars" style distance for hovers.
export function barsLabel(beats, meter = 4) {
  if (!Number.isFinite(beats)) return "";
  const bars = beats / meter;
  return (bars >= 0 ? "+" : "−") + Math.abs(bars).toFixed(1) + (Math.abs(bars) === 1 ? " bar" : " bars");
}

// Validate an edited grid from the page or a sync peer with the Rekordbox <TEMPO> rules. Returns null when nothing
// usable is left.
export function normalizeGrid(list) {
  if (!Array.isArray(list)) return null;
  const out = list
    .slice(0, 4096)
    .filter(
      (s) =>
        s &&
        Number.isFinite(s.time) &&
        Math.abs(s.time) < 86400 &&
        validSegment(s) &&
        typeof s.meter === "string" &&
        /^[1-9]\d?\/[1-9]\d?$/.test(s.meter) &&
        Number.isInteger(s.beat) &&
        s.beat >= 1 &&
        s.beat <= parseInt(s.meter, 10),
    )
    .map(({ time, bpm, meter, beat }) => ({ time, bpm, meter, beat }))
    .sort((a, b) => a.time - b.time);
  return out.length ? out : null;
}

// Edits that the grid tools make. Each returns a new segment list for `beatGrid`.
export function gridSegments(grid) {
  return grid
    ? grid.segments.map((s) => ({ time: round6(s.time), bpm: s.bpm, meter: s.meterText ?? s.meter + "/4", beat: s.beatInBar + 1 }))
    : [];
}

const round6 = (n) => Math.round(n * 1e6) / 1e6;

// Keep the marker of a steady grid on the first beat at or after 0 s, so bar 1 stays at the start of the track.
// `beatAt` is a beat that must keep its number: the marker moves by whole beats only.
function anchored({ time, bpm, meter, beat }) {
  const length = 60 / bpm,
    m = beatsPerBar(meter);
  const k = Math.floor(time / length + 1e-7);
  return {
    time: round6(time - k * length),
    bpm,
    meter,
    beat: ((((beat - 1 - k) % m) + m) % m) + 1,
  };
}

// Only a steady (one-segment) grid can be edited. Dynamic Rekordbox grids are kept as imported.
export const editableGrid = (grid) => grid?.segments.length === 1;

// Put a downbeat exactly at `seconds`: the grid moves to it and that beat becomes beat 1 of its bar.
export function setDownbeat(grid, seconds) {
  if (!editableGrid(grid)) return gridSegments(grid);
  const [s] = gridSegments(grid);
  return [anchored({ ...s, time: seconds, beat: 1 })];
}

// Move every beat by `ms` milliseconds.
export function shiftGrid(grid, ms) {
  const segments = gridSegments(grid).map((s) => ({ ...s, time: round6(s.time + ms / 1000) }));
  return segments.length === 1 ? [anchored(segments[0])] : segments;
}

// Change the tempo and keep the beat nearest to `at` in place, so the grid stays on the music where the DJ looks.
export function setTempo(grid, bpm, at = 0) {
  if (!editableGrid(grid) || !(bpm >= 20 && bpm <= 999)) return gridSegments(grid);
  const [s] = gridSegments(grid);
  const length = 60 / s.bpm;
  const local = Math.round((at - s.time) / length);
  const pinned = s.time + local * length;
  const next = Math.round(bpm * 1000) / 1000;
  const m = beatsPerBar(s.meter);
  // The pinned beat keeps its number in the bar.
  const beat = ((((s.beat - 1 + local) % m) + m) % m) + 1;
  return [anchored({ ...s, bpm: next, time: pinned, beat })];
}

export function scaleTempo(grid, factor, at = 0) {
  const [s] = gridSegments(grid);
  return s ? setTempo(grid, s.bpm * factor, at) : [];
}
