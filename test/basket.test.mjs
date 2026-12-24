import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Library } from "../server/library.mjs";
import { demo } from "../server/demo.mjs";

test("The basket keeps known tracks once, in order, and survives a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "svara-basket-"));
  let lib = new Library(dir);
  for (const track of demo().tracks.slice(0, 4))
    lib.save({ ...track, demo: false });
  const [a, b, c] = lib.library().tracks.map((t) => t.id);
  const change = (value, ids) => lib.mutate({ action: "basket", value, ids });
  assert.deepEqual(lib.library().basket, []);
  change("add", [b, a, "missing", 7, b]);
  change("add", [a, c]);
  assert.deepEqual(lib.library().basket, [b, a, c]);
  lib.db.close();
  lib = new Library(dir);
  assert.deepEqual(lib.library().basket, [b, a, c]);
  change("remove", [a]);
  assert.deepEqual(lib.library().basket, [b, c]);
  // Removing a track from the library takes it out of the basket too.
  lib.mutate({ action: "remove", ids: [b] });
  assert.deepEqual(lib.library().basket, [c]);
  assert.throws(() => change("swap", [a]), /Unknown operation/);
  assert.throws(() => change("add", "x"), /Invalid basket/);
  lib.db.close();
});
