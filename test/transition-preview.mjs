import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium, webkit } from "playwright";
import { Library } from "../server/library.mjs";
import { analyzeTransitionDeck } from "../server/transition-analysis.mjs";
import { previewTrack, transitionPlan } from "../src/grid.mjs";
import { importReferenceLibrary } from "./helpers/reference-library.mjs";

const home = await mkdtemp(join(tmpdir(), "srava-transition-"));
let browser, server, library;
const near = (x, y, delta = 0.02) => assert.ok(Math.abs(x - y) <= delta, x + " vs " + y);
try {
  assert.equal(await importReferenceLibrary(home, { finishSetup: true }), 3);
  library = new Library(home);
  const tracks = library.library().tracks.sort((a, b) => a.title.localeCompare(b.title));
  const beat = 60 / 140;
  const decks = [];
  for (const [i, t] of tracks.entries()) {
    const analysis = analyzeTransitionDeck(t, await library.detailWave(t.id));
    assert.ok(analysis.pulse, t.title);
    near(analysis.pulse.phase, 0, 0.01);
    near(analysis.drop, [192, 128, 128][i] * beat);
    near(analysis.release, [704, 576, 704][i] * beat);
    decks.push(previewTrack(t, analysis));
  }
  const [a, b, c] = decks;
  for (const first of decks)
    for (const second of decks) {
      if (first === second) continue;
      const plan = transitionPlan(first, second);
      near(plan.dropAt, plan.duration);
      assert.ok(plan.canSync);
      near(plan.out + plan.duration, first.analysis.release);
      console.log(first.title, "→", second.title, plan.reason || "sync", plan.out, plan.incoming);
    }
  assert.ok(transitionPlan(a, b).canSync);
  assert.equal(transitionPlan(a, b, { startB: 64 * beat }).canSync, false);
  library.saveList({
    id: "mix",
    name: "Transition check",
    kind: "set",
    chapters: [{ name: "Main", ids: [a.id, b.id, c.id], target: 0 }],
  });
  if (process.env.REVIEW_THEME) library.setting("appearance", { style: process.env.REVIEW_THEME });
  library.db.close();
  library = null;
  server = spawn(process.execPath, ["server/main.mjs"], {
    env: { ...process.env, PORT: "0", TAAL_HOME: home, SVARA_CLOUD_URL: "", TAAL_REKORDBOX_DISCOVERY: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const url = await Promise.race([
    once(server.stdout, "data").then(([d]) => String(d).trim()),
    once(server, "exit").then(() => assert.fail("The test server did not start.")),
  ]);
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.setDefaultTimeout(12000);
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const shot = async (name) => {
    if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, name + ".png") });
  };
  await page.goto(url);
  await button("Transition check").click();
  const open = () =>
    page
      .locator(".sequence")
      .getByRole("button", { name: "Preview transition to " + b.title, exact: true })
      .first()
      .click();
  await open();
  const dialog = page.getByRole("dialog", { name: "Transition preview" });
  const seek = dialog.getByRole("slider", { name: "Seek transition" });
  const position = async () => Number(await seek.inputValue());
  const ready = async () => {
    await dialog.locator(".jump-bank").first().waitFor();
    await dialog.locator(".rendering").waitFor({ state: "hidden" });
    assert.equal(await dialog.locator('[role="alert"]').count(), 0);
  };
  await ready();
  await shot("mix");
  assert.equal(
    await dialog.locator(".mix-tape").evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(9, 12, 18)",
  );
  assert.equal(await dialog.locator(".preview-lane canvas").count(), 2);
  assert.equal(await button("Snap to grid").getAttribute("aria-pressed"), "true");
  assert.ok(await dialog.getByLabel("Beat sync").isChecked());
  const drag = async (deck, beats, key) => {
    const box = await dialog.locator(".preview-lane canvas").nth(deck).boundingBox();
    const x = box.x + 0.65 * box.width,
      y = box.y + 0.5 * box.height;
    if (key) await page.keyboard.down(key);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - (beats * box.width) / 16, y, { steps: 8 });
    await page.mouse.up();
    if (key) await page.keyboard.up(key);
  };
  await drag(0, 4.31);
  near(await position(), 4 * beat);
  await drag(1, 2.37, "Alt");
  near(await position(), 6.37 * beat);
  await button("Zoom in").click();
  await button("Zoom out").click();
  await drag(1, 2.1, "Shift");
  await ready();
  const cue = async (id) => dialog.locator('.jump-bank[data-deck="' + id + '"] time').textContent();
  assert.equal(await cue("B"), "0:42.00");
  await button("Deck B back 1 beat").click();
  await ready();
  assert.equal(await cue("B"), "0:41.57");
  await button("Reset deck B cue").click();
  await ready();
  assert.equal(await cue("B"), "0:41.14");
  await button("Deck B back 1 beat").click();
  await ready();
  assert.ok(await dialog.getByLabel("Beat sync").isDisabled());
  await button("Deck B forward 1 beat").click();
  await ready();
  assert.ok(await dialog.getByLabel("Beat sync").isChecked());
  await button("Restart preview").click();
  await seek.press("ArrowRight");
  near(await position(), beat);
  await seek.press("ArrowLeft");
  near(await position(), 0);
  await button("Loop 2 beats").click();
  await button("Play crossfade").click();
  await button("Pause preview").waitFor();
  await page.waitForFunction(() => document.querySelector(".mix-wave input").valueAsNumber > 0.48);
  await page.waitForFunction(() => document.querySelector(".mix-wave input").valueAsNumber < 0.22);
  await button("Double loop").click();
  assert.equal(await button("Loop 4 beats").getAttribute("aria-pressed"), "true");
  await button("Halve loop").click();
  await button("Exit loop").click();
  await page.waitForFunction(() => document.querySelector(".mix-wave input").valueAsNumber > 1);
  await drag(1, 2.5);
  await button("Deck A back 1 beat").click();
  await ready();
  await button("Pause preview").click();
  await button("Deck A back 4 beats").click();
  await ready();
  const moved = await cue("A");
  await button("Save mix").click();
  await button("Reset saved mix").waitFor();
  await page.keyboard.press("Escape");
  await open();
  await ready();
  assert.equal(await cue("A"), moved);
  await button("Reset saved mix").click();
  await button("Save mix").waitFor();
  await ready();
  assert.notEqual(await cue("A"), moved);
  for (const [width, height] of [
    [1280, 720],
    [420, 670],
  ]) {
    await page.setViewportSize({ width, height });
    await shot("mix-" + width);
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  }
  assert.deepEqual(errors, []);
  console.log("Transition preview passed.");
} finally {
  library?.db.close();
  await browser?.close();
  if (server && server.exitCode === null) {
    const done = once(server, "exit");
    server.kill();
    await done;
  }
  await rm(home, { recursive: true, force: true });
}
