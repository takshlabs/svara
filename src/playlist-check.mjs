// Playlist check, ported from Setgraph: is the track the DJ actually played next
// among the suggestions for the one before it?
//
// Each pair of neighbouring tracks in an ordered playlist is a move the DJ chose.
// For each move a -> b we rank b among every song in the library as the next track
// after a, one copy per song. Ties count as half above. Lists that aren't in play
// order (a whole-library dump, a mood list) should be skipped by name.
import { scoreAll } from "./rules.mjs";

// Moves as [from, to] row numbers in ctx, grouped by list.
export function playlistMoves(ctx, lists, skip = []) {
  const skipped = new Set(skip.map((s) => s.toLowerCase()));
  const out = [];
  for (const list of lists) {
    if (!list?.name || skipped.has(list.name.toLowerCase())) continue;
    const rows = (list.chapters ?? [])
      .flatMap((c) => c?.ids ?? [])
      .map((id) => ctx.index.get(id))
      .filter((i) => i !== undefined);
    const moves = [];
    for (let k = 1; k < rows.length; k++)
      if (ctx.group[rows[k - 1]] !== ctx.group[rows[k]])
        moves.push([rows[k - 1], rows[k]]);
    if (moves.length) out.push({ name: list.name, moves });
  }
  return out;
}

// Rank of the next track for each move (1 = top).
export function rankMoves(ctx, moves, fork) {
  const best = new Float64Array(ctx.groups);
  return moves.map(([a, b]) => {
    const scores = scoreAll(ctx, a, fork);
    best.fill(-Infinity);
    for (let j = 0; j < scores.length; j++) {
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

export function summarise(ranks) {
  if (!ranks.length) return { moves: 0 };
  const share = (n) => ranks.filter((r) => r <= n).length / ranks.length;
  const sorted = [...ranks].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return {
    moves: ranks.length,
    top10: share(10),
    top100: share(100),
    median:
      sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
  };
}

// Per-list and overall results for each fork.
export function playlistCheck(ctx, lists, forks, skip = []) {
  const playlists = playlistMoves(ctx, lists, skip);
  const rows = playlists.map(({ name, moves }) => ({
    name,
    moves: moves.length,
    ranks: Object.fromEntries(
      Object.entries(forks).map(([f, rules]) => [
        f,
        rankMoves(ctx, moves, rules),
      ]),
    ),
  }));
  const all = Object.fromEntries(
    Object.keys(forks).map((f) => [
      f,
      summarise(rows.flatMap((r) => r.ranks[f])),
    ]),
  );
  return {
    songs: ctx.groups,
    playlists: rows.map((r) => ({
      name: r.name,
      moves: r.moves,
      ...Object.fromEntries(
        Object.keys(forks).map((f) => [f, summarise(r.ranks[f])]),
      ),
    })),
    all,
    random: {
      top10: Math.min(1, 10 / Math.max(1, ctx.groups - 1)),
      top100: Math.min(1, 100 / Math.max(1, ctx.groups - 1)),
    },
  };
}
