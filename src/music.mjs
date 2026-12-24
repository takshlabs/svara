import { tempoChange } from "./grid.mjs";
export const minor = [
  "Ab",
  "Eb",
  "Bb",
  "F",
  "C",
  "G",
  "D",
  "A",
  "E",
  "B",
  "F#",
  "C#",
];
export const major = [
  "B",
  "F#",
  "Db",
  "Ab",
  "Eb",
  "Bb",
  "F",
  "C",
  "G",
  "D",
  "A",
  "E",
];
export const keys = minor.flatMap((_, i) => [i + 1 + "A", i + 1 + "B"]);
export const pitch = (n) =>
  ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"].indexOf(
    {
      Db: "C#",
      Gb: "F#",
      "D#": "Eb",
      "G#": "Ab",
      "A#": "Bb",
      Cb: "B",
      Fb: "E",
      "E#": "F",
      "B#": "C",
    }[n] || n,
  );
export function note(k) {
  return k
    ? k.endsWith("A")
      ? minor[parseInt(k) - 1] + "m"
      : major[parseInt(k) - 1]
    : "";
}
export function camelot(source = "") {
  const v = String(source)
    .trim()
    .replace(/^0([1-9][AB])$/i, "$1")
    .replace(/♭/g, "b")
    .replace(/♯/g, "#");
  if (keys.includes(v.toUpperCase())) return v.toUpperCase();
  // Open Key notation from Traktor: 1d is C major (8B), 1m is A minor (8A).
  const open = v.match(/^(\d{1,2})([dm])$/i);
  if (open && +open[1] >= 1 && +open[1] <= 12)
    return ((+open[1] + 6) % 12) + 1 + (open[2].toLowerCase() === "m" ? "A" : "B");
  // The flat sign is a lowercase b, so "EB" is not read as E flat.
  const match = v.match(/^([a-gA-G])([#b]?)\s*([Mm][Aa][Jj](?:[Oo][Rr])?|[Mm][Ii][Nn](?:[Oo][Rr])?|[Mm])?$/);
  if (!match) return "";
  const m = match[3] && match[3] !== "M" && !/^maj/i.test(match[3]);
  const idx = (m ? minor : major).findIndex(
    (n) => pitch(n) === pitch(match[1].toUpperCase() + match[2]),
  );
  return idx < 0 ? "" : idx + 1 + (m ? "A" : "B");
}
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export function harmony(a, b) {
  if (!a || !b) return [0.38, "Unknown key"];
  if (a === b) return [1, "Same key"];
  const delta = Math.abs(parseInt(a) - parseInt(b)),
    d = Math.min(delta, 12 - delta);
  if (!d) return [0.94, "Relative keys"];
  if (a.at(-1) === b.at(-1) && d === 1) return [0.9, "Neighbor keys"];
  return [d === 1 ? 0.55 : d === 2 ? 0.37 : 0.09, "Check harmony"];
}
export function match(a, b) {
  const [key, why] = harmony(a.key, b.key);
  const { shift, factor } = tempoChange(a.bpm, b.bpm);
  const tempo =
    shift === null
      ? 0.32
      : Math.exp(-((shift / 0.058) ** 2)) * (factor === 1 ? 1 : 0.8);
  const delta = b.energy - a.energy;
  const energy = Math.exp(-Math.abs(delta) / 3.8);
  const texture =
    (a.mood === b.mood ? 1 : 0.3) * 0.3 +
    (a.genre === b.genre ? 1 : 0.35) * 0.35 +
    0.35 * (1 - Math.abs(a.dance - b.dance) / 10);
  const acoustic =
    Number.isFinite(a.db) && Number.isFinite(b.db)
      ? Math.exp(
          -Math.abs(a.db - b.db) / 8 -
            Math.abs((a.bottom || 0) - (b.bottom || 0)) -
            Math.abs((a.brightness || 0) - (b.brightness || 0)),
        )
      : texture;
  const score = Math.round(
    100 *
      (0.34 * key +
        0.31 * tempo +
        0.2 * energy +
        0.09 * texture +
        0.06 * acoustic),
  );
  return { score, why, shift, factor, delta };
}
export function describe(a, b) {
  const { score, why, shift, factor, delta } = match(a, b);
  return [
    score + "/100 match",
    why,
    shift === null
      ? "Unknown tempo"
      : (factor === 1 ? "" : factor + "× ") +
        (shift > 0 ? "+" : "") +
        (100 * shift).toFixed(1) +
        "% tempo shift",
    "Energy " + (delta > 0 ? "+" : "") + delta,
    Number.isFinite(a.db) && Number.isFinite(b.db)
      ? "RMS change " + (b.db - a.db).toFixed(1) + " dB"
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function rank(tracks, seed, target) {
  return tracks
    .map((t) => ({
      t,
      score:
        (seed ? match(seed, t).score : 50) -
        (target ? Math.abs(t.energy - target) * 10 : 0),
    }))
    .sort((a, b) => b.score - a.score)
    .map((r) => r.t);
}
export function arrange(tracks, mode) {
  if (["energy", "bpm", "dance", "mood"].includes(mode))
    return [...tracks].sort((a, b) =>
      mode === "mood" ? a.mood.localeCompare(b.mood) : a[mode] - b[mode],
    );
  if (tracks.length < 2) return tracks;
  const lo = tracks.reduce((a, b) => Math.min(a, b.energy), 10),
    hi = tracks.reduce((a, b) => Math.max(a, b.energy), 1);
  const pool = new Set(tracks.keys()),
    out = [];
  let last = null;
  // Keep the first track for smooth sorting. Arc targets peak three quarters through.
  for (let i = 0; i < tracks.length; i++) {
    const x = i / (tracks.length - 1),
      target =
        lo +
        (hi - lo) *
          (mode === "arc" ? (x < 0.72 ? x / 0.72 : 1 - (x - 0.72) * 2.7) : x);
    let best = -Infinity,
      next;
    for (const index of pool) {
      const t = tracks[index];
      const score =
        (last ? match(last, t).score : 50) -
        (mode === "smooth" ? 0 : Math.abs(t.energy - target) * 17) -
        (last && t.artist === last.artist ? 10 : 0);
      if (score > best) {
        best = score;
        next = index;
      }
    }
    pool.delete(next);
    last = tracks[next];
    out.push(last);
  }
  return out;
}
export function cuesFor(duration, bpm, phase = 0, peak) {
  if (!bpm) return [];
  const phrase = (32 * 60) / bpm;
  const snap = (x) => phase + phrase * Math.round((x - phase) / phrase);
  return [
    ["Intro", phase],
    ["Build", phase + phrase * 2],
    ["Peak", snap(peak ?? duration * 0.58)],
    ["Mix out", snap(duration - phrase * 2)],
  ]
    .filter(
      ([, time], i, a) =>
        time >= 0 &&
        time < duration &&
        a.slice(0, i).every(([, other]) => Math.abs(time - other) > 1),
    )
    .map(([name, time]) => ({ name, time: +time.toFixed(3) }))
    .sort((a, b) => a.time - b.time);
}
