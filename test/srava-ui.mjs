import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { Library } from "../server/library.mjs";
import { demo } from "../server/demo.mjs";
import { withFlow } from "../src/flow.mjs";

const dir = mkdtempSync(join(tmpdir(), "srava-reflow-"));
const path = join(dir, "bands.wav");
execFileSync("ffmpeg", [
  "-v",
  "error",
  "-f",
  "lavfi",
  "-i",
  "aevalsrc=0.3*sin(2*PI*(80+520*gte(t\\,1)+3400*gte(t\\,2))*t):s=16000:d=3",
  path,
]);
const lib = new Library(dir);
lib.setting("setupPending", false);
lib.save({
  ...demo().tracks[0],
  demo: false,
  id: "legacy",
  path,
  title: "Band test",
  artist: "Fixture",
  duration: 3,
  wave: [25, 30, 34],
  tags: [],
  cues: [],
});
lib.saveList(
  withFlow(
    {
      id: "flow-set",
      name: "Wide set",
      kind: "set",
      chapters: [{ name: "Tracks", ids: [] }],
    },
    { nodes: [], links: [] },
  ),
);
lib.db.close();
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, TAAL_HOME: dir, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 3272, height: 1140 },
    reducedMotion: "reduce",
  });
  const failures = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", (err) => {
    console.error(err.message);
    failures.push(err.message);
  });
  await page.goto(url);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page
    .locator(".trackrow [data-waveform=rgb]")
    .waitFor({ state: "attached" });
  await page.locator(".deck-overview canvas:is([data-waveform=rgb],[data-waveform=detail])").waitFor({ state: "attached" });
  await page.waitForTimeout(100);
  const samples = await page.locator(".deck-overview canvas").evaluate((el) => {
    const { data } = el
      .getContext("2d")
      .getImageData(0, 0, el.width, el.height);
    const counts = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      for (let k = 0; k < 3; k++) {
        if (
          data[i + k] > 128 &&
          data[i + k] -
            Math.max(data[i + ((k + 1) % 3)], data[i + ((k + 2) % 3)]) >
            40
        )
          counts[k]++;
      }
    }
    return counts;
  });
  assert.ok(
    samples.every((n) => n > 100),
    JSON.stringify(samples),
  );
  await button("Crate Table").click();
  const loaded = page.locator(".all-tracks .trackrow.selected");
  await loaded.locator(".row-equalizer").waitFor();
  assert.equal(await loaded.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(37, 99, 235, 0.16)");
  const quickActions = loaded.locator(".row-actions button");
  assert.equal(await quickActions.count(), 5);
  const opacity = () => quickActions.evaluateAll((buttons) =>
    buttons.map((button) => getComputedStyle(button).opacity),
  );
  await page.mouse.move(1, 1);
  assert.deepEqual(await opacity(), ["0", "0", "0", "0", "0"]);
  await loaded.hover();
  assert.deepEqual(await opacity(), ["1", "1", "1", "1", "1"]);
  const readout = page.locator(".inspector .metrics");
  assert.equal(await readout.evaluate((el) => getComputedStyle(el).borderRadius), "6px");
  assert.equal(await readout.locator("small").first().evaluate((el) => getComputedStyle(el).color), "rgb(170, 184, 213)");
  const importButton = button("Import Music");
  const control = await importButton.evaluate((el) => {
    const icon = el.querySelector(".button-icon");
    return {
      radius: parseFloat(getComputedStyle(el).borderTopLeftRadius),
      font: getComputedStyle(el).fontFamily,
      iconFirst:
        icon.querySelector("svg").getBoundingClientRect().x <
        el.querySelector("span").getBoundingClientRect().x,
      iconSize: getComputedStyle(icon.querySelector("svg")).width,
      hasBrandMark: !!document.querySelector(".brand .brand-mark"),
    };
  });
  assert.equal(control.radius, 6);
  assert.match(control.font, /Outfit/i);
  assert.equal(control.iconSize, "14px");
  assert.ok(control.iconFirst && control.hasBrandMark);
  for (const selector of [
    ".top .search",
    ".heading .modes",
    ".heading .smart",
    "nav button.active",
  ]) {
    assert.equal(
      await page
        .locator(selector)
        .evaluate((el) => getComputedStyle(el).borderRadius),
      "6px",
      selector,
    );
  }
  // The moving lane sits over the full-track overview; the old phrase boxes are gone.
  assert.equal(await page.locator("footer .phrase-overview").count(), 0);
  const lane = await page.locator("footer .deck-lane").boundingBox();
  const overview = await page.locator("footer .deck-overview").boundingBox();
  assert.equal(lane.height, 44);
  assert.equal(overview.height, 16);
  assert.ok(await page.evaluate(async () =>
    (await document.fonts.load('11px "JetBrains Mono"')).some((font) => font.status === "loaded"),
  ));
  assert.equal(overview.y - lane.y - lane.height, 4);
  // Just after the needle (25%): the 3-second fixture ends before the middle of the 8-bar lane.
  await page
    .locator("footer .deck-lane")
    .hover({ position: { x: Math.round(lane.width * 0.3), y: 20 } });
  assert.match(
    await page.locator(".wave-time:visible").innerText(),
    /^\d+:\d{2}\.\d( · -?\d+\.\d)?$/,
  );
  await button("1-bit artwork").click();
  await page.locator(".inspector-artwork canvas:visible").waitFor();
  await button("1-bit artwork").click();
  await page.locator(".inspector-artwork canvas").waitFor({ state: "hidden" });

  const panelSizes = await page.evaluate(() => {
    const nav = document.querySelector("#library-nav").getBoundingClientRect();
    const list = document.querySelector(".workspace").getBoundingClientRect();
    const inspector = document
      .querySelector(".inspector")
      .getBoundingClientRect();
    const player = document
      .querySelector(".shell > footer")
      .getBoundingClientRect();
    return [
      nav.width,
      list.left - nav.right,
      inspector.width,
      inspector.left - list.right,
      player.height,
      player.left,
      innerWidth - player.right,
      innerHeight - player.bottom,
      innerHeight - list.bottom,
    ];
  });
  assert.deepEqual(panelSizes, [224, 0, 328, 0, 80, 14, 14, 12, 0]);

  await button("Settings").click();
  const settings = page.locator("dialog");
  await settings
    .getByRole("button", { name: "Srāva Light", exact: true })
    .click();
  await page.locator('html[data-style="srava-light"]').waitFor();
  assert.equal(
    await page
      .locator("html")
      .evaluate((el) => getComputedStyle(el).colorScheme),
    "light",
  );
  await page.waitForFunction(() =>
    getComputedStyle(document.querySelector(".inspector .metrics small")).color === "rgb(71, 85, 105)",
  );
  await settings.getByRole("button", { name: "Ink Mono", exact: true }).click();
  await page.locator('html[data-style="ink"]').waitFor();
  await page.keyboard.press("Escape");
  assert.equal(
    await importButton
      .locator(".button-icon")
      .evaluate((el) => getComputedStyle(el).borderRadius),
    "0px",
  );
  await page.getByRole("button", { name: "Wide set", exact: true }).click();
  const board = page.locator(".flow-board");
  await board.waitFor();
  const wide = await board.boundingBox();
  assert.ok(wide.width > 2800, "Flow board should fill the available width");
  await page.getByText("Start your set").waitFor();
  if (process.env.SRAVA_SHOT)
    await page.screenshot({ path: process.env.SRAVA_SHOT });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(
    () =>
      document.querySelector(".flow-board").getBoundingClientRect().width < 390,
  );
  assert.ok(await board.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  assert.deepEqual(failures, []);
  console.log("Srāva controls, wide Flow layout and RGB backfill passed.");
} finally {
  await browser?.close();
  const exit = once(server, "exit");
  server.kill();
  await exit;
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
