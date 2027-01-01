import { Library } from "../server/library.mjs";
import { copyFileSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { seedSampleFixture } from "./sample-fixture.mjs";
const dir = mkdtempSync(join(tmpdir(), "srava-shell-"));
seedSampleFixture(dir);
const library = new Library(dir);
const third = library.get("demo-2");
if (process.env.TEST_COVER)
  copyFileSync(process.env.TEST_COVER, library.cover(third.id));
library.save({
  ...third,
  art: !!process.env.TEST_COVER,
  cues: [],
  genre: "UK Garage / Bassline UK Garage",
  title: "A long track name for the inspector (Extended Club Mix)",
});
library.db.close();
const server = spawn(process.execPath, ["server/main.mjs"], {
  cwd: process.env.SRAVA_TEST_RESOURCES || process.cwd(),
  env: {
    ...process.env,
    PORT: "0",
    TAAL_HOME: dir,
    TAAL_REKORDBOX_DISCOVERY: "0",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.platform === "darwin" || process.env.WEBKIT
    ? webkit
    : chromium
  ).launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e);
    errors.push(e.message);
  });
  await page.goto(url);
  const el = (s) => page.locator(s).first(),
    btn = (name) => page.getByRole("button", { name, exact: true }).first(),
    key = (k) => page.keyboard.press(k);
  await btn("Skip for now").click();
  await el(".trackrow").waitFor();
  const panel = el("#track-details");
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const shot = async (name) => {
    if (process.env.SHOT)
      await panel.screenshot({ path: process.env.SHOT + "-" + name + ".png" });
  };
  const width = async () => Math.round((await panel.boundingBox()).width);
  const title = () => el(".hero-title strong").textContent();
  const handle = el(".resize-inspector");
  await el(".hero-identity .inspector-artwork").waitFor();
  assert.equal(await width(), 328);
  assert.equal(await el(".hero-identity .inspector-artwork").evaluate((e) => e.offsetHeight), 64);
  const fit = async () => {
    const dims = await panel.evaluate((p) => {
      const q = (s) => p.querySelector(s).getBoundingClientRect();
      return [
        p.querySelector(".details").scrollWidth -
          p.querySelector(".details").clientWidth,
        q(".match-results").bottom - q(".inspector-foot").top,
        p.querySelectorAll(".match-results .candidate").length - 3,
      ];
    });
    assert.ok(
      dims[0] <= 1 && dims[1] <= 1 && dims[2] <= 1,
      JSON.stringify(dims),
    );
  };
  await fit();
  await shot("default");
  await button("Enlarge artwork").click();
  await el("dialog.large-art[open]").waitFor();
  await key("Escape");
  await el("dialog.large-art").waitFor({ state: "detached" });
  await button("Pin Inspector").click();
  await page.locator(".trackrow .names").nth(1).click();
  assert.equal(await title(), "Solar Flare");
  await button("Pin Inspector").click();
  assert.equal(await title(), "Tidal Drift");
  await button("Next track in view").click();
  await el(".hero-identity .inspector-artwork").waitFor();
  await el(".overview-tools summary").click();
  await button("+ Drop cue at playhead").waitFor();
  assert.equal(await panel.getByText("UK Garage", { exact: true }).count(), 1);
  await page.setViewportSize({ width: 1280, height: 800 });
  const bar = await handle.boundingBox();
  await page.mouse.move(bar.x + 4, bar.y + 100);
  await page.mouse.down();
  await page.mouse.move(bar.x + 75, bar.y + 100, { steps: 6 });
  await page.mouse.up();
  await el('[aria-valuenow="300"]').waitFor();
  assert.equal(await width(), 300);
  await shot("narrow");
  await fit();
  await button("+ Drop cue at playhead").click();
  await el(".cue-tick").waitFor();
  await page.getByRole("slider", { name: "Energy", exact: true }).locator("[data-level=\"3\"]").click();
  await page.waitForFunction(
    () => document.querySelectorAll(".pip-meter i").length === 1,
  );
  // Keyboard: focus the slider and type the level.
  await page.getByRole("slider", { name: "Danceability", exact: true }).focus();
  await page.keyboard.press("4");
  await page.waitForFunction(
    () => document.querySelectorAll(".pip-meter i").length === 2,
  );
  await button("+ tag").click();
  await page.getByLabel("New tag", { exact: true }).fill("Club");
  await key("Enter");
  await button("Remove Tag Club").waitFor();
  await page.reload();
  await el(".trackrow").waitFor();
  await page.locator(".trackrow .names").nth(2).click();
  await button("Remove Tag Club").waitFor();
  assert.equal(await width(), 300);
  assert.equal(await panel.locator(".pip-meter i").count(), 2);
  await button("Remove Tag Club").click();
  await button("Remove Tag Club").waitFor({ state: "detached" });
  await handle.press("End");
  assert.equal(await width(), 420);
  await panel.getByRole("button", { name: "Cues", exact: true }).click();
  await el(".cue input").fill("Intro");
  await key("Enter");
  await el('.cue input[value="Intro"]').waitFor();
  await panel.getByRole("button", { name: "Matches", exact: true }).click();
  await button("Same Key").click();
  await panel.getByRole("combobox", { name: "Sort matches" }).click();
  await page.getByRole("option", { name: "BPM", exact: true }).click();
  await button("All").click();
  await el(".candidate").hover();
  await el(".match-actions button").click();
  await panel.getByRole("button", { name: "Overview", exact: true }).click();
  await button("Previous track in view").click();
  await button("Previous track in view").click();
  await panel.locator(".harmonic button").nth(2).click();
  await page.waitForFunction(() => document.querySelector(".candidate"));
  assert.ok(
    (await panel.locator(".candidate-info b").allTextContents()).every(
      (k) => k === "8A",
    ),
  );
  await handle.press("Home");
  await btn("Settings").click();
  await page.getByText("Srāva Light", { exact: true }).first().click();
  await key("Escape");
  await el("html[data-style=srava-light]").waitFor();
  await shot("light");
  await el(".artist-filter").click();
  await page.waitForFunction(
    () => document.querySelectorAll(".trackrow").length < 24,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Inspector artwork, width, pin, tags, meters, cues, matches and filters passed",
  );
} finally {
  await browser?.close();
  // Windows keeps the library files locked until the service exits.
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(dir, { force: true, recursive: true });
}
