// Run after npm run build. The album and all test data stay outside the repository.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium, webkit } from "playwright";
import { Library } from "../server/library.mjs";
import { demo } from "../server/demo.mjs";
import { importReferenceLibrary } from "./helpers/reference-library.mjs";

const home = await mkdtemp(join(tmpdir(), "srava-set-search-"));
let browser, app;
try {
  await importReferenceLibrary(home, { finishSetup: true });
  const library = new Library(home);
  const [first, second, third] = library.library().tracks;
  const name = "Late set";
  library.saveList({
    id: "set-search",
    name,
    kind: "set",
    chapters: [
      { name: "Opening", ids: [first.id, second.id], target: 0 },
      { name: "Peak", ids: [], target: 0 },
    ],
  });
  // Extra library rows exercise pagination. Use the imported audio for previews.
  const samples = demo().tracks;
  for (let i = 0; i < 50; i++) {
    const t = samples[i % samples.length];
    library.save({
      ...t,
      id: "page-" + i,
      demo: false,
      path: join(home, i + ".wav"),
      title: t.title + " " + i,
      artist: "Test library",
    });
  }
  if (process.env.REVIEW_THEME) library.setting("appearance", { style: process.env.REVIEW_THEME });
  library.db.close();
  app = spawn(process.execPath, ["server/main.mjs"], {
    env: { ...process.env, PORT: "0", TAAL_HOME: home, TAAL_REKORDBOX_DISCOVERY: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const url = String((await once(app.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 1462, height: 960 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  page.setDefaultTimeout(5500);
  const button = (name, root = page) => root.getByRole("button", { name, exact: true }).first();
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  const shot = async (name) => {
    if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, name + ".png") });
  };
  await page.goto(url);
  await button(name).click();
  const finder = page.locator(".set-editor .track-picker");
  const input = finder.getByRole("searchbox");
  const rows = finder.locator(".set-pick");
  const list = finder.locator(".pick-list");
  const after = finder.getByRole("combobox", { name: "Insert after" });
  const sequence = page.locator(".sequence .mini");
  await input.waitFor();
  assert.equal(await page.locator(".inspector").count(), 0);
  await shot("01-finder");
  await input.fill(third.title);
  await input.press("ArrowDown");
  assert.ok(await button("Play " + third.title, finder).evaluate((el) => el === document.activeElement));
  await page.keyboard.press("ArrowUp");
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  await button("Preview transition to " + third.title, finder).waitFor();
  await sequence.first().locator(".names").click();
  assert.ok((await after.innerText()).includes(second.title));
  await input.press("Escape");
  assert.equal(await input.inputValue(), third.title);
  await button("Put " + third.title + " in basket", finder).click();
  await button("Take " + third.title + " out of basket", finder).click();
  await button("Undo", page.locator(".toast")).click();
  await button("Take " + third.title + " out of basket", finder).waitFor();
  await button("Preview transition to " + third.title, finder).click();
  const preview = page.getByRole("dialog", { name: "Transition preview" });
  await preview.waitFor();
  await preview.locator(".rendering").waitFor({ state: "hidden", timeout: 30000 });
  await preview.locator("button.primary:enabled").waitFor();
  await preview.locator(".mix-wave svg").first().waitFor();
  assert.equal(await preview.getByText("Preparing audio…").count(), 0);
  await shot("02-preview");
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  assert.equal(await input.inputValue(), third.title);
  assert.equal(await finder.locator("[data-marked]").count(), 1);
  await shot("03-return");
  await button("Clear track search").click();
  await input.fill("Test library");
  await finder.getByRole("combobox", { name: "Sort tracks to add" }).click();
  await page.getByRole("option", { name: "Artist A–Z" }).click();
  await button("Show more tracks", finder).click();
  assert.equal(await rows.count(), 50);
  await rows.nth(37).scrollIntoViewIfNeeded();
  const scroll = () => list.evaluate((el) => el.scrollTop);
  const top = await scroll();
  assert.ok(top > 0);
  async function checkPosition() {
    await input.waitFor();
    assert.equal(await input.inputValue(), "Test library");
    assert.equal(await rows.count(), 50);
    assert.equal(await scroll(), top);
    assert.ok((await after.innerText()).includes(second.title));
  }
  await button("Same key").click();
  await button("Previous search").click();
  await checkPosition();
  await button("Favorites only").click();
  await button("Previous search").click();
  await checkPosition();
  await button("Track picker filters").click();
  await page.getByLabel("Min BPM").fill("110");
  await button("Apply filters").click();
  await button("Remove Min BPM 110").waitFor();
  await button("Previous search").click();
  await checkPosition();
  await button("Show basket tracks").click();
  await button("Back to results").click();
  await checkPosition();
  await button("Close track search").click();
  await button("Add tracks").click();
  await checkPosition();
  await button("Show details").click();
  await page.locator(".inspector").waitFor();
  assert.equal(await finder.count(), 0);
  await button("Return to track search").click();
  await checkPosition();
  await button("Close track search").click();
  await page.keyboard.press("Control+k");
  await checkPosition();
  await tab("All Tracks").click();
  await tab(name).click();
  await checkPosition();
  await button("Close " + name + " tab").click();
  await button(name).click();
  await checkPosition();
  await button("Peak · 0").click();
  await button("Previous search").click();
  await checkPosition();
  await after.click();
  await page.getByRole("option", { name: "1. " + first.title }).click();
  await button("Previous search").click();
  await checkPosition();
  await button("Next search").click();
  assert.ok((await after.innerText()).includes(first.title));
  await input.fill(third.title);
  await button("Add " + third.title, finder).click();
  await sequence.nth(2).waitFor();
  assert.deepEqual(await sequence.locator(".names strong").allTextContents(), [
    first.title,
    third.title,
    second.title,
  ]);
  assert.equal(await input.inputValue(), third.title);
  await button("Previous search").click();
  assert.ok((await after.innerText()).includes(first.title));
  await button("Clear track search").click();
  for (const width of [1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await shot("width-" + width);
    assert.ok(await finder.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(
      await finder.locator(".pick-header").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "Header overflow at " + width,
    );
    assert.ok(await list.evaluate((el) => el.clientHeight > 60 && el.scrollWidth <= el.clientWidth + 1));
  }
  await button("Set", finder).click();
  await sequence.first().waitFor();
  await button("Find tracks").click();
  await input.waitFor();
  assert.deepEqual(errors, []);
  console.log("Set search passed");
} finally {
  await browser?.close();
  if (app && app.exitCode == null) {
    app.kill();
    await once(app, "exit");
  }
  await rm(home, { recursive: true, force: true });
}
