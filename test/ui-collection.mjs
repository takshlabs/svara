import { chromium, webkit } from "playwright";
import { cpSync, mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { parseLibrary } from "../server/formats.mjs";
import { readFile } from "node:fs/promises";
import { transitionPlan } from "../src/grid.mjs";

const [dataDir] = process.argv.slice(2);
if (!dataDir) throw Error("Supply the Svara data directory.");
const dest = mkdtempSync(join(tmpdir(), "taal-ui-collection-"));
const source = new DatabaseSync(join(dataDir, "library.sqlite"), {
  readOnly: true,
});
source.prepare("VACUUM INTO ?").run(join(dest, "library.sqlite"));
cpSync(join(dataDir, "covers"), join(dest, "covers"), { recursive: true });
const saved = JSON.parse(
  source.prepare("SELECT v FROM settings WHERE k='collection'").get().v,
);
const fixture = JSON.parse(
  source
    .prepare(
      "SELECT data FROM lists WHERE json_extract(data,'$.origin')='rekordbox' AND json_array_length(data,'$.folders')=0 AND json_array_length(data,'$.chapters[0].ids')>3 LIMIT 1",
    )
    .get().data,
);
source.close();
// This collection has a late drop with a manually chosen early entrance.
const copy = new DatabaseSync(join(dest, "library.sqlite"));
const storedTrack = copy.prepare("SELECT data FROM tracks WHERE id=?");
const latePair = [
  "0f4b9dc0-7a8b-442d-8447-dfbea6df0ce9",
  "77403999-f6e8-44af-83c6-2ace43ca9ac4",
].map((id) => JSON.parse(storedTrack.get(id)?.data || "null"));
if (latePair.every(Boolean)) {
  const pairIds = latePair.map((t) => t.id);
  const set = {
    id: "late-drop-test",
    kind: "set",
    name: "Late drop check",
    chapters: [{ name: "Test", ids: pairIds }],
  };
  copy
    .prepare("INSERT INTO lists VALUES (?,?)")
    .run(set.id, JSON.stringify(set));
  const stored = copy.prepare("SELECT v FROM settings WHERE k='mixes'").get();
  const mixes = JSON.parse(stored?.v || "{}");
  mixes[JSON.stringify(pairIds)] = {
    bars: 8,
    tail: 8,
    sync: true,
    bass: true,
    nudge: 0,
    startB: 32,
  };
  copy
    .prepare("INSERT OR REPLACE INTO settings VALUES ('mixes',?)")
    .run(JSON.stringify(mixes));
}
copy.close();
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, TAAL_HOME: dest, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first();
  await page.getByRole("heading", { name: "All Tracks" }).waitFor();
  await button("Crate Table").click();
  await page.locator(".table.list .trackrow").first().waitFor();
  console.log("Screens", dest);
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [
    [1440, 900],
    [1920, 1080],
    [2560, 1440],
    [1024, 680],
    [940, 598],
    [768, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await page.screenshot({ path: join(dest, "library-" + width + ".png") });
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          ".heading,.trackrow,.top,footer,main,.workspace",
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className || el.tagName),
    );
    assert.deepEqual(overflow, [], width + " overflow");
    if (width === 2560)
      assert.ok(await page.locator(".thead .col-db").isVisible());
    if (width === 1920)
      assert.ok(await page.locator(".thead .col-dance").isVisible());
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("Compact list").click();
  await page.reload();
  await page.locator(".dense .trackrow").first().waitFor();
  const table = page.locator(".table");
  await table.evaluate((el) => (el.scrollTop = 6400));
  await page.waitForFunction(
    () => Number(document.querySelector(".num").innerText) > 100,
  );
  const favorite = page
    .locator(".trackrow")
    .nth(7)
    .locator("button[aria-label*=favorites]");
  const action = await favorite.getAttribute("aria-label");
  await favorite.click();
  await page.waitForFunction(
    (previous) =>
      document
        .querySelectorAll(".trackrow")[7]
        .querySelector("button[aria-label*=favorites]")
        .getAttribute("aria-label") !== previous,
    action,
  );
  assert.ok(await table.evaluate((el) => el.scrollTop > 6000));
  await page.locator(".trackrow .num").nth(7).click();
  await page
    .locator(".trackrow .num")
    .nth(12)
    .click({ modifiers: ["Shift"] });
  await page.getByRole("toolbar", { name: "Selected tracks" }).getByText("6 selected").waitFor();
  await button("Clear selection (Esc)").click();
  await button("Vinyl Grid").click();
  await page.screenshot({ path: join(dest, "covers.png") });
  await button("Crate Table").click();
  await page.locator(".quick-match .mini").first().click();
  await page.waitForFunction(
    () =>
      document.querySelector(".transition-lanes-inner > svg path")?.getAttribute("d").length > 100,
  );
  await button("Play crossfade").click();
  await page.waitForFunction(
    () => document.querySelector("dialog .transition-seek").valueAsNumber > 0.1,
  );
  await button("Jump to target").click();
  await page.screenshot({ path: join(dest, "transition.png") });
  await button("Pause preview").click();
  await button("Close").click();
  await page.locator(".trackrow .col-signal").nth(1).click();
  await page.waitForFunction(
    () =>
      document.querySelector("audio").currentTime > 10 &&
      !document.querySelector("audio").paused,
  );
  await button("Pause").click();
  await button("Sources").click();
  await page.getByRole("heading", { name: "Rekordbox snapshot" }).waitFor();
  await page
    .getByText(saved.total.toLocaleString(), { exact: true })
    .first()
    .waitFor();
  await page.screenshot({ path: join(dest, "sources.png") });
  await button("Scatter Map").click();
  await page.locator(".scatter-canvas canvas").waitFor();
  await page.waitForFunction(
    () => document.querySelector(".scatter-canvas canvas").height > 400,
  );
  await page.screenshot({ path: join(dest, "scatter.png") });
  await button("Find transitions for this track").click();
  await page.locator(".graph-node").nth(7).waitFor();
  await page.screenshot({ path: join(dest, "graph.png") });
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.waitForFunction(() => {
    const p = document.querySelector(".graph-canvas").getBoundingClientRect();
    const a = document.querySelector(".graph-anchor").getBoundingClientRect();
    return (
      Math.abs(a.x + a.width / 2 - (p.x + p.width / 2)) < 1 &&
      Math.abs(a.y + a.height / 2 - (p.y + p.height / 2)) < 1
    );
  });
  await page.screenshot({ path: join(dest, "graph-compact.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("Sources").click();
  await button("Rescan folder").click();
  await page
    .getByRole("status")
    .filter({ hasText: "0 tracks imported" })
    .waitFor({ timeout: 25000 });
  await page.locator(".source-folder").first().click();
  await page.locator(".trackrow").first().waitFor();
  await button("Play").click();
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 0.1,
  );
  await button("Pause").click();
  await page
    .locator(".rekordbox-nav button")
    .filter({ has: page.getByText(fixture.name, { exact: true }) })
    .click();
  await page.getByRole("heading", { name: fixture.name }).waitFor();
  await button("Export").click();
  const downloading = page.waitForEvent("download");
  await button("Rekordbox XML · Grids and cues").click();
  const download = await downloading;
  const parsed = parseLibrary(
    download.suggestedFilename(),
    await readFile(await download.path()),
  );
  assert.equal(parsed.lists[0].paths.length, fixture.chapters[0].ids.length);
  await page.screenshot({ path: join(dest, "playlist.png") });
  if (latePair.every(Boolean)) {
    await button("Late drop check").click();
    await button("Preview transition to Echoes 2").click();
    const plan = transitionPlan(...latePair, { startB: 32 });
    assert.ok(plan.skip && plan.canSync);
    await page.getByText(/B skips/).waitFor();
    await page.waitForFunction(
      () =>
        document.querySelector(".transition-lanes-inner > svg path")?.getAttribute("d").length >
        100,
    );
    for (const [width, height] of [
      [940, 598],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(
        (narrow) =>
          document.querySelector(".shell").classList.contains("narrow") ===
          narrow,
        width < 980,
      );
      assert.ok(await button("Play crossfade").isVisible());
      assert.ok(await button("Jump to target").isVisible());
      const syncTop = await page.getByLabel("Beat sync").boundingBox();
      const controlsTop = await button("Play crossfade").boundingBox();
      assert.ok(syncTop.y + syncTop.height < controlsTop.y);
      const { dialogWidth, innerWidth } = await page
        .locator("dialog")
        .evaluate((el) => ({
          dialogWidth: el.scrollWidth,
          innerWidth: el.clientWidth,
        }));
      assert.ok(dialogWidth <= innerWidth + 2);
      await page.screenshot({
        path: join(dest, "late-drop-" + width + ".png"),
      });
    }
    await button("Jump to target").click();
    await button("Resume preview").click();
    await page.waitForFunction(
      (t) => document.querySelector("dialog .transition-seek")?.valueAsNumber > t,
      plan.lead + plan.dropAt + 0.25,
      { timeout: 12000 },
    );
    await button("Pause preview").click();
    await button("Close").click();
  }
  assert.deepEqual(errors, []);
  console.log(
    "Linked collection UI passed",
    process.env.WEBKIT ? "WebKit" : "Chromium",
    dest,
  );
} finally {
  await browser?.close();
  server.kill();
}
