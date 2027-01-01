// Native-style browser gestures with the reference album in a disposable library.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium, webkit } from "playwright";
import { Library } from "../server/library.mjs";
import { importReferenceLibrary } from "./helpers/reference-library.mjs";

const home = await mkdtemp(join(tmpdir(), "srava-workspace-review-"));
let browser, app;
try {
  assert.equal(await importReferenceLibrary(home, { finishSetup: true }), 3);
  const library = new Library(home);
  const ids = library.library().tracks.map(track => track.id);
  assert.ok(library.get(ids[0]).bitrate > 0, "New imports keep their measured bitrate");
  // Exercise an older import with no stored bitrate or file size.
  library.save({ ...library.get(ids[0]), tempoVariable: true, beatGrid: undefined,
    bitrate: undefined, bitrateEstimated: undefined, sidSize: undefined });
  library.saveList({ id: "linked-track-table", name: "Linked track table", kind: "playlist", origin: "rekordbox",
    chapters: [{ name: "Tracks", ids, target: 0 }] });
  library.saveList({
    id: "drag-playlist", name: "Drag test playlist", kind: "playlist",
    chapters: [{ name: "Tracks", ids, target: 0 }],
  });
  if (process.env.REVIEW_THEME) library.setting("appearance", { style: process.env.REVIEW_THEME });
  library.db.close();
  app = spawn(process.execPath, ["server/main.mjs"], {
    env: { ...process.env, PORT: "0", TAAL_HOME: home, TAAL_REKORDBOX_DISCOVERY: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const url = String((await once(app.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const shot = async (name) => {
    if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, name + ".png") });
  };
  await page.goto(url);
  await button("Drag test playlist").click();
  const sequence = page.locator(".sequence > .mini");
  await sequence.last().waitFor();
  const firstTitle = await sequence.first().locator(".names strong").textContent();
  const saved = page.waitForResponse(response => response.url() === url + "/change");
  await sequence.first().locator(".reorder-grip").dragTo(sequence.last());
  assert.equal((await saved).status(), 200);
  await sequence.last().getByText(firstTitle, { exact: true }).waitFor();
  assert.equal(await sequence.count(), 3);
  await page.getByRole("status", { name: "View status" }).getByText("Playlist", { exact: true }).waitFor();
  await page.reload();
  await button("Drag test playlist").click();
  await sequence.last().getByText(firstTitle, { exact: true }).waitFor();

  // The click alternative for touch and keyboard uses the same persisted order.
  await sequence.last().getByRole("button", { name: "Move up", exact: true }).click();
  await sequence.nth(1).getByText(firstTitle, { exact: true }).waitFor();

  if (!process.env.WEBKIT) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 820 }, hasTouch: true });
    try {
      const touchPage = await context.newPage();
      await touchPage.goto(url);
      await touchPage.getByRole("button", { name: "Drag test playlist", exact: true }).tap();
      const touchRows = touchPage.locator(".sequence > .mini");
      const grip = touchRows.nth(1).locator(".reorder-grip");
      const last = touchRows.last();
      await grip.waitFor();
      await last.waitFor();
      const source = await grip.boundingBox();
      const target = await last.boundingBox();
      const start = { x: Math.round(source.x + source.width / 2), y: Math.round(source.y + source.height / 2) };
      const end = { x: start.x, y: Math.round(target.y + target.height / 2) };
      const cdp = await context.newCDPSession(touchPage);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await last.getByText(firstTitle, { exact: true }).waitFor();
    } finally {
      await context.close();
    }
  }

  await button("All Tracks").click();
  const rows = page.locator(".table .trackrow");
  await rows.first().waitFor();
  async function checkColumns() {
    const header = page.locator(".table .thead");
    assert.deepEqual((await header.locator(":scope > *").allTextContents()).map((text) => text.trim()),
      ["#", "Track", "Title", "Waveform", "BPM", "Key", "Duration", "Genre", "Energy", "Rating", "Bitrate"]);
    assert.equal(await rows.first().locator(".col-track > img").count(), 1);
    assert.equal(await rows.first().locator(".col-title .names strong").count(), 1);
    const cells = await rows.first().locator(":scope > *").evaluateAll((items) =>
      items.map((item) => item.getBoundingClientRect().left));
    assert.ok(cells.every((x, index) => index === 0 || x > cells[index - 1]), "The data cells follow the header order");
  }
  await checkColumns();
  const oldTrack = page.locator('.table .trackrow[data-track-id="' + ids[0] + '"]');
  await oldTrack.locator(".col-bitrate[title='Estimated from file size and duration']").getByText(/kbps/).waitFor();
  assert.equal(await oldTrack.locator(".track-rating [data-star]").count(), 5);
  const rating = oldTrack.getByRole("slider", { name: /^Rating for / });
  await rating.locator("[data-star='4']").click();
  await oldTrack.locator(".track-rating[aria-valuenow='4']").waitFor();
  await rating.press("ArrowRight");
  await oldTrack.locator(".track-rating[aria-valuenow='5']").waitFor();
  await button("Rating").click();
  await button("Rating").click();
  await page.waitForFunction(id => document.querySelector(".table .trackrow")?.dataset.trackId === id, ids[0]);
  await page.reload();
  await oldTrack.locator(".track-rating[aria-valuenow='5']").waitFor();
  await page.locator('nav button[data-list-id="linked-track-table"]').click();
  await rows.first().waitFor();
  await checkColumns();
  await button("All Tracks").click();
  await rows.nth(2).waitFor();
  await button("Split").click();
  await checkColumns();
  await shot("Srava-Track-Table");
  const status = page.getByRole("region", { name: "View status" });
  await status.getByText("FLAC 100%", { exact: true }).waitFor();
  const noGrid = status.getByRole("button", { name: /no grid · Inspect/ });
  await noGrid.click();
  await page.locator('.table .trackrow[data-track-id="' + ids[0] + '"]').waitFor();
  await status.getByRole("button", { name: /no grid · Show all/ }).click();
  await rows.nth(2).waitFor();
  await rows.first().locator(".names").click();
  const inspector = page.getByRole("complementary", { name: "Track details" });
  if (!(await inspector.isVisible())) await button("Show details").click();
  await inspector.getByRole("region", { name: "Mix next tracks" }).waitFor();
  const artwork = await inspector.locator(".hero-identity .inspector-artwork").boundingBox();
  const identity = await inspector.locator(".hero-copy").boundingBox();
  assert.ok(artwork.x + artwork.width <= identity.x);
  assert.ok(Math.abs(artwork.y - identity.y) < 3);
  await shot("Srava-Inspector-Overview");
  await inspector.getByRole("button", { name: "Matches", exact: true }).click();
  const rules = inspector.getByRole("button", { name: "Standard", exact: true });
  await rules.waitFor();
  assert.equal(await rules.getAttribute("aria-pressed"), "true");
  assert.notEqual(...await rules.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.color, style.backgroundColor];
  }), "The selected rule label must remain readable");
  assert.equal(await inspector.locator(".candidate").count(), 2);
  await button("Edit sets").click();
  const editor = inspector.getByRole("region", { name: "Track sets and playlists" });
  const member = editor.getByRole("button", { name: "Drag test playlist", exact: true });
  assert.equal(await member.getAttribute("aria-pressed"), "true");
  await member.click();
  await member.and(editor.locator('[aria-pressed="false"]')).waitFor();
  await member.click();
  await member.and(editor.locator('[aria-pressed="true"]')).waitFor();
  await editor.getByRole("textbox", { name: "New set name", exact: true }).fill("Review set");
  await editor.getByRole("button", { name: "Create", exact: true }).click();
  const created = editor.getByRole("button", { name: "Review set", exact: true });
  await created.waitFor();
  assert.equal(await created.getAttribute("aria-pressed"), "true");
  await shot("Srava-Inspector-Set-Editor");
  await created.press("Escape");
  await editor.waitFor({ state: "hidden" });

  const orderedNames = await rows.locator(".names strong").allTextContents();
  await inspector.getByRole("button", { name: "Queue " + orderedNames[2] + " next", exact: true }).click();
  await button("Queue").click();
  const queued = page.locator(".queue-list .names strong");
  await queued.nth(1).waitFor();
  assert.deepEqual(await queued.allTextContents(), [orderedNames[2], orderedNames[1]]);
  await button("Queue").click();
  await shot("Srava-Inspector-Matches");
  await page.setViewportSize({ width: 360, height: 800 });
  await page.locator(".shell.narrow").waitFor();
  assert.ok(await page.locator(".table").evaluate(el => {
    el.scrollLeft = el.scrollWidth;
    return el.scrollLeft > 0;
  }), "The narrow table scrolls to reveal the final columns");
  await button("Split").click();
  await inspector.getByRole("button", { name: "Matches", exact: true }).click();
  await page.waitForFunction(() => {
    const el = document.querySelector("#track-details");
    if (!el) return false;
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + 12, box.top + 18);
    return box.left >= 0 && box.right <= innerWidth + 1 && el.contains(top);
  });
  assert.ok(await inspector.locator(".details").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await shot("Srava-Inspector-Matches-Narrow");
  await page.setViewportSize({ width: 1440, height: 900 });
  if (await inspector.isVisible()) await inspector.getByRole("button", { name: "Close details" }).click();
  await rows.first().locator(".names").dragTo(button("Favorites"));
  assert.equal(await page.locator("html").getAttribute("data-drag"), null);
  await button("Favorites").click();
  await page.getByRole("status", { name: "View status" }).getByText("Favorites", { exact: true }).waitFor();

  await button("Track Graph").click();
  const graph = page.locator(".graph-explorer");
  await graph.waitFor();
  assert.deepEqual(await graph.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    const main = el.querySelector(".explore-main").getBoundingClientRect();
    const rail = el.querySelector(".explore-rail").getBoundingClientRect();
    return [main.left - bounds.left, main.top - bounds.top, bounds.right - rail.right]
      .map(Math.round);
  }), [12, 12, 12]);
  await page.getByRole("status", { name: "View status" }).getByText("Track pool", { exact: true }).waitFor();
  await page.getByTitle("Open library sources", { exact: true }).click();
  const sources = page.getByRole("region", { name: "Local music folders" });
  await sources.getByText("ALIX PEREZ - Alix Perez - Sabotage LP", { exact: true }).waitFor();
  const setting = sources.getByRole("checkbox", { name: /Auto-import new tracks from/ });
  assert.equal(await setting.isChecked(), false);
  await setting.click();
  await page.getByText(/Last automatic check/).waitFor();
  await page.reload();
  await page.getByTitle("Open library sources", { exact: true }).click();
  await setting.waitFor();
  assert.equal(await setting.isChecked(), true);
  await shot("sources");
  assert.deepEqual(errors, []);
  console.log(browser.browserType().name() + ": playlist reorder, drag destinations, responsive inspector, view status, Sources, and graph inset passed.");
} finally {
  await browser?.close();
  if (app && app.exitCode === null) {
    app.kill();
    await once(app, "exit");
  }
  await rm(home, { recursive: true, force: true });
}
