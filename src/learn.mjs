// Learn the Learned fork's weights from the DJ's ordered playlists, ported from
// Setgraph's `learn`.
//
// The playlists are split into two halves of similar size. Weights are tuned on one
// half and checked on the other, then the other way round. The learned rules are
// kept only if, on the playlists they were not tuned on, they put the track the DJ
// actually played next higher than the Classic rules do. The weights saved are the
// ones that do best on all playlists.
//
// Scoring every candidate with scoreAll() would call match() millions of times, so
// each source track's parts (match score, key score, tempo differences, sound) are
// worked out once and every candidate is a weighted sum of them. The result is the
// same as scoreAll() with those weights; the tests check that.
import { match } from "./music.mjs";
import {
  keyRelation,
  learnedStart,
  rules,
  soundScores,
  straight,
  triplet,
} from "./rules.mjs";
import { playlistMoves, rankMoves, summarise } from "./playlist-check.mjs";

// Fewer moves than this in either half and the held-out check means little.
export const minMoves = 30;

const keyScores = {
  same: 1,
  adjacent: 1,
  relative: 1,
  "boost+2": 0.5,
  semitone: 0.5,
  clash: 0,
};

// The weights searched. Sound is only searched when tracks have sound vectors.
export function candidates(hasSound) {
  const out = [];
  for (const classic of [0, 0.5, 1])
    for (const sound of hasSound ? [0.05, 0.1, 0.2, 0.4] : [0])
      for (const key of [0, 0.05, 0.1, 0.25])
        for (const trip of [0, 0.5])
          for (const zero of [6, 8, 12])
            out.push({
              ...learnedStart,
              classic,
              sound,
              key,
              bpm: 0.15,
              triplet: trip,
              bpmZeroPct: zero,
            });
  // Svara's own score alone: the Classic order, so learning can always keep it.
  out.push({ ...learnedStart, classic: 1, sound: 0, key: 0, bpm: 0 });
  return out;
}

// Playlists split in two, largest first, alternating.
export function halves(playlists) {
  const bySize = [...playlists].sort((a, b) => b.moves.length - a.moves.length);
  return [
    bySize.filter((_, i) => i % 2 === 0),
    bySize.filter((_, i) => i % 2 === 1),
  ];
}

const objective = (s) => (s.top10 ?? 0) + (s.top100 ?? 0);

function closest(a, b, factors) {
  let best = Infinity;
  for (const f of factors)
    best = Math.min(best, Math.abs(((b - a * f) / (a * f)) * 100));
  return best;
}

// The parts of every score from source track i, worked out once.
export function parts(ctx, i) {
  const n = ctx.tracks.length;
  const a = ctx.tracks[i];
  const classic = new Uint8Array(n);
  const key = new Float64Array(n);
  const near = new Float64Array(n);
  const far = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    classic[j] = match(a, ctx.tracks[j]).score;
    const rel = keyRelation(ctx.key[i], ctx.key[j]);
    key[j] = rel === "unknown" ? NaN : keyScores[rel];
    const x = ctx.bpm[i],
      y = ctx.bpm[j];
    if (x > 0 && y > 0) {
      near[j] = closest(x, y, straight);
      far[j] = closest(x, y, triplet);
    } else near[j] = far[j] = NaN;
  }
  const sound = soundScores(ctx, i, { sound: 1, soundZ: 1 });
  return { classic, key, near, far, sound };
}

function curve(d, w) {
  if (d <= w.bpmFullPct) return 1;
  if (d >= w.bpmZeroPct) return 0;
  return (w.bpmZeroPct - d) / (w.bpmZeroPct - w.bpmFullPct);
}

// Same as scoreAll(ctx, i, { weights: w }), from the parts.
export function scoreParts(p, w, out = new Float64Array(p.classic.length)) {
  for (let j = 0; j < out.length; j++) {
    const k = Number.isNaN(p.key[j]) ? w.unknown : p.key[j];
    const b = Number.isNaN(p.near[j])
      ? w.unknown
      : Math.max(curve(p.near[j], w), Math.min(curve(p.far[j], w), w.triplet));
    out[j] =
      (w.classic ? (w.classic * p.classic[j]) / 100 : 0) +
      (p.sound && w.sound ? w.sound * p.sound[j] : 0) +
      w.key * k +
      w.bpm * b;
  }
  return out;
}

// Rank of the next track for each move, from the parts (as rankMoves does).
function rankFast(ctx, moves, table, w) {
  const n = ctx.tracks.length;
  const scores = new Float64Array(n);
  const best = new Float64Array(ctx.groups);
  return moves.map(([a, b]) => {
    scoreParts(table.get(a), w, scores);
    best.fill(-Infinity);
    for (let j = 0; j < n; j++) {
      const g = ctx.group[j];
      if (scores[j] > best[g]) best[g] = scores[j];
    }
    const ga = ctx.group[a],
      gb = ctx.group[b],
      t = best[gb];
    let better = 0,
      ties = 0;
    for (let g = 0; g < ctx.groups; g++) {
      if (g === ga || g === gb || best[g] === -Infinity) continue;
      if (best[g] > t + 1e-12) better++;
      else if (Math.abs(best[g] - t) <= 1e-12) ties++;
    }
    return better + 1 + ties / 2;
  });
}

const movesOf = (playlists) => playlists.flatMap((p) => p.moves);
const round = (s) =>
  Object.fromEntries(
    Object.entries(s).map(([k, v]) => [k, Math.round(v * 1e4) / 1e4]),
  );

// Learn from ctx (see prepare()) and the library's lists. progress(done, total) is
// called as candidates are scored.
export function learn(
  ctx,
  lists,
  { skip = [], progress, now = Date.now() } = {},
) {
  const playlists = playlistMoves(ctx, lists, skip);
  const all = movesOf(playlists);
  const hasSound = ctx.tracks.some((t) => t.vector);
  const grid = candidates(hasSound);
  const [a, b] = halves(playlists);
  const result = {
    learnedAt: now,
    moves: all.length,
    playlists: playlists.map((p) => p.name),
    skipped: skip,
    songs: ctx.groups,
    sound: hasSound,
    gridSize: grid.length,
  };
  const na = movesOf(a).length,
    nb = movesOf(b).length;
  if (Math.min(na, nb) < minMoves)
    return {
      ...result,
      accepted: false,
      reason: `Not enough playlist moves to check against (${na} and ${nb} per half; each half needs ${minMoves}).`,
    };

  const table = new Map();
  for (const [x] of all) if (!table.has(x)) table.set(x, parts(ctx, x));
  const total = grid.length * 3;
  let done = 0;
  const bestOn = (moves) => {
    let top = -Infinity,
      win = null;
    for (const w of grid) {
      const score = objective(summarise(rankFast(ctx, moves, table, w)));
      if (score > top) [top, win] = [score, w];
      progress?.(++done, total);
    }
    return win;
  };
  const classicOn = (moves) => summarise(rankMoves(ctx, moves, rules.classic));
  const folds = [
    [a, b],
    [b, a],
  ].map(([tune, test]) => {
    const w = bestOn(movesOf(tune));
    const moves = movesOf(test);
    return {
      tunedOn: tune.map((p) => p.name),
      checkedOn: test.map((p) => p.name),
      weights: w,
      learned: round(summarise(rankFast(ctx, moves, table, w))),
      classic: round(classicOn(moves)),
    };
  });
  const heldout = {
    learned: (objective(folds[0].learned) + objective(folds[1].learned)) / 2,
    classic: (objective(folds[0].classic) + objective(folds[1].classic)) / 2,
  };
  const weights = bestOn(all);
  const accepted = heldout.learned > heldout.classic;
  const vs = `${heldout.learned.toFixed(3)} vs ${heldout.classic.toFixed(3)}`;
  return {
    ...result,
    folds,
    heldout: round(heldout),
    all: {
      learned: round(summarise(rankFast(ctx, all, table, weights))),
      classic: round(classicOn(all)),
    },
    weights,
    accepted,
    reason: accepted
      ? `Beat the Classic rules on playlists they were not tuned on (${vs}).`
      : `Did not beat the Classic rules on playlists they were not tuned on (${vs}).`,
  };
}

// The Learned fork for a saved result, or null when nothing has been learned.
export function learnedFork(saved) {
  if (!saved?.accepted || !saved.weights) return null;
  const date = new Date(saved.learnedAt).toISOString().slice(0, 10);
  return {
    name: "learned",
    label: "Learned",
    weights: { ...learnedStart, ...saved.weights },
    source: `learned from ${saved.moves} playlist moves on ${date}`,
  };
}
