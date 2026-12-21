import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverRekordboxXml, settingsPaths } from "../server/rekordbox-discovery.mjs";

const collection = (product, entries) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<DJ_PLAYLISTS Version="1.0.0">\n` +
  `  <PRODUCT Name="${product}" Version="7.1.3" Company="AlphaTheta"/>\n` +
  `  <COLLECTION Entries="${entries}"></COLLECTION>\n</DJ_PLAYLISTS>\n`;

function write(path, text, minutesAgo) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  const time = new Date(Date.now() - minutesAgo * 60000);
  utimesSync(path, time, time);
}

test("Finds Rekordbox collection exports in default folders, newest first", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "svara-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const appData = join(home, "AppData", "Roaming");
  const elsewhere = join(home, "Elsewhere", "Club USB.xml");
  write(join(home, "Documents", "rekordbox.xml"), "﻿" + collection("rekordbox", 1368), 5);
  write(join(home, "Music", "rekordbox", "older.xml"), collection("rekordbox", 900), 600);
  write(join(home, "Desktop", "notes.xml"), "<notes/>", 1);
  write(join(home, "Downloads", "svara-set.xml"), collection("Svara", 12), 1);
  write(join(home, "Documents", ".hidden", "skip.xml"), collection("rekordbox", 1), 1);
  write(join(home, "Documents", "a", "b", "c", "too-deep.xml"), collection("rekordbox", 1), 1);
  // Only reachable through the path Rekordbox remembers in its settings.
  write(elsewhere, collection("rekordbox", 42), 60);
  write(
    join(appData, "Pioneer", "rekordbox", "rekordbox3.settings"),
    `<PROPERTIES><VALUE name="ImportedLibraryXml" val="${elsewhere.replaceAll("&", "&amp;")}"/></PROPERTIES>`,
    1,
  );
  const options = { home, platform: "win32", env: { APPDATA: appData } };
  assert.deepEqual(await settingsPaths(options), process.platform === "win32" ? [elsewhere] : []);
  const found = await discoverRekordboxXml(options);
  const names = found.map((x) => x.name);
  assert.deepEqual(
    names,
    process.platform === "win32"
      ? ["rekordbox.xml", "Club USB.xml", "older.xml"]
      : ["rekordbox.xml", "older.xml"],
  );
  assert.equal(found[0].tracks, 1368);
  assert.equal(found[0].product, "rekordbox");
  assert.ok(found[0].modified > found.at(-1).modified);
});

test("Discovery tolerates missing folders and settings", async () => {
  const home = join(tmpdir(), "svara-missing-" + Date.now());
  assert.deepEqual(await discoverRekordboxXml({ home, platform: "darwin", env: {} }), []);
});

test("Mac discovery finds exports in nested music and Rekordbox support folders", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "svara-mac-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  write(join(home, "Music", "DJ", "Exports", "Music export.xml"), collection("rekordbox", 12), 5);
  write(join(home, "Library", "Application Support", "Pioneer", "rekordbox", "Library export.xml"),
    collection("rekordbox", 24), 1);
  const found = await discoverRekordboxXml({ home, platform: "darwin", env: {} });
  assert.deepEqual(found.map(({ name }) => name), ["Library export.xml", "Music export.xml"]);
});
