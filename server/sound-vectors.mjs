// Find sound vectors for every track in a Svara library that has none, as
// Settings → Library → Find sound vectors does. Close Svara first.
//
//   node server/sound-vectors.mjs "<library folder>"
//
// Reads the audio files; writes only each track's `sound` field in the library.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Library } from "./library.mjs";

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: node server/sound-vectors.mjs "<library folder>"');
    process.exit(2);
  }
  const lib = new Library(dir);
  const job = lib.backfillSound();
  const started = Date.now();
  let shown = -1;
  while (job.busy) {
    await new Promise((r) => setTimeout(r, 2000));
    if (Math.floor(job.done / 100) !== shown || !job.busy) {
      shown = Math.floor(job.done / 100);
      const rate = job.done / ((Date.now() - started) / 1000);
      const left = rate ? Math.round((job.total - job.done) / rate / 60) : "?";
      console.log(
        `${job.done} of ${job.total} · errors ${job.errors.length} · about ${left} min left`,
      );
    }
  }
  console.log(
    `Done: ${job.updated} sound vectors in ${Math.round((Date.now() - started) / 60000)} min.`,
  );
  for (const e of job.errors) console.log("  " + e);
  lib.db.close();
}
