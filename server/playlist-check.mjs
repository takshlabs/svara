// Print the playlist check for a Svara library: for each ordered playlist, how often
// the track the DJ played next is in each fork's top 10 and top 100.
//
//   node server/playlist-check.mjs "<library folder>" [--skip "name,name"]
//
// Without --skip it skips the playlists the last `learn` skipped. Learned uses the
// weights `learn` saved, or its starting values when nothing has been learned yet.
// Opens the database read-only and changes nothing. Command line only: Svara itself
// must not import this file (the packaged app bundles imports into one file).
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { alikePairs } from "../src/copies.mjs";
import { prepare, rules } from "../src/rules.mjs";
import { playlistCheck } from "../src/playlist-check.mjs";
import { learnedFork } from "../src/learn.mjs";
import { readLibrary, splitNames } from "./learning.mjs";

const pct = (x) => (x === undefined ? "-" : Math.round(100 * x) + "%");

export function report(result, forks) {
  const forkNames = Object.keys(forks);
  const lines = [];
  const width = Math.max(8, ...result.playlists.map((p) => p.name.length)) + 2;
  const head = forkNames
    .map((f) => forks[f].label.padStart(10) + "  top 10  top 100")
    .join(" |");
  lines.push("playlist".padEnd(width) + "moves |" + head);
  for (const p of [
    ...result.playlists,
    { name: "ALL", ...result.all, moves: result.all[forkNames[0]].moves },
  ])
    lines.push(
      p.name.slice(0, width - 1).padEnd(width) +
        String(p.moves).padStart(5) +
        " |" +
        forkNames
          .map(
            (f) =>
              " ".repeat(10) +
              pct(p[f]?.top10).padStart(8) +
              pct(p[f]?.top100).padStart(9),
          )
          .join(" |"),
    );
  lines.push(
    "Median position of the track played next: " +
      forkNames
        .map((f) => `${forks[f].label} ${result.all[f].median ?? "-"}`)
        .join(", ") +
      ` (of ${result.songs} songs).`,
  );
  lines.push(
    `Random picks would get ${(100 * result.random.top10).toFixed(1)}% in the top 10 and ` +
      `${(100 * result.random.top100).toFixed(1)}% in the top 100.`,
  );
  if (forks.learned) lines.push("Learned: " + forks.learned.source + ".");
  return lines.join("\n");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  const dir = args.find(
    (a, i) => !a.startsWith("--") && args[i - 1] !== "--skip",
  );
  if (!dir) {
    console.error(
      'Usage: node server/playlist-check.mjs "<library folder>" [--skip "name,name"]',
    );
    process.exit(2);
  }
  const at = args.indexOf("--skip");
  const library = readLibrary(dir);
  const skip = at >= 0 ? splitNames(args[at + 1]) : library.skip;
  const forks = {
    classic: rules.classic,
    learned: learnedFork(library.learned) ?? rules.learned,
  };
  const ctx = prepare(library.tracks, alikePairs(library.tracks));
  const result = playlistCheck(ctx, library.lists, forks, skip);
  if (!result.playlists.length) {
    console.log("No playlists with two or more tracks to check.");
    process.exit(1);
  }
  if (skip.length) console.log("Skipping: " + skip.join(", "));
  console.log(report(result, forks));
}
