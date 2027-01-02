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
  const mode = () => el("html").getAttribute("data-ui-shell");
  const production = process.env.SRAVA_STANDARD === "1";
  if (production) assert.equal(await page.locator(".shell-tools").count(), 0);
  await btn("Settings").click();
  assert.equal(await page.getByRole("combobox", { name: "Window layout" }).count(), 0);
  await page.locator("dialog[open]").getByRole("button", { name: "Close", exact: true }).click();
  assert.equal(await mode(), "linear");
  const checkHeader = async () => {
    for (const [sel, h] of [
      [".top", 40],
      [".heading", 44],
    ])
      assert.equal((await el(sel).boundingBox()).height, h, sel);
    assert.ok(
      await el(".heading").evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    );
  };
  const checkCollectionStatus = async () => {
    assert.equal(await el(".heading .library-summary").count(), 0);
    assert.match(await el(".collection-status [role=status]").innerText(), /\d+ tracks?/);
    const status = await el(".collection-status").boundingBox();
    const dock = await el(".transport-dock").boundingBox();
    assert.ok(Math.abs(status.y + status.height - dock.y) <= 1);
  };
  const shot = async (name) => {
    if (process.env.SHOT)
      await page.screenshot({
        path: process.env.SHOT + "-" + name + ".png",
        animations: "disabled",
      });
  };
  await page.evaluate(() => document.fonts.ready);
  await checkHeader();
  await checkCollectionStatus();
  await shot("dark");
  const geometry = () =>
    page.evaluate(() => {
      const css = (selector) =>
        getComputedStyle(document.querySelector(selector));
      return [
        css(".top").backgroundColor,
        css("#library-nav").backgroundColor,
        css("main").backgroundColor,
        css(".transport-dock").color,
        css(".transport-dock .names strong").color,
      ];
    });
  let surfaces = await geometry();
  assert.equal(surfaces[0], surfaces[1]);
  assert.notEqual(surfaces[0], surfaces[2]);
  await page.getByRole("combobox", { name: "Display and sort" }).click();
  await page.getByRole("option", { name: "BPM", exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector(".trackrow .col-bpm")?.textContent === "116",
  );
  await btn("Grid").click();
  await el(".table.grid").waitFor();
  await btn("Table").click();
  await btn("Split").click();
  await el(".inspector").waitFor();
  for (const width of [940, 1100, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await checkHeader();
    assert.ok(
      await el(".top").evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await btn("Table").click();
  await el(".inspector").waitFor({ state: "detached" });
  await btn("Split").click();
  await el(".inspector").waitFor();

  if (!production) {
    await btn("Token Inspector").click();
    await btn("High contrast").click();
    assert.equal(
      await el("html").evaluate((e) =>
        getComputedStyle(e).getPropertyValue("--ui-contrast").trim(),
      ),
      "100",
    );
    await shot("tokens");
    const saved = page.waitForEvent("download");
    await btn("Export JSON").click();
    assert.equal((await saved).suggestedFilename(), "srava-tokens.json");
    await btn("Token Inspector").click();
    await el(".transport .play").click();
    await page.waitForFunction(
      () => document.querySelector("audio").currentTime > 0,
    );
    const audio = await el("audio").elementHandle();
    assert.equal(await btn("Use legacy shell").count(), 0);
    await audio.evaluate((a) => a.pause());
    await page.evaluate(() => localStorage.setItem("srava.shell.v1", JSON.stringify({mode: "legacy", width: 360})));
    await page.reload();
    await el(".trackrow").waitFor();
    assert.equal(await mode(), "linear");
    assert.equal(await el("html").evaluate(e => e.style.getPropertyValue("--panel-width")), "360px");
  }
  await el(".table").evaluate((e) => (e.scrollTop = 196));
  await btn("Settings").click();
  await page.locator("dialog[open]").getByRole("button", { name: "Close", exact: true }).click();
  assert.equal(await el(".table").evaluate((e) => e.scrollTop), 196);
  await btn("Favorites").click();
  await page.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: "BracketLeft",
        key: "ü",
        metaKey: true,
      }),
    ),
  );
  await page.waitForFunction(
    () => document.querySelector(".table")?.scrollTop === 196,
  );
  await key("Meta+BracketRight");
  await page.getByRole("heading", { name: "Favorites" }).waitFor();
  await key("Meta+1");
  await page.getByRole("heading", { name: "All Tracks" }).waitFor();
  await key("Meta+Backslash");
  await el(".shell.collapsed").waitFor();
  const before = await el("main").boundingBox();
  await page.mouse.move(2, 210);
  await el(".shell.peeking").waitFor();
  assert.deepEqual(await el("main").boundingBox(), before);
  await page.mouse.move(550, 220);
  await el(".shell.peeking").waitFor({ state: "detached" });
  await key("Meta+Backslash");
  for (const label of ["Queue", "Import Music"]) {
    await btn(label).click();
    await el(".workspace-drawer").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await shot(label.split(" ")[0]);
    await el(".trackrow .names").click();
    await key("Escape");
    await el(".workspace-drawer").waitFor({ state: "detached" });
  }
  await btn("Settings").click();
  await page.getByText("Srāva Light", { exact: true }).first().click();
  await page.locator("dialog[open]").getByRole("button", { name: "Close", exact: true }).click();
  await el("html[data-style=srava-light]").waitFor();
  await checkHeader();
  await shot("light");
  surfaces = await geometry();
  assert.equal(surfaces[0], surfaces[1]);
  assert.notEqual(surfaces[0], surfaces[2]);
  assert.equal(surfaces[3], surfaces[4]);

  for (const name of [
    "Recently Added",
    "Sources",
    "Auto Groups",
    "Warm Up",
    "Sunset Sessions",
    "Scatter Map",
    "Track Graph",
  ]) {
    await el("#library-nav")
      .getByRole("button", { name, exact: true })
      .first()
      .click();
    await page.getByRole("heading", { name }).first().waitFor();
    await checkHeader();
    if (name === "Track Graph") {
      await checkCollectionStatus();
      const header = await el(".heading").boundingBox();
      const graph = await el(".graph-explorer .explore-main").boundingBox();
      assert.ok(Math.abs(graph.y - (header.y + header.height) - 12) <= 1);
    }
    await shot(name.replaceAll(" ", ""));
    if (await el(".shell").evaluate((e) => e.classList.contains("collapsed")))
      await key("Meta+Backslash");
  }
  await btn("New DJ set").click();
  await btn("Flow").click();
  await el("dialog input").fill("Focus check");
  await btn("Create").click();
  await btn("Focus view").click();
  await el(".set-board.expanded").waitFor();
  await key("Meta+Comma");
  await page.locator("dialog[open]").getByRole("button", { name: "Close", exact: true }).click();
  await el(".set-board.expanded").waitFor();
  await shot("focus");
  const board = await el(".set-board.expanded").boundingBox();
  assert.equal(board.x, 0);
  assert.equal(board.y, 0);
  await btn("Exit focus view").click();
  await key("Meta+BracketLeft");
  await page.getByRole("heading", { name: "Track Graph" }).first().waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Linear shell, settings, history, tabs, peek, themes, drawer and token checks passed",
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
