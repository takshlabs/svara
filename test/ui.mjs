import { chromium, webkit } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { demo, render } from "../server/demo.mjs";
import { seedSampleFixture } from "./sample-fixture.mjs";
const temp = mkdtempSync(join(tmpdir(), "taal-ui-"));
seedSampleFixture(temp);
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, TAAL_HOME: temp, PORT: "0", TAAL_REKORDBOX_DISCOVERY: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
console.log(temp);
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: process.env.REDUCED_MOTION ? "reduce" : "no-preference",
  });
  const errors = [];
  page.on("response", async (r) => {
    if (r.status() >= 400) console.log(r.url(), await r.text().catch(() => ""));
  });
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log(msg.text());
  });
  page.setDefaultTimeout(5000);
  await page.goto(url);
  const btn = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  const choose = async (name, option) => {
    await page.getByRole("combobox", { name, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  await page.getByRole("heading", { name: "Get started" }).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-style"), "srava");
  await btn("Skip for now");
  await page.locator(".table.list .trackrow").first().waitFor();
  await btn("Vinyl Grid");
  const modal = page.locator("dialog");
  const firstCover = page.locator(".cover-art").first();
  await page.waitForFunction(() => {
    const cover = document.querySelector(".cover-art img");
    return cover?.naturalWidth > 0;
  });
  const loadedFonts = await page.evaluate(async () =>
    Promise.all(["Outfit", "Geist Mono"].map(async name =>
      (await document.fonts.load(`13px "${name}"`)).some(face => face.status === "loaded"))),
  );
  assert.ok(loadedFonts.every(Boolean), "Srāva fonts must load from the local server");
  const waitForDock = () =>
    page.waitForFunction(() => {
      const panel = document.querySelector(".inspector");
      return (
        panel &&
        getComputedStyle(panel).opacity === "1" &&
        panel.getBoundingClientRect().right === innerWidth - parseFloat(getComputedStyle(document.querySelector(".shell")).paddingRight)
      );
    });
  await waitForDock();
  await page.screenshot({
    path: join(temp, "vinyl.png"),
    animations: "disabled",
  });
  const inspector = page.locator(".inspector");
  const workspaceWidth = () =>
    page.locator(".workspace").evaluate((el) => el.clientWidth);
  const docked = await workspaceWidth();
  await btn("Close details");
  await inspector.waitFor({ state: "detached" });
  assert.ok((await workspaceWidth()) > docked);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => document.activeElement.id === "track-details",
  );
  await page.waitForFunction(
    (width) => document.querySelector(".workspace").clientWidth === width,
    docked,
  );
  const toggleDetails = page.getByRole("button", {
    name: "Toggle track details",
  });
  await toggleDetails.click();
  await toggleDetails.click();
  await waitForDock();
  assert.equal(await inspector.count(), 1);
  for (const [width, columns] of [
    [1920, 4],
    [1440, 3],
    [390, 1],
    [320, 1],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction((expectedColumns) => {
      const covers = [...document.querySelectorAll(".cover-art")];
      const [first, ...rest] = covers.map((cover) =>
        cover.getBoundingClientRect(),
      );
      const firstTrack = document.querySelector(".cover-tile");
      const title = document.querySelector(".heading h1 > span");
      return (
        first &&
        title.clientWidth >= title.scrollWidth &&
        1 + rest.filter((cover) => cover.top === first.top).length ===
          expectedColumns &&
        Math.abs(first.width - first.height) < 1 &&
        getComputedStyle(covers[0]).borderRadius === "50%" &&
        covers.every(
          (cover) => cover.getBoundingClientRect().right <= innerWidth,
        ) &&
        firstTrack.querySelector(".vinyl-signal").getBoundingClientRect()
          .width > 30 &&
        firstTrack.querySelector(".cover-meta").scrollWidth <=
          firstTrack.querySelector(".cover-meta").clientWidth
      );
    }, columns);
    if (width === 390) {
      await inspector.waitFor({ state: "detached" });
      await page.screenshot({ path: join(temp, "mobile.png") });
      const before = await workspaceWidth();
      await btn("Show details");
      await page.waitForFunction(
        () =>
          document.querySelector(".inspector")?.getBoundingClientRect().right <=
          innerWidth + 0.1,
      );
      assert.equal(await workspaceWidth(), before);
      await btn("Close details");
      await inspector.waitFor({ state: "detached" });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await firstCover.click();
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 0,
  );
  await btn("Pause");
  const vinylSignal = page.locator(".vinyl-signal").first();
  const signal = await vinylSignal.boundingBox();
  await vinylSignal.click({
    position: { x: signal.width / 2, y: signal.height / 2 },
  });
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 100,
  );
  await btn("Pause");
  await btn("Crate Table");
  await page.waitForSelector(".table.list .trackrow");
  assert.equal(
    await page.locator(".trackrow .col-cues").first().textContent(),
    "4",
  );
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(temp, "screen.png") });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: join(temp, "compact.png") });
  await btn("Play");
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 0,
  );
  await btn("Pause");
  await btn("Cues");
  await btn("Add cue");
  await page.waitForFunction(
    () => document.querySelectorAll(".cue").length === 5,
  );
  await page
    .locator(".cue")
    .last()
    .getByRole("button", { name: "Edit cue" })
    .click();
  await modal.locator("input[name=name]").fill("Check loop");
  await modal.locator("input[name=time]").fill("12");
  await modal.locator("input[name=end]").fill("16");
  await choose("Rekordbox slot", "Hot cue F");
  await btn("Save cue");
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".cue input")].some(
      (el) => el.value === "Check loop",
    ),
  );
  await btn("Overview");
  const fav = page
    .locator(".inspector")
    .getByRole("button", { name: "Add to favorites" });
  await fav.click();
  await page
    .locator(".inspector")
    .getByRole("button", { name: "Remove from favorites" })
    .waitFor();
  await btn("Edit track");
  await modal.locator("input[name=notes]").fill("Start on beat one");
  await btn("Save changes");
  await page.getByText("Start on beat one").waitFor();
  await btn("Smart Sort");
  await btn("Rise, peak and release");
  await btn("Reset order");
  await page.getByText("Auto Groups", { exact: true }).first().click();
  await page.waitForSelector("details");
  await page.getByText("All Tracks", { exact: true }).first().click();
  await btn("Filters");
  await page.locator("input[name=minBpm]").fill("130");
  await btn("Apply filters");
  await page.waitForFunction(
    () => document.querySelectorAll(".trackrow").length === 3,
  );
  await page.getByText("Scatter Map", { exact: true }).first().click();
  const scatter = page.locator(".scatter-canvas canvas");
  await scatter.waitFor();
  await page.waitForFunction(
    () => document.querySelector(".scatter-canvas canvas").height > 400,
  );
  await choose("X axis", "Duration");
  await choose("X axis", "Tempo");
  await page.getByRole("button", { name: "Points", exact: true }).click();
  await page.getByRole("button", { name: "Density", exact: true }).click();
  const tempoZone = page.getByRole("button", { name: "120–130 BPM", exact: true });
  await tempoZone.click();
  assert.equal(await tempoZone.getAttribute("aria-pressed"), "true");
  await scatter.hover({ position: { x: 120, y: 80 } });
  await page.locator(".map-crosshair").waitFor();
  assert.match(await page.locator(".map-tooltip strong").innerText(), /BPM · Energy [\d.]+ · \d+ tracks?/);
  await tempoZone.click();
  assert.equal(await tempoZone.getAttribute("aria-pressed"), "false");
  const plot = await scatter.boundingBox();
  await page.mouse.move(plot.x + 58, plot.y + 32);
  await page.mouse.down();
  await page.mouse.move(plot.x + plot.width - 25, plot.y + plot.height - 54, {
    steps: 10,
  });
  await page.mouse.up();
  await page.getByRole("heading", { name: /\d+ selected/ }).waitFor();
  const mapExport = page.waitForEvent("download");
  await btn("Export map selection");
  await btn("CSV · Track metadata");
  assert.equal(
    (await mapExport).suggestedFilename(),
    "Scatter Map selection.csv",
  );
  await btn("Add selected map tracks");
  await modal.getByRole("button", { name: "Warm Up", exact: true }).click();
  await btn("Zoom to selection");
  await btn("Clear map selection");
  await btn("Reset map");
  await page.screenshot({ path: join(temp, "scatter.png") });
  await btn("Track Graph");
  await page.locator(".graph-node").first().waitFor();
  assert.match(await page.locator(".graph-beam-match").innerText(), /^\d+%$/);
  const graphControls = await page.locator(".graph-actions button").evaluateAll((buttons) =>
    buttons.map((button) => button.getBoundingClientRect().top),
  );
  assert.equal(graphControls.length, 4);
  assert.ok(graphControls.every((top) => top === graphControls[0]));
  await page.screenshot({ path: join(temp, "graph.png") });
  await btn("More matches");
  await page.getByText(/^9–16 of/).waitFor();
  await btn("Previous matches");
  await page.getByText(/^1–8 of/).waitFor();
  const oldAnchor = await page.locator(".graph-anchor-name strong").innerText();
  await page.locator(".graph-node").nth(1).focus();
  await page.keyboard.press("Space");
  await page.locator('.graph-node[aria-pressed="true"]').nth(0).waitFor();
  assert.equal(
    await page.locator(".graph-node").nth(1).getAttribute("aria-pressed"),
    "true",
  );
  await btn("Preview transition");
  await btn("Play crossfade");
  await page.waitForFunction(
    () => document.querySelector("dialog .transition-seek").valueAsNumber > 0,
  );
  await btn("Pause preview");
  await btn("Close");
  await btn("Use selected track as anchor");
  assert.notEqual(
    await page.locator(".graph-anchor-name strong").innerText(),
    oldAnchor,
  );
  await btn("Previous anchor");
  assert.equal(
    await page.locator(".graph-anchor-name strong").innerText(),
    oldAnchor,
  );
  await choose("Compatibility", "Compatible keys");
  await btn("New DJ set");
  await modal.locator("input").fill("Test set");
  await btn("Create");
  await btn("Add Solar Flare");
  await page.waitForSelector(".sequence .mini");
  await btn("Add Tidal Drift");
  await page.locator('button[title="Move up"]:enabled').click();
  await page.waitForFunction(
    () =>
      document.querySelector(".sequence strong").textContent === "Tidal Drift",
  );
  await btn("Preview transition to Solar Flare");
  await modal.locator('summary[aria-label="Track B target presets"]').click();
  await modal.locator("input[name=seconds]").fill("65.5");
  await btn("Set time");
  await btn("Increase b offset");
  await modal.getByRole("group", { name: "Play on presets", exact: true }).getByRole("button", { name: "4 bars", exact: true }).click();
  await btn("Save mix");
  await modal.getByRole("button", { name: "Mix saved", exact: true }).waitFor();
  await btn("Close");
  await page.reload();
  await btn("Test set");
  await btn("Preview transition to Solar Flare");
  await modal.getByRole("button", { name: "Mix saved", exact: true }).waitFor();
  await modal.getByRole("group", { name: "Play on", exact: true }).getByText("4 bars", { exact: true }).waitFor();
  await modal.getByText("+10 ms", { exact: true }).waitFor();
  await btn("Play crossfade");
  await page.waitForFunction(
    () => document.querySelector("dialog .transition-seek").valueAsNumber > 0,
  );
  await btn("Pause preview");
  assert.equal(await modal.locator('.transition-lanes-inner [data-waveform="rgb"]').count(), 2);
  await btn("Jump to target");
  await btn("Resume preview");
  await page.waitForFunction(
    () => document.querySelector("dialog .transition-seek").valueAsNumber > 20,
    undefined,
    { timeout: 8000 },
  );
  await btn("Pause preview");
  const seek = modal.getByRole("slider", { name: "Seek transition" });
  const end = Number(await seek.getAttribute("max"));
  await seek.fill((end - 1.5).toFixed(2));
  await btn("Resume preview");
  await page.waitForFunction(() => {
    const seek = document.querySelector("dialog .transition-seek");
    return seek.valueAsNumber >= Number(seek.max) - 0.01;
  });
  await modal
    .getByRole("button", { name: "Play crossfade", exact: true })
    .waitFor();
  await btn("Reset saved mix");
  await modal.getByText("Save mix").waitFor();
  await btn("Close");
  await btn("Smart Sort");
  await btn("Tempo · slow to fast");
  await btn("Undo");
  await btn("New chapter");
  await modal.locator("input").fill("Peak");
  await btn("Save");
  await page.waitForSelector(".chapters button:nth-of-type(3)");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.screenshot({ path: join(temp, "set.png") });
  const sequence = await page.locator(".sequence").boundingBox(),
    next = await page.locator(".suggestions").boundingBox();
  assert.ok(next.x >= sequence.x + sequence.width);
  await btn("Export");
  const downloading = page.waitForEvent("download");
  await btn("CSV · Track metadata");
  const download = await downloading;
  assert.equal(download.suggestedFilename(), "Test set.csv");

  await btn("New DJ set");
  await btn("Canvas");
  await modal.locator("input").fill("Canvas test");
  await btn("Create");
  const records = page.locator(".set-record");
  const addPick = () =>
    page.locator('.set-pick button[aria-label^="Add "]').first().click();
  for (let i = 0; i < 3; i++) {
    await addPick();
    await records.nth(i).waitFor();
  }
  const titles = page.locator(".set-record strong");
  const [first, second, third] = await titles.allTextContents();
  // The cards slide to make room for a new one. Let them settle before dragging.
  await page.locator(".set-stage").evaluate((stage) =>
    Promise.all(
      stage.getAnimations({ subtree: true }).map((slide) => slide.finished),
    ),
  );
  const record = await records.first().boundingBox();
  await page.mouse.move(record.x + 30, record.y + 62);
  await page.mouse.down();
  await page.mouse.move(record.x + 350, record.y - 45, { steps: 12 });
  await page.mouse.up();
  await page.locator(".moving").waitFor({ state: "detached" });
  // Wait for the saved set to return from the server before reloading.
  await page.waitForFunction(
    (title) =>
      document.querySelector(".set-record strong")?.textContent === title,
    second,
  );
  await page.reload();
  await btn("Canvas test");
  await records.nth(2).waitFor();
  assert.deepEqual(await titles.allTextContents(), [second, first, third]);
  await page.locator(".connector-match").first().click();
  await page.waitForFunction(() => document.querySelector("dialog progress")?.value > 0);
  await btn("Pause preview");
  await btn("Close");
  await btn("Insert before " + first);
  await addPick();
  await records.nth(3).waitFor();
  assert.equal(await titles.nth(2).textContent(), first);
  await btn("Reset set");
  await btn("Confirm");
  await page.waitForSelector(".seed-slot");

  await btn("Import Music");
  await page.getByRole("button", { name: "Import Rekordbox XML" }).waitFor();
  await page.locator("input[type=file][multiple]").setInputFiles({
    name: "Test Artist - Test Track.wav",
    mimeType: "audio/wav",
    buffer: render({ ...demo().tracks[0], duration: 32 }),
  });
  await btn("Import 1 track");
  await page.waitForSelector('.trackrow strong:text("Test Track")', {
    timeout: 15000,
  });
  await page.reload();
  await page.waitForSelector('.trackrow strong:text("Test Track")');
  await btn("Play");
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 0,
  );
  await page.screenshot({ path: join(temp, "imported.png") });
  await btn("Settings");
  await modal.evaluate((element) =>
    Promise.all(element.getAnimations().map((a) => a.finished)),
  );
  await page.screenshot({ path: join(temp, "settings.png") });
  for (const family of ["Outfit", "Geist Mono"]) {
    assert.ok(
      await page.evaluate(
        async (name) =>
          (await document.fonts.load(`13px "${name}"`)).length > 0,
        family,
      ),
    );
  }
  const chooseStyle = async (name) => {
    const saved = page.waitForResponse(
      (r) =>
        r.url().endsWith("/change") &&
        r.request().postData()?.includes('"appearance"'),
    );
    await modal.getByRole("button", { name, exact: true }).click();
    assert.ok((await saved).ok());
  };
  for (const name of [
    "Paper",
    "Olive",
    "Ink Mono",
    "Prism",
    "Ember",
    "Aurora",
    "Afterglow",
    "Jade",
  ]) {
    await chooseStyle(name);
    assert.equal(
      await modal.locator('.style-card[aria-pressed="true"]').innerText(),
      name,
    );
  }
  const fontSaved = page.waitForResponse((r) => r.url().endsWith("/change"));
  await choose("Interface font", "Geist Mono");
  await fontSaved;
  await page.reload();
  await page.waitForSelector('html[data-style="jade"][data-font="mono"]');
  await btn("Settings");
  await chooseStyle("Reset");
  await page.waitForSelector('html[data-style="srava"][data-font="auto"]');
  await modal.getByRole("button", { name: "Library", exact: true }).click();
  const [backup] = await Promise.all([
    page.waitForEvent("download"),
    btn("Save library backup"),
  ]);
  assert.equal(backup.suggestedFilename(), "Svara-Library.svara");
  assert.equal(await backup.failure(), null);
  await page.route("**/library", async (route) => {
    const response = await route.fetch();
    const library = await response.json();
    await route.fulfill({
      response,
      json: {
        ...library,
        tracks: library.tracks.map((track, index) => ({
          ...track,
          folder: `Folder ${index % 12 + 1}`,
        })),
        collection: {
          root: "/Music/Test Library",
          xml: "/Music/rekordbox.xml",
          date: Date.now(),
          total: 100,
          matched: 95,
          lists: 2,
          relinked: 0,
          aliasCueDifferences: 0,
          external: 0,
          issues: [],
        },
      },
    });
  });
  await page.reload();
  await btn("Sources");
  await page.getByRole("heading", { name: "Rekordbox snapshot" }).waitFor();
  await page.getByText(/95 \/ 100 matched · 95\.0%/).waitFor();
  const folders = page.locator(".source-folder-grid button");
  assert.equal(await folders.count(), 8);
  await btn("View all 12 folders");
  assert.equal(await folders.count(), 12);
  await page.getByRole("searchbox", { name: "Filter folders" }).fill("Folder 12");
  assert.equal(await folders.count(), 1);
  await folders.first().click();
  await page.getByRole("heading", { name: "All Tracks" }).waitFor();
  assert.deepEqual(errors, []);
  console.log("UI checks passed");
} finally {
  await browser?.close();
  server.kill();
}
