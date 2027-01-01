// Track table layout in every style: one grid for labels and values, no sideways scroll,
// no movement on hover, persistent column choices and the header menu.
// Usage: npm run build && node test/track-table-ui.mjs   (WEBKIT=1 for WebKit)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { Library } from "../server/library.mjs";
import { styles } from "../src/appearance.mjs";
import { seedSampleFixture } from "./sample-fixture.mjs";

const dir = mkdtempSync(join(tmpdir(), "srava-track-table-"));
seedSampleFixture(dir);
{
  const library = new Library(dir);
  library.setting("setupPending", false);
  const [first, second] = library.library().tracks;
  library.save({ ...library.get(first.id), rating: 4, bitrate: 1411 });
  library.save({ ...library.get(second.id), rating: 0, bitrate: 320, bitrateEstimated: true });
  library.db.close();
}
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, PORT: "0", TAAL_HOME: dir, TAAL_REKORDBOX_DISCOVERY: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(6000);
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const rows = page.locator(".table .trackrow");
  // Settings go straight to the service: a page request can be cut off by the reload that follows.
  const change = (payload) => new Promise((resolve, reject) => {
    const request = http.request(url + "/change", { method: "POST", headers: { "X-Taal": "1" } }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode));
    });
    request.on("error", reject);
    request.end(JSON.stringify(payload));
  });
  await page.goto(url);
  await button("Skip for now").click({ timeout: 3000 }).catch(() => {});
  await button("All Tracks").click();
  await rows.first().waitFor();

  // Geometry that must hold in every style and width.
  const measure = () => page.locator(".track-library-table").evaluate((table) => {
    const header = table.querySelector(".thead");
    const row = table.querySelector(".trackrow");
    const columns = (element) => getComputedStyle(element).gridTemplateColumns.split(" ").map(parseFloat);
    const headerColumns = columns(header);
    const rowColumns = columns(row);
    const edges = [...header.children].map((label) => {
      const name = [...label.classList].find((item) => item.startsWith("col-"));
      const selector = { "col-index": ".num", "col-signal": ".col-wave", "col-actions": ".row-actions" }[name] ?? "." + name;
      const cell = row.querySelector(":scope > " + selector);
      if (!cell) return name + " has no cell";
      const a = label.getBoundingClientRect(), b = cell.getBoundingClientRect();
      return Math.abs(a.left - b.left) < .5 && Math.abs(a.right - b.right) < .5 ? true : [name, a.left - b.left, a.right - b.right];
    });
    const numeric = [".col-bpm", ".col-duration", ".col-bitrate"].map((selector) => row.querySelector(selector))
      .filter(Boolean).map((cell) => getComputedStyle(cell).justifyContent + " " + getComputedStyle(cell).fontVariantNumeric);
    return {
      overflow: table.scrollWidth - table.clientWidth,
      sameGrid: headerColumns.length === rowColumns.length &&
        headerColumns.every((size, index) => Math.abs(size - rowColumns[index]) < .25),
      edges: edges.every((edge) => edge === true) || edges,
      numeric: numeric.every((value) => /^(flex-|flow-)?end tabular-nums$/.test(value)) || numeric,
      labels: [...header.querySelectorAll(":scope > :not(.col-actions)")].map((label) => label.textContent.trim()),
    };
  });
  for (const style of Object.keys(styles)) {
    assert.equal(await change({ action: "appearance", value: { style } }), 200);
    await page.reload();
    await rows.first().waitFor();
    for (const width of [1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(50);
      const result = await measure();
      assert.deepEqual({ ...result, labels: undefined },
        { overflow: 0, sameGrid: true, edges: true, numeric: true, labels: undefined },
        style + " at " + width + " px: " + JSON.stringify(result));
      for (const label of ["#", "Title", "BPM", "Key"]) assert.ok(result.labels.includes(label), style + " keeps " + label);
    }
  }
  assert.equal(await change({ action: "appearance", value: { style: "srava" } }), 200);
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.reload();
  await rows.first().waitFor();
  assert.deepEqual((await measure()).labels,
    ["#", "Title", "Waveform", "BPM", "Key", "Duration", "Genre", "Energy", "Rating", "Bitrate"]);

  // Hover shows the checkbox and the actions without moving a cell.
  const row = rows.nth(3);
  const lefts = () => row.locator(":scope > *").evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().left));
  const before = await lefts();
  await row.hover({ position: { x: 400, y: 10 } });
  assert.deepEqual(await lefts(), before);
  assert.equal(await row.locator(".track-checkbox").evaluate((box) => getComputedStyle(box).visibility), "visible");
  assert.equal(await row.getByRole("button", { name: /^Add to set: / }).evaluate((b) => getComputedStyle(b).opacity), "1");

  // Values: unrated is empty, estimated bitrate is marked, numbers use the data face.
  const second = rows.nth(1);
  assert.equal(await second.locator(".track-rating [data-filled]").count(), 0);
  assert.match(await second.locator(".col-bitrate").textContent(), /^≈320$/);
  assert.match(await second.locator(".col-bitrate").getAttribute("title"), /^320 kbps\. Estimated/);

  // The artwork plays the track.
  await rows.first().locator(".track-art").hover();
  await rows.first().getByRole("button", { name: /^Play / }).click();
  await rows.first().getByRole("button", { name: /^Pause / }).waitFor();
  await rows.first().getByRole("button", { name: /^Pause / }).click();

  // Right-click on the header opens the column menu. Hidden columns stay after a reload.
  await page.locator(".table .thead").click({ button: "right", position: { x: 300, y: 18 } });
  const menu = page.getByRole("group", { name: "Optional track columns" });
  await menu.waitFor();
  await menu.getByRole("checkbox", { name: "Genre" }).uncheck();
  await page.keyboard.press("Escape");
  assert.equal(await rows.locator(".col-genre").count(), 0);
  await page.waitForTimeout(300);
  await page.reload();
  await rows.first().waitFor();
  assert.equal(await rows.locator(".col-genre").count(), 0);
  assert.equal((await measure()).edges, true);
  await page.locator(".track-columns summary").click();
  await menu.getByRole("checkbox", { name: "Genre" }).check();
  await page.keyboard.press("Escape");
  await rows.first().locator(".col-genre").waitFor();

  // Checking one row shows every checkbox. # clears the check marks.
  await rows.nth(2).locator(".track-select").click();
  assert.equal(await rows.nth(5).locator(".track-checkbox").evaluate((box) => getComputedStyle(box).visibility), "visible");
  await page.locator(".thead .col-index").click();
  assert.equal(await rows.locator("input:checked").count(), 0);

  // Compact list keeps the same grid with 36 px rows.
  await button("Compact list").click();
  assert.equal(await rows.first().evaluate((element) => element.offsetHeight), 36);
  assert.equal((await measure()).edges, true);
  await button("Table").click();
  assert.equal(await rows.first().evaluate((element) => element.offsetHeight), 52);

  // Other track lists use the same table and status strip.
  await button("Favorites").click();
  await page.locator(".track-library-table .trackrow").first().waitFor();
  assert.equal((await measure()).edges, true);
  await page.getByRole("region", { name: "View status" }).getByText(/tracks?$/).first().waitFor();

  assert.deepEqual(errors, []);
  console.log("Track table checks passed in " + Object.keys(styles).length + " styles.");
} finally {
  await browser?.close();
  server.kill();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
