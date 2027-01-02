import { match } from "./music.mjs";

export const metrics = {
  bpm: {
    label: "Tempo",
    unit: "BPM",
    axis: "Tempo · BPM",
    domain: [60, 200],
    value: (t) => (t.bpm > 0 ? t.bpm : null),
    format: (v) => String(Math.round(v * 10) / 10),
  },
  energy: {
    label: "Energy",
    unit: "",
    axis: "Energy · 1–10",
    domain: [1, 10],
    value: (t) => (t.energy >= 1 ? t.energy : null),
    format: (v) => String(Math.round(v * 10) / 10),
  },
  dance: {
    label: "Danceability",
    unit: "",
    axis: "Danceability · 1–10",
    domain: [1, 10],
    value: (t) => (t.dance >= 1 ? t.dance : null),
    format: (v) => String(Math.round(v * 10) / 10),
  },
  loudness: {
    label: "Loudness",
    unit: "dBFS",
    axis: "RMS loudness · dBFS",
    domain: [-24, -4],
    value: (t) => (Number.isFinite(t.db) ? t.db : null),
    format: (v) => String(Math.round(v * 10) / 10),
  },
  duration: {
    label: "Duration",
    unit: "",
    axis: "Duration · min",
    domain: [0, 10],
    value: (t) => (t.duration > 0 ? t.duration / 60 : null),
    format: (v) => String(Math.round(v * 10) / 10),
  },
};
export function chartData(rows, x, y) {
  return rows.flatMap((track) => {
    const a = metrics[x].value(track),
      b = metrics[y].value(track);
    return Number.isFinite(a) && Number.isFinite(b)
      ? [{ id: track.id, track, a, b }]
      : [];
  });
}
export function scaleDomain(points, axis, metric) {
  if (!points.length) return metrics[metric].domain;
  if (metric === "energy" || metric === "dance") return [0.5, 10.5];
  let min = Infinity,
    max = -Infinity;
  for (const p of points) {
    min = Math.min(min, p[axis]);
    max = Math.max(max, p[axis]);
  }
  const pad = Math.max(metric === "bpm" ? 1.5 : 0.15, (max - min) * 0.035);
  return [
    metric === "loudness" ? min - pad : Math.max(0, min - pad),
    max + pad,
  ];
}
export function ticks([lo, hi], metric, count) {
  if ((metric === "energy" || metric === "dance") && hi - lo >= 8)
    return [2, 4, 6, 8, 10];
  const d = (hi - lo) / count,
    power = 10 ** Math.floor(Math.log10(d));
  const step = ([1, 2, 2.5, 5, 10].find((n) => n >= d / power) || 10) * power;
  const rounded = (v) => Number(v.toPrecision(10));
  const out = [];
  for (let i = Math.ceil(lo / step); i <= Math.floor(hi / step); i++)
    out.push(rounded(i * step));
  return out;
}
// Raw observations use a/b. Rendered marks use canvas x/y.
export function inRange({ a, b, x = a, y = b }, range) {
  return (
    x >= range.x[0] && x <= range.x[1] && y >= range.y[0] && y <= range.y[1]
  );
}
export function zoomRange(points, range, xMetric, yMetric) {
  const bound = (axis, limits, metric) => {
    // A loop, not Math.min(...values): WebKit limits the argument count on large selections.
    let lo = Infinity, hi = -Infinity;
    for (const p of points) {
      lo = Math.min(lo, p[axis]);
      hi = Math.max(hi, p[axis]);
    }
    // Leave space for ±0.18 energy jitter, even after repeated zooms.
    const pad = Math.max(
      (hi - lo) * 0.065,
      (limits[1] - limits[0]) * 0.045,
      metric === "energy" ? 0.25 : 0.000001,
    );
    return [Math.max(limits[0], lo - pad), Math.min(limits[1], hi + pad)];
  };
  return points.length
    ? { x: bound("a", range.x, xMetric), y: bound("b", range.y, yMetric) }
    : range;
}
export function bucketPoints(points, project, size) {
  const buckets = new Map();
  for (const p of points) {
    const [x, y] = project(p.a, p.b, p);
    const key = Math.floor(x / size) + ":" + Math.floor(y / size);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { key, x: 0, y: 0, items: [] };
      buckets.set(key, bucket);
    }
    bucket.x += x;
    bucket.y += y;
    bucket.items.push(p);
  }
  return [...buckets.values()].map((b) => ({
    ...b,
    x: b.x / b.items.length,
    y: b.y / b.items.length,
  }));
}
export function compareTracks(rows, anchor, fit = "all", energy = "any") {
  if (!anchor) return [];
  return rows
    .filter((t) => t.id !== anchor.id)
    .map((t) => ({ track: t, ...match(anchor, t) }))
    .filter(
      (m) =>
        (fit === "all" ||
          (fit === "key"
            ? ["Same key", "Relative keys", "Neighbor keys"].includes(m.why)
            : m.shift !== null &&
              m.factor === 1 &&
              Math.abs(m.shift) <= 0.03)) &&
        (energy === "any" ||
          (energy === "rise"
            ? m.delta > 0
            : energy === "fall"
              ? m.delta < 0
              : m.delta === 0)),
    )
    .sort(
      (a, b) =>
        b.score - a.score ||
        Math.abs(a.shift ?? 1) - Math.abs(b.shift ?? 1) ||
        a.track.title.localeCompare(b.track.title) ||
        a.track.id.localeCompare(b.track.id),
    );
}
export const signed = (n, digits = 0) =>
  n > 0
    ? "+" + n.toFixed(digits)
    : n < 0
      ? "−" + Math.abs(n).toFixed(digits)
      : n.toFixed(digits);
export function tempoNote(m) {
  if (m.shift === null) return "Unknown tempo";
  const pct = Math.round(m.shift * 1000) / 10;
  return (
    (m.factor === 0.5
      ? "Half-time · "
      : m.factor === 2
        ? "Double-time · "
        : "") + (pct === 0 ? "No shift" : signed(pct, 1) + "%")
  );
}
export function relation(m) {
  if (m.why === "Same key") return "same";
  if (m.why === "Relative keys" || m.why === "Neighbor keys")
    return "compatible";
  return "other";
}
