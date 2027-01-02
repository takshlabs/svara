import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { Library } from "../../server/library.mjs";

const album = join(homedir(),
  "Documents", "TKZ-Main", "TKZ-downloads", "ALIX PEREZ - Alix Perez - Sabotage LP");

const source = await stat(album).catch(() => null);
export const albumBlocker = !source?.isDirectory()
  ? "The required Srāva test album folder is unavailable: " + album : false;

export async function importReferenceLibrary(dir, { finishSetup = false } = {}) {
  if (albumBlocker) throw Error(albumBlocker);
  const library = new Library(dir);
  try {
    const review = await library.prepare([{ path: album, role: "music" }]);
    assert.deepEqual(review.errors, []);
    assert.ok(review.entries.length > 0);
    const selection = review.entries.map((_, index) => index);
    library.start({ token: review.token, selection });
    const end = Date.now() + 120_000;
    while (library.job.busy && Date.now() < end) await delay(50);
    assert.equal(library.job.busy, false, "Import must finish");
    assert.deepEqual(library.job.errors, []);
    assert.equal(library.job.done, selection.length);
    if (finishSetup) library.setting("setupPending", false);
    return library.committedPaths().size;
  } finally {
    library.db.close();
  }
}
