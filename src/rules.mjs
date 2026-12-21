// Two forks of next-track rules, ported from Setgraph.
//
// Classic is Svara's own match() score, unchanged. Learned is a weighted sum of
// sound, key and tempo whose weights are tuned on the DJ's ordered playlists (see
// playlist-check.mjs). Until it has been tuned it uses the starting values below,
// the rules Setgraph learned for its first user.
//
// score = classic * match/100 + sound * similarity + key * keyScore + bpm * bpmScore
//
// Moves are directed: a is playing, b comes next. That matters only for "+2".
import { match } from "./music.mjs";

export const forks = ["classic", "learned"];

export const learnedStart = Object.freeze({
  classic: 0, // weight of Svara's own match score (0-1), so learning can keep it
  sound: 0.2, // weight of sound similarity (needs track vectors; none until stage 3)
  soundZ: 1, // 1 = score sound as a z-score over the library, per source track
  key: 0.05,
  bpm: 0.15,
  unknown: 0.5, // key or tempo score when either side has no value
  bpmFullPct: 3, // within this: tempo score 1
  bpmZeroPct: 8, // beyond this: 0, linear in between
  triplet: 0, // most a 3:2 or 4:3 tempo match can score (0 = off)
});

export const rules = {
  classic: { name: "classic", label: "Classic", source: "Svara's rules" },
  learned: {
    name: "learned",
    label: "Learned",
    weights: learnedStart,
    source: "starting values (not learned from your playlists yet)",
  },
};

// --- key ------------------------------------------------------------------------------

export function parseCamelot(code) {
  const m = /^(1[0-2]|[1-9])([AB])$/.exec(
    String(code ?? "")
      .trim()
      .toUpperCase(),
  );
  return m ? [Number(m[1]), m[2]] : null;
}

// The move from a to b on the Camelot wheel.
export function keyRelation(a, b) {
  const x = parseCamelot(a),
    y = parseCamelot(b);
  if (!x || !y) return "unknown";
  const step = (((y[0] - x[0]) % 12) + 12) % 12;
  if (x[1] !== y[1]) return step === 0 ? "relative" : "clash";
  if (step === 0) return "same";
  if (step === 1 || step === 11) return "adjacent";
  if (step === 2) return "boost+2";
  // Seven steps up or down the wheel is one semitone.
  if (step === 7 || step === 5) return "semitone";
  return "clash";
}

const keyScores = {
  same: 1,
  adjacent: 1,
  relative: 1,
  "boost+2": 0.5,
  semitone: 0.5,
  clash: 0,
};

export function keyScore(a, b, w = learnedStart) {
  const rel = keyRelation(a, b);
  return rel === "unknown" ? w.unknown : keyScores[rel];
}

// --- tempo ----------------------------------------------------------------------------

// Straight, double and half time score in full. Triplet ratios (90 -> 135,
// 128 -> 170.7) are a riskier move, capped at w.triplet.
export const straight = [1, 2, 0.5];
export const triplet = [1.5, 2 / 3, 4 / 3, 0.75];

function curve(d, w) {
  if (d <= w.bpmFullPct) return 1;
  if (d >= w.bpmZeroPct) return 0;
  return (w.bpmZeroPct - d) / (w.bpmZeroPct - w.bpmFullPct);
}

// { score, pct, factor } for the best-scoring ratio, or null when a tempo is
// unknown. Ties go to the smaller difference, then to straight ratios.
export function bpmBest(a, b, w = learnedStart) {
  if (!(a > 0) || !(b > 0)) return null;
  let best = null;
  for (const factor of [...straight, ...triplet]) {
    const pct = ((b - a * factor) / (a * factor)) * 100;
    const isStraight = straight.includes(factor);
    let score = curve(Math.abs(pct), w);
    if (!isStraight) score = Math.min(score, w.triplet);
    const better =
      !best ||
      score > best.score ||
      (score === best.score &&
        (Math.abs(pct) < Math.abs(best.pct) ||
          (Math.abs(pct) === Math.abs(best.pct) &&
            isStraight &&
            !best.straight)));
    if (better) best = { score, pct, factor, straight: isStraight };
  }
  return { score: best.score, pct: best.pct, factor: best.factor };
}

export function bpmScore(a, b, w = learnedStart) {
  const best = bpmBest(a, b, w);
  return best ? best.score : w.unknown;
}

// --- same song ------------------------------------------------------------------------

// Parts of a title that don't make it a different recording: featuring credits,
// "(Original Mix)" and friends, and bracketed release tags.
const feat =
  /[([]\s*(feat\.?|featuring|ft\.?|with)\s[^)\]]*[)\]]|\s(feat\.?|featuring|ft\.?)\s.*$/g;
const tags =
  /\[[^\]]*\]|\((original|extended|radio|clean|dirty|explicit)( mix| edit| version)?\)|original mix/g;
const strip = (s) => s.replace(/[^a-z0-9]+/g, "");

export function songKey(artist, title) {
  if (!title) return null;
  const t = strip(
    String(title).toLowerCase().replace(feat, "").replace(tags, ""),
  );
  const a = strip(
    String(artist ?? "")
      .toLowerCase()
      .replace(feat, ""),
  );
  return t ? a + "|" + t : null;
}

// Rekordbox, a file tag or the DJ's own edit; not Svara's own analysis.
const trusted = (source) =>
  ["Rekordbox", "File tag", "Manual"].includes(source);

// Group copies of one song (same normalised title, or the same audio file
// fingerprint when the track has one), following chains: A has B's title, B is
// C's file, so A, B and C are one song. Copies with an estimated tempo or key
// take the value Rekordbox (or the DJ) gave another copy.
export function prepare(tracks) {
  const parent = new Map();
  const find = (x) => {
    while (true) {
      if (!parent.has(x)) parent.set(x, x);
      const p = parent.get(x);
      if (p === x) return x;
      parent.set(x, parent.get(p) ?? p);
      x = p;
    }
  };
  for (const t of tracks) {
    const me = "id:" + t.id;
    for (const k of [
      t.fingerprint && "f:" + t.fingerprint,
      songKey(t.artist, t.title) && "t:" + songKey(t.artist, t.title),
    ])
      if (k) parent.set(find(k), find(me));
  }
  const roots = new Map();
  const group = new Int32Array(tracks.length);
  tracks.forEach((t, i) => {
    const r = find("id:" + t.id);
    if (!roots.has(r)) roots.set(r, roots.size);
    group[i] = roots.get(r);
  });
  const known = new Map();
  tracks.forEach((t, i) => {
    const g = known.get(group[i]) ?? {};
    if (t.bpm > 0 && trusted(t.bpmSource) && g.bpm === undefined) g.bpm = t.bpm;
    if (parseCamelot(t.key) && trusted(t.keySource) && g.key === undefined)
      g.key = t.key;
    known.set(group[i], g);
  });
  const bpm = new Float64Array(tracks.length);
  const key = new Array(tracks.length);
  tracks.forEach((t, i) => {
    const g = known.get(group[i]);
    bpm[i] = trusted(t.bpmSource) || g.bpm === undefined ? t.bpm || 0 : g.bpm;
    key[i] = trusted(t.keySource) || g.key === undefined ? t.key || "" : g.key;
  });
  const index = new Map(tracks.map((t, i) => [t.id, i]));
  return { tracks, group, groups: roots.size, bpm, key, index };
}

// --- scoring --------------------------------------------------------------------------

function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// Scores for every track in ctx as the next track after ctx.tracks[i].
export function scoreAll(ctx, i, fork = rules.classic) {
  const { tracks } = ctx;
  const out = new Float64Array(tracks.length);
  if (!fork.weights) {
    const a = tracks[i];
    for (let j = 0; j < tracks.length; j++) out[j] = match(a, tracks[j]).score;
    return out;
  }
  const w = fork.weights;
  const sound = soundScores(ctx, i, w);
  const a = tracks[i];
  for (let j = 0; j < tracks.length; j++)
    out[j] =
      (w.classic ? (w.classic * match(a, tracks[j]).score) / 100 : 0) +
      (sound ? w.sound * sound[j] : 0) +
      w.key * keyScore(ctx.key[i], ctx.key[j], w) +
      w.bpm * bpmScore(ctx.bpm[i], ctx.bpm[j], w);
  return out;
}

// Similarity of each track's sound vector to track i's, or null when track i has
// none. With soundZ, the similarities are a z-score over the rest of the library:
// raw similarities sit in a narrow band, so a weight on them would mean little.
export function soundScores(ctx, i, w) {
  const v = ctx.tracks[i].vector;
  if (!w.sound || !v) return null;
  const n = ctx.tracks.length;
  const sims = new Float64Array(n);
  let sum = 0,
    sq = 0,
    count = 0;
  for (let j = 0; j < n; j++) {
    const u = ctx.tracks[j].vector;
    sims[j] = u ? cosine(v, u) : NaN;
    if (u && j !== i) {
      sum += sims[j];
      sq += sims[j] ** 2;
      count++;
    }
  }
  const mean = count ? sum / count : 0;
  const sd = count ? Math.sqrt(Math.max(0, sq / count - mean ** 2)) || 1 : 1;
  for (let j = 0; j < n; j++)
    sims[j] = Number.isNaN(sims[j])
      ? 0
      : w.soundZ
        ? (sims[j] - mean) / sd
        : sims[j];
  return sims;
}

// The best few next tracks after track id, one copy per song.
export function suggest(ctx, id, fork = rules.classic, k = 10, allow) {
  const i = ctx.index.get(id);
  if (i === undefined) return [];
  const scores = scoreAll(ctx, i, fork);
  const best = new Map();
  for (let j = 0; j < scores.length; j++) {
    const g = ctx.group[j];
    if (g === ctx.group[i] || (allow && !allow(ctx.tracks[j]))) continue;
    const prev = best.get(g);
    if (prev === undefined || scores[j] > scores[prev]) best.set(g, j);
  }
  return [...best.values()]
    .sort((a, b) => scores[b] - scores[a])
    .slice(0, k)
    .map((j) => ({ track: ctx.tracks[j], score: scores[j] }));
}
