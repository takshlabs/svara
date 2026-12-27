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
  await page.locator(".wave[data-waveform=rgb]").waitFor();
  const samples = await page.locator(".wave").evaluate((el) => {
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
  const importButton = button("Import Music");
  const control = await importButton.evaluate((el) => {
    const icon = el.querySelector(".button-icon");
    return {
      radius: parseFloat(getComputedStyle(el).borderTopLeftRadius),
      font: getComputedStyle(el).fontFamily,
      iconLast:
        icon.getBoundingClientRect().x >
        el.querySelector("span").getBoundingClientRect().x,
      iconRadius: getComputedStyle(icon).borderTopLeftRadius,
    };
  });
  assert.ok(control.radius >= 18);
  assert.match(control.font, /Outfit/i);
  assert.equal(control.iconRadius, "50%");
  assert.ok(control.iconLast);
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
