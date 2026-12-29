import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { Library } from "../server/library.mjs";
import { demo } from "../server/demo.mjs";

const home = mkdtempSync(join(tmpdir(), "srava-release-"));
const lib = new Library(home);
const base = demo().tracks[0];
lib.setting("setupPending", false);
lib.atomic(() => {
  for (let i = 0; i <= 200; i++)
    lib.save({
      ...base,
      demo: false,
      id: "qa" + i,
      title: "Fixture " + i,
      energy: 4,
      fav: true,
      bpm: 124,
    });
});
lib.db.close();
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: {
    ...process.env,
    TAAL_HOME: home,
    PORT: "0",
    TAAL_REKORDBOX_DISCOVERY: "0",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  page.setDefaultTimeout(4000);
  await page.goto(url);
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first();
  const rows = page.locator(".table.list .trackrow");
  await rows.first().locator(".names").click();
  await button("Queue").click();
  await page.locator(".queue-list li").first().waitFor();
  assert.equal(await page.locator(".queue-list li").count(), 50);
  await button("Show more tracks").click();
  assert.equal(await page.locator(".queue-list li").count(), 100);
  await page.keyboard.press("Escape");
  const search = page.getByLabel("Search", { exact: true });
  await search.fill("missing-track-xyz");
  await rows.first().waitFor({ state: "hidden" });
  await button("Queue").click();
  await page.locator(".queue-current").waitFor();
  if (await page.locator(".queue-list li").count())
    failures.push("Queue lists hidden tracks");
  await page.keyboard.press("Escape");
  await search.fill("");
  await rows.first().waitFor();
  await button("Auto Groups").click();
  const menu = page.getByRole("combobox", { name: "Group by" });
  await menu.focus();
  await page.keyboard.press("ArrowDown");
  await page.getByRole("listbox").waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await menu.evaluate((el) => el === document.activeElement));
  for (const style of ["srava", "srava-light", "wave"]) {
    await page.evaluate(
      (style) => (document.documentElement.dataset.style = style),
      style,
    );
    for (const el of [menu, page.locator(".inspector .metrics").first()]) {
      const { surface, contrast } = await el.evaluate(async (el) => {
        await Promise.all(el.getAnimations().map((a) => a.finished));
        const ctx = document.createElement("canvas").getContext("2d");
        function luminance(color) {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = Array.from(
            ctx.getImageData(0, 0, 1, 1).data,
            (v) => v / 255,
          ).map((v) =>
            v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
          );
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        const surface = luminance(getComputedStyle(el).backgroundColor);
        const ink = luminance(
          getComputedStyle(el.querySelector("small") || el).color,
        );
        return {
          surface,
          contrast:
            (Math.max(surface, ink) + 0.05) / (Math.min(surface, ink) + 0.05),
        };
      });
      assert.equal(surface > 0.5, style === "srava-light", style + " " + el);
      assert.ok(contrast >= 4.5, style + " contrast " + contrast);
    }
  }
  await page.evaluate(
    () => (document.documentElement.dataset.style = "srava-light"),
  );
  const primary = button("Import Music");
  await primary.focus();
  if (
    await primary.evaluate(
      (el) =>
        getComputedStyle(el).outlineColor === "rgb(255, 255, 255)" &&
        parseFloat(getComputedStyle(el).outlineOffset) > 0,
    )
  )
    failures.push("White primary focus ring disappears on the light surface");
  const play = page.locator(".transport-dock .transport .play");
  await play.focus();
  assert.equal(
    await play.evaluate((el) => getComputedStyle(el).outlineColor),
    "rgb(248, 250, 252)",
  );
  const summary = page.locator("details summary").first();
  const tracks = page.locator("details .mini");
  await summary.click();
  await tracks.first().waitFor();
  assert.equal(await tracks.count(), 200);
  await button("Show 1 more").click();
  assert.equal(await tracks.count(), 201);
  await summary.click();
  await tracks.first().waitFor({ state: "detached" });
  await summary.click();
  await tracks.nth(199).waitFor();
  assert.equal(await tracks.count(), 200);
  await button("Scatter Map").click();
  await search.fill("Fixture 200");
  await page.getByText("1 plotted", { exact: true }).waitFor();
  const canvas = page.locator(".scatter-canvas canvas");
  // The compact rail changes the plot size. Measure it after the transition.
  await page.locator(".shell").evaluate(async shell => {
    await Promise.all(shell.getAnimations().map(a=>a.finished));
    await new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  const plot = await canvas.boundingBox();
  // The only track is at the tempo midpoint, slightly below the Energy 4 line.
  const x = plot.x + (plot.width + 33) / 2;
  const y = plot.y + 31 + (plot.height - 84) * 0.664;
  await page.mouse.move(x + 6, y);
  assert.match(
    await page.locator(".map-tooltip strong").innerText(),
    /124\.0 BPM · Energy 4\.00 · 1 track$/,
  );
  await page.mouse.move(x - 4, y - 3);
  await page.mouse.down();
  await page.mouse.move(x + 4, y + 3, { steps: 4 });
  await page.mouse.up();
  await page.getByRole("heading", { name: "1 selected" }).waitFor();
  await search.fill("");
  await button("Favorites").click();
  await rows.first().waitFor();
  for (const width of [320, 451, 500, 541, 560, 561, 611, 655, 715, 820]) {
    await page.locator(".table.list").evaluate((el, width) => {
      el.style.width = width + "px";
      el.style.boxSizing = "content-box";
    }, width);
    const title = await rows.first().locator(".names").boundingBox();
    if (!title || title.width < 48)
      failures.push("Title width at " + width + "px is " + title?.width);
  }
  assert.deepEqual(failures, []);
  console.log("Queue, theme, keyboard, group paging and scatter checks passed");
} finally {
  await browser?.close();
  // Windows keeps the library files locked until the service exits.
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(home, { recursive: true, force: true });
}
