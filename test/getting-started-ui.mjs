// Get started: one checklist (music folder, Rekordbox XML, analysis, first set), skippable at any point.
// Usage: node build.mjs && node test/getting-started-ui.mjs   (needs ffmpeg/ffprobe on PATH)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { demo, render } from "../server/demo.mjs";

async function app() {
  const home = await mkdtemp(join(tmpdir(), "srava-start-"));
  const server = spawn(process.execPath, ["server/main.mjs"], {
    env: { ...process.env, TAAL_HOME: home, PORT: "0", TAAL_REKORDBOX_DISCOVERY: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const url = String((await once(server.stdout, "data"))[0]).trim();
  return {
    url,
    async close() {
      server.kill();
      await once(server, "exit");
      await rm(home, { recursive: true, force: true, maxRetries: 10 });
    },
  };
}

const running = [];
let browser;
try {
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  // Browser file inputs stand in for the native pickers.
  await page.route("**/library", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), picker: false } });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const done = (step) => page.getByRole("heading", { name: step + " (done)" });

  // 1. Skip for now opens an empty library.
  const first = await app();
  running.push(first);
  await page.goto(first.url);
  await page.getByRole("heading", { name: "Get started" }).waitFor();
  assert.equal(await page.locator(".getting-started-step").count(), 4);
  assert.equal(await button("Review import").isDisabled(), true);
  assert.equal(await button("New set").count(), 0);
  await button("Skip for now").click();
  await page.getByRole("heading", { name: "Get started" }).waitFor({ state: "detached" });
  await page.reload();
  await page.getByRole("heading", { name: "Get started" }).waitFor({ state: "detached" });

  // 2. Music files then XML: each step turns into a check; analysis runs; New set opens the set dialog.
  const second = await app();
  running.push(second);
  await page.goto(second.url);
  await page.getByRole("heading", { name: "Get started" }).waitFor();
  const buffer = render({ ...demo().tracks[0], duration: 3 });
  await page.getByLabel("Choose music files").setInputFiles({ name: "Opener.wav", mimeType: "audio/wav", buffer });
  await done("Add your music folder").waitFor();
  await page.getByLabel("Choose XML").setInputFiles({
    name: "Rekordbox.xml",
    mimeType: "application/xml",
    buffer: Buffer.from(`<DJ_PLAYLISTS><COLLECTION>
      <TRACK TrackID="1" Location="file://localhost/Z:/Old/Opener.wav" Name="Opener"
        Size="${buffer.length}" AverageBpm="120"/></COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT"/></PLAYLISTS></DJ_PLAYLISTS>`),
  });
  await done("Import Rekordbox XML").waitFor();
  await button("Review import").click();
  await button("Import 1 track").click();
  await button("New set").waitFor({ timeout: 60000 });
  await done("Analyze tracks").waitFor();
  assert.equal(await button("Open library").count(), 1);
  await button("New set").click();
  await page.getByRole("dialog").getByRole("heading", { name: "New DJ set" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Get started" }).waitFor({ state: "detached" });
  await page.locator(".trackrow").filter({ hasText: "Opener" }).first().waitFor();

  // 3. An import where every file fails keeps the steps open and explains why.
  const third = await app();
  running.push(third);
  await page.goto(third.url);
  await page.getByRole("heading", { name: "Get started" }).waitFor();
  await page.getByLabel("Choose music files").setInputFiles({
    name: "Broken.wav",
    mimeType: "audio/wav",
    buffer: Buffer.from("not audio at all"),
  });
  await button("Review import").click();
  const confirm = page.getByRole("button", { name: /^Import 1 track/ });
  await confirm.click();
  await page.getByText(/Srāva could not read a track/).waitFor({ timeout: 60000 });
  await page.keyboard.press("Escape");
  assert.equal(await button("New set").count(), 0);
  await button("Review import").waitFor();
  await page.getByRole("heading", { name: "Get started" }).waitFor();

  // 4. Narrow window: one column, nothing overflows.
  await page.setViewportSize({ width: 390, height: 760 });
  const setup = page.locator(".library-setup");
  assert.ok(await setup.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: join(tmpdir(), "srava-get-started-390.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.screenshot({ path: join(tmpdir(), "srava-get-started.png") });

  assert.deepEqual(errors, []);
  console.log("Get started checklist checks passed");
} finally {
  await browser?.close();
  for (const r of running) await r.close();
}
