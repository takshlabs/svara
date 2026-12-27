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
  await page.getByRole("heading", { name: "Set up your library" }).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-style"), "ink");
  await btn("Skip for now");
  await page.locator(".table.list .trackrow").first().waitFor();
  await btn("Vinyl Grid");
  const modal = page.locator("dialog");
  const firstCover = page.locator(".cover-art").first();
  await page.waitForFunction(() => {
    const cover = document.querySelector(".cover-art img");
    return cover?.naturalWidth > 0;
  });
  const loadedFont = await page.evaluate(async () => {
    const faces = await document.fonts.load('13px "Aeonik Fono"');
    return faces.some((face) => face.status === "loaded");
  });
  assert.ok(loadedFont, "Aeonik Fono must load from the local server");
  const waitForDock = () =>
    page.waitForFunction(() => {
      const panel = document.querySelector(".inspector");
      return (
        panel &&
        getComputedStyle(panel).opacity === "1" &&
        panel.getBoundingClientRect().right === innerWidth - 14
      );
    });
  await waitForDock();
  for (const name of ["Inter", "JetBrains Mono", "Silkscreen"]) {
    assert.ok(await page.evaluate(async (family) =>
      (await document.fonts.load(`13px "${family}"`)).length > 0, name));
  }
  await page.locator(".cover-strip i").last().waitFor();
  const scrubber = page.locator("footer canvas.wave");
  await scrubber.hover();
  await page.locator(".wave-tip:visible").waitFor();
  assert.match(await page.locator(".wave-tip:visible").innerText(), /^\d+:\d{2}\.\d$/);
  await page.locator(".table").focus();
  const initialTrack = await page.locator(".track-identity strong").innerText();
  await page.keyboard.press("j");
  assert.notEqual(await page.locator(".track-identity strong").innerText(), initialTrack);
  await page.keyboard.press("k");
  assert.equal(await page.locator(".track-identity strong").innerText(), initialTrack);
  await page.keyboard.press("c");
  await page.locator(".tabs .active").filter({ hasText: "Cues" }).waitFor();
  await btn("Overview");
  await btn("1-bit artwork");
  assert.ok(await page.locator(".cover-frame canvas").isVisible());
  await btn("1-bit artwork");
  assert.ok(await page.locator(".cover-frame canvas").isHidden());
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
    [1440, 2],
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
  await modal.locator("select[name=num]").selectOption("5");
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
  await page.getByRole("combobox", { name: "X axis" }).selectOption("duration");
  await page.getByRole("combobox", { name: "X axis" }).selectOption("bpm");
  await page.getByRole("button", { name: "Points", exact: true }).click();
  await page.getByRole("button", { name: "Density", exact: true }).click();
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
  await page.getByText("Track Graph", { exact: true }).first().click();
  await page.locator(".graph-node").first().waitFor();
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
    () => document.querySelector("dialog progress").value > 0,
  );
  await btn("Stop");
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
  await page
    .getByRole("combobox", { name: "Compatibility" })
    .selectOption("key");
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
  await modal.getByText("Adjust timing").click();
  await modal.locator("input[name=seconds]").fill("65.5");
  await btn("Set target");
  await btn("+10 ms");
  await modal.getByLabel("Play on").selectOption("4");
  await btn("Save mix");
  await modal.getByText("Reset saved mix").waitFor();
  await btn("Close");
  await page.reload();
  await btn("Test set");
  await btn("Preview transition to Solar Flare");
  await modal.getByText("Reset saved mix").waitFor();
  assert.equal(await modal.getByLabel("Play on").inputValue(), "4");
  await modal.getByText(/Adjust timing.*10 ms/).waitFor();
  await btn("Play crossfade");
  await page.waitForFunction(
    () => document.querySelector("progress").value > 0,
  );
  await btn("Pause preview");
  await btn("Jump to target");
  await btn("Resume");
  await page.waitForFunction(
    () => document.querySelector("progress").value > 20,
    undefined,
    { timeout: 8000 },
  );
  await btn("Pause preview");
  const seek = modal.getByRole("slider", { name: "Seek transition" });
  const end = Number(await seek.getAttribute("max"));
  await seek.fill((end - 1.5).toFixed(2));
  await btn("Resume");
  await page.waitForFunction(() => {
    const progress = document.querySelector("dialog progress");
    return progress.value === progress.max;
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
  const neighbor = await records.nth(1).boundingBox();
  const last = await records.nth(2).boundingBox();
  await page.mouse.move(record.x + 30, record.y + 62);
  await page.mouse.down();
  await page.mouse.move((neighbor.x + last.x) / 2 + 30, record.y + 62, { steps: 12 });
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
  await modal.getByLabel("Interface font").selectOption("mono");
  await fontSaved;
  await page.reload();
  await page.waitForSelector('html[data-style="jade"][data-font="mono"]');
  await btn("Settings");
  await chooseStyle("Reset");
  await page.waitForSelector('html[data-style="ink"][data-font="auto"]');
  await modal.getByRole("button", { name: "Library", exact: true }).click();
  const [backup] = await Promise.all([
    page.waitForEvent("download"),
    btn("Save library backup"),
  ]);
  assert.equal(backup.suggestedFilename(), "Svara-Library.svara");
  assert.equal(await backup.failure(), null);
  assert.deepEqual(errors, []);
  console.log("UI checks passed");
} finally {
  await browser?.close();
  server.kill();
}
