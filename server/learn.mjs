// Learn the Learned fork's weights from a Svara library's ordered playlists and save
// them in the library's settings.
//
//   node server/learn.mjs "<library folder>" [--skip "name,name"]
//
// Also the worker Svara runs from Settings → Library (see learnInWorker in
// learning.mjs); Svara itself must not import this file. Without --skip it skips
// the playlists skipped last time. Writes only these settings: learnLast (every
// run), learnedRules (only when the learned rules beat Classic) and learnSkip.
// Tracks, playlists and audio are not touched.
import { DatabaseSync } from "node:sqlite";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, learnSettings, runLearn, splitNames } from "./learning.mjs";

if (!isMainThread && workerData?.dir) {
  let last = 0;
  const result = runLearn(workerData.dir, workerData.skip, (done, total) => {
    if (done === total || Date.now() - last > 250) {
      last = Date.now();
      parentPort.postMessage({ done, total });
    }
  });
  parentPort.postMessage({ result });
} else if (
  isMainThread &&
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  const dir = args.find(
    (a, i) => !a.startsWith("--") && args[i - 1] !== "--skip",
  );
  if (!dir) {
    console.error(
      'Usage: node server/learn.mjs "<library folder>" [--skip "name,name"]',
    );
    process.exit(2);
  }
  const at = args.indexOf("--skip");
  const skip = at >= 0 ? splitNames(args[at + 1]) : undefined;
  const result = runLearn(dir, skip, (done, total) => {
    if (done % 20 === 0 || done === total)
      process.stderr.write(`\rScoring ${done} of ${total}`);
  });
  process.stderr.write("\n");
  if (result.skipped.length)
    console.log("Skipping: " + result.skipped.join(", "));
  console.log(describe(result));
  const db = new DatabaseSync(join(dir, "library.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO settings VALUES(?,?)");
  for (const [k, v] of learnSettings(result)) put.run(k, JSON.stringify(v));
  db.close();
  console.log(
    result.accepted
      ? "Saved. Choose Learned in Svara to use these rules."
      : "Nothing changed: Learned keeps its earlier rules.",
  );
}
