import { chromium, webkit } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { seedSampleFixture } from "./sample-fixture.mjs";
const temp = mkdtempSync(join(tmpdir(), "taal-ui-"));
seedSampleFixture(temp);
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, TAAL_HOME: temp, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
console.log(temp);
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 1504, height: 900 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.goto(url);
  const btn = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await btn("Skip for now");
  await btn("Close details");
  await page.locator(".inspector").waitFor({ state: "detached" });
  await page.evaluate(() => document.fonts.ready);
  // Viewport and remaining workspace after navigation.
  const sizes = [
    [320, 320],
    [390, 390],
    [610, 610],
    [611, 547],
    [831, 767],
    [832, 768],
    [979, 915],
    [980, 788],
    [1220, 1028],
    [1221, 965],
    [1503, 1247],
    [1504, 1248],
    [1535, 1279],
    [1536, 1280],
    [1663, 1407],
    [1664, 1408],
    [1695, 1439],
    [1696, 1440],
    [1920, 1664],
    [3272, 3016],
  ];
  const failures = [];
  for (const mode of [
    "Vinyl Grid",
    "Crate Table",
    "Compact list",
    "Sources",
    "Scatter Map",
  ]) {
    await page.setViewportSize({ width: 1504, height: 900 });
    if (mode === "Sources" || mode === "Scatter Map")
      await page.locator("nav").getByText(mode, { exact: true }).click();
    else await btn(mode);
    const target =
      mode === "Sources"
        ? ".source-view"
        : mode === "Scatter Map"
          ? ".scatter-explorer"
          : ".table";
    await page.locator(target).waitFor();
    for (const [width, workspace] of sizes) {
      await page.setViewportSize({ width, height: 900 });
      if (width >= 980 && mode !== "Sources" && mode !== "Scatter Map") {
        await page.locator(".shell:not(.narrow)").waitFor();
        if (await page.locator(".inspector").count())
          await btn("Close details");
      }
      await page.waitForFunction(
        (w) => document.querySelector(".workspace").clientWidth === w,
        workspace,
      );
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => requestAnimationFrame(() => r())),
            ),
          ),
      );
      const result = await page.evaluate((selector) => {
        const box = (s) => document.querySelector(s)?.getBoundingClientRect();
        const frame = box(selector),
          heading = box(".heading");
        const overflow = [
          ...document.querySelectorAll(
            ".workspace,.heading,.controls,.table,.cover-meta,.cover-tile,.explore-toolbar,.explore-main,.source-view,.source-card,.row,.explorer",
          ),
        ]
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className);
        const map = box(".scatter-explorer .explore-main");
        const rail = box(".scatter-explorer .explore-rail-header");
        return {
          width: frame.width,
          aligned: frame.x === heading.x && frame.width === heading.width,
          overflow: [...new Set(overflow)],
          map: map?.width,
          bar: map && rail.bottom <= map.top,
          columns: parseInt(
            getComputedStyle(document.querySelector(selector)).getPropertyValue(
              "--columns",
            ),
          ),
        };
      }, target);
      const margin = workspace < 768 ? 16 : workspace < 1280 ? 20 : workspace < 1440 ? 24 : 32;
      const expected = workspace - 2 * margin;
      if (
        result.width !== expected ||
        !result.aligned ||
        result.columns !== (workspace < 768 ? 4 : workspace < 1280 ? 8 : 12) ||
        result.overflow.length ||
        (result.map &&
          (result.bar !== workspace < 1280 ||
            Math.abs(
              result.map -
                (workspace < 1280 ? expected : expected - Math.max(320, Math.min(520, expected * .28)) - 24),
            ) > 1))
      )
        failures.push({ mode, width, result });
      if (mode === "Vinyl Grid") {
        const cards = await page
          .locator(".cover-tile")
          .evaluateAll((items) =>
            items.map((item) => item.getBoundingClientRect()),
          );
        const cols = Math.max(1, Math.floor((expected + 16) / 288));
        assert.equal(cards.filter((c) => c.y === cards[0].y).length, cols);
        assert.equal(cards[cols].y - cards[0].y, 280);
      }
      if (mode === "Compact list")
        assert.equal(
          (await page.locator(".trackrow").first().boundingBox()).height,
          40,
        );
      if ([320, 832, 1504, 1664, 3272].includes(width))
        await page.screenshot({
          path: join(temp, mode + width + ".png"),
          animations: "disabled",
        });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await btn("Toggle sidebar");
  await page.locator("nav").getByText("Scatter Map", { exact: true }).click();
  await page.locator(".browse-map").click();
  assert.ok(
    await page
      .locator(".explore-track-list")
      .evaluate((el) => el === document.activeElement),
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
  console.log("Responsive checks passed");
} finally {
  await browser?.close();
  server.kill();
}
