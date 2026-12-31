import assert from "node:assert/strict";
import { mkdtemp, mkdir, copyFile, rename, rm, stat, writeFile, utimes } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { Library } from "../server/library.mjs";
import { trackPathKey } from "../server/formats.mjs";
import { albumBlocker, importReferenceLibrary } from "./helpers/reference-library.mjs";

test("source sync adds local tracks and applies XML changes only when enabled", {
  skip: process.env.CI ? albumBlocker : false,
  timeout: 60_000,
}, async () => {
  const home = await mkdtemp(join(tmpdir(), "srava-source-sync-"));
  let library;
  try {
    const data = join(home, "library");
    assert.equal(await importReferenceLibrary(data, { finishSetup: true }), 3);
    library = new Library(data);
    const tracks = library.library().tracks;
    const folder = join(home, "Incoming");
    await mkdir(folder);
    const first = join(folder, "First.flac");
    const second = join(folder, "Second.flac");
    async function finish() {
      while (library.job.busy) await delay(30);
      assert.deepEqual(library.job.errors, []);
    }
    async function apply(review) {
      assert.deepEqual(review.errors, []);
      library.start({ token: review.token,
        selection: review.entries.map((_, index) => index),
        playlists: review.lists.map((_, index) => index) });
      await finish();
    }
    const ignored = join(folder, "Ignored.flac");
    await copyFile(tracks[0].path, first);
    await copyFile(tracks[2].path, ignored);
    const initial = await library.prepare([{ path: folder, role: "music" }]);
    library.start({ token: initial.token, selection: [initial.entries.findIndex(({ path }) => path === first)] });
    await finish();
    await copyFile(tracks[1].path, second);
    const source = library.sourceSync().folders.find(({ path }) => path === folder);
    assert.equal(source.auto, false);
    assert.equal(await library.scanSources(), null);
    assert.equal(library.committedPaths().has(trackPathKey(second)), false);
    assert.deepEqual((await library.reviewSource(source.id)).entries.filter(({ old }) => !old).map(({ path }) => path).sort(), [ignored, second].sort());
    library.setSourceSync({ id: source.id, enabled: true });
    assert.equal((await library.scanSources()).automatic, true);
    await finish();
    const priorId = library.committedPaths().get(trackPathKey(first));
    const newId = library.committedPaths().get(trackPathKey(second));
    assert.ok(newId);
    assert.equal(library.committedPaths().has(trackPathKey(ignored)), false);
    assert.equal(await library.scanSources(), null);
    await rename(folder, join(home, "Disconnected"));
    library.setSourceSync({ id: source.id, enabled: true });
    assert.equal(await library.scanSources(), null);
    assert.ok(library.sourceSync().error);
    assert.equal(library.committedPaths().get(trackPathKey(first)), priorId);
    library.setSourceSync({ id: source.id, enabled: false });

    const xml = join(home, "rekordbox.xml");
    const file = tracks[2].path;
    const bytes = (await stat(file)).size;
    async function exportXml(bpm, offset) {
      const location = pathToFileURL(file).href.replaceAll("&", "&amp;");
      await writeFile(xml, `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0"><PRODUCT Name="rekordbox" Version="7.1.3" Company="AlphaTheta"/>
<COLLECTION Entries="1"><TRACK TrackID="1" Name="Opener" Location="${location}" AverageBpm="${bpm}" Size="${bytes}"/></COLLECTION>
<PLAYLISTS><NODE Type="0" Name="ROOT"><NODE Type="1" Name="Warm up" KeyType="0"><TRACK Key="1"/></NODE></NODE></PLAYLISTS>
</DJ_PLAYLISTS>`);
      const modified = new Date(Date.now() + offset);
      await utimes(xml, modified, modified);
    }
    await exportXml(124, -10000);
    await apply(await library.prepare([{ path: xml, role: "xml" }]));
    await exportXml(127, 0);
    assert.equal((await library.rekordboxStatus()).changed, true);
    assert.equal(await library.scanSources(), null);
    assert.equal(library.get(tracks[2].id).bpm, 124);
    library.setSourceSync({ id: "rekordbox", enabled: true });
    assert.equal((await library.scanSources()).automatic, true);
    await finish();
    assert.equal(library.get(tracks[2].id).bpm, 127);
    assert.equal((await library.rekordboxStatus()).changed, false);
    assert.equal(library.library().lists.filter((list) => list.name === "Warm up").length, 1);
  } finally {
    library?.db.close();
    await rm(home, { force: true, recursive: true });
  }
});
