import { Library } from "./library.mjs";
import { sync } from "./source.mjs";
import { calibrateCollection } from "./energy.mjs";
import { resolve } from "node:path";
const [dir, folder, xml] = process.argv.slice(2);
if (!dir || !folder)
  throw Error(
    "Expected a database directory, audio folder and optional XML file.",
  );
const lib = new Library(resolve(dir));
console.log("Backup", lib.snapshot());
const job = {};
if (process.env.TAAL_CALIBRATE_ONLY === "1") {
  const count = lib.atomic(() => calibrateCollection(lib, resolve(folder)));
  console.log("Calibrated tracks", count);
  lib.db.close();
  process.exit(0);
}
const result = await sync(
  lib,
  { root: resolve(folder), xml: xml ? resolve(xml) : undefined },
  job,
  4,
  (j) =>
    console.log(
      new Date().toISOString(),
      j.done,
      "of",
      j.total,
      "errors",
      j.errors.length,
    ),
);
console.log(
  { ...result, issues: result.issues.length },
  job.errors.slice(0, 5),
);
lib.db.close();
if (job.errors.length) process.exitCode = 1;
