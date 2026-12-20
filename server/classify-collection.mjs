import { default as fs } from "node:fs";
import { classify, available } from "../ml/tagger.mjs";
import { Library } from "./library.mjs";
const [dir] = process.argv.slice(2);
if (!dir || !fs.existsSync(dir + "/library.sqlite"))
  throw Error("Supply the Taalsamhit library directory");
if (!available()) throw Error("Set up the local model. See ml/README.md.");
const lib = new Library(dir);
const tracks = lib
  .library()
  .tracks.filter((t) => t.sourceRoot && !t.demo && !t.ml);
let done = 0,
  failed = 0;
for (const t of tracks) {
  try {
    const ml = await classify(t.path, t.duration);
    lib.save({ ...lib.get(t.id), ml });
  } catch (e) {
    failed++;
    if (failed < 6) console.error(e.message);
  }
  if (++done % 100 === 0 || done === tracks.length)
    console.log(
      "Local audio tags",
      done,
      "of",
      tracks.length,
      "errors",
      failed,
    );
}
lib.db.close();
if (failed) process.exitCode = 1;
