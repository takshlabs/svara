import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { Library } from "../server/library.mjs";
import { demo, render } from "../server/demo.mjs";
import { analyze } from "../server/analyze.mjs";

const home = await mkdtemp(join(tmpdir(), "taal-audio-ui-"));
const db = new Library(home);
const base = demo().tracks[0];
for (const id of ["First", "Second"]) {
  const path = join(home, `${id}.wav`);
  await writeFile(path, render({ ...base, duration: 12 }));
  const { audioProfile, ...legacy } = await analyze({ path });
  db.save({
    ...legacy, id, path, seed: id.length, bpm: 128, key: "8A", detectedBpm: 128, detectedKey: "8A",
    audioProfile: id === "First" ? { ...audioProfile, version: undefined } : undefined,
  });
}
db.setting("samples", false);
db.setting("setupPending", false);
db.db.close();

const server = spawn(process.execPath, [process.env.TAAL_SERVER || "server/main.mjs"], {
  env: { ...process.env, TAAL_HOME: home, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(5000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const inspector = page.getByRole("complementary", { name: "Track details" });
  const showAnalysis = async () => {
    if (!(await inspector.count())) await button("Toggle track details").click();
    await inspector.getByRole("button", { name: "Analysis", exact: true }).click();
  };
  const library = async () => (await page.request.post(url + "/library", { headers: { "X-Taal": "1" } })).json();
  await page.goto(url);
  await page.getByText("First", { exact: true }).first().waitFor();
  await showAnalysis();
  await inspector.getByText("Remeasure to upgrade", { exact: false }).waitFor();
  await button("Measure this track").click();
  await inspector.getByText("High · 2–8 kHz", { exact: true }).waitFor();
  await inspector.getByText("64 BPM · half-time", { exact: true }).waitFor();
  assert.match(await inspector.locator(".audio-measurements").innerText(), /-\d+\.\d LUFS/);
  assert.equal((await library()).pendingProfiles, 1);

  const catalog = inspector.getByRole("group", { name: "Chosic reference" });
  const release = "https://www.chosic.com/music-genre-finder/?track=0DiWol3AO6WpXZgp0goxAV";
  await catalog.getByRole("button", { name: "Add catalog result" }).click();
  await catalog.getByLabel("Track link").fill(release);
  await catalog.getByLabel("BPM").fill("64");
  await catalog.getByLabel("Key").fill("8A");
  await catalog.getByLabel("Genre").fill("French house");
  await catalog.getByLabel("Duration").fill("5:20");
  await catalog.getByRole("button", { name: "Save reference" }).click();
  await catalog.getByText("Different duration — check the mix or edit.").waitFor();
  await catalog.getByText("Half/double-time of local estimate").waitFor();
  await catalog.getByText("Matches local estimate").waitFor();
  const referenced = (await library()).tracks.find((t) => t.chosic);
  assert.equal(referenced.bpm, 128);
  assert.equal(referenced.key, "8A");
  assert.equal(referenced.chosic.bpm, 64);
  await page.reload();
  await page.getByText(referenced.title, { exact: true }).first().waitFor();
  await showAnalysis();
  assert.equal(await catalog.getByRole("link", { name: "Open saved result" }).getAttribute("href"), release);

  await button("Settings").click();
  const modal = page.getByRole("dialog");
  await modal.getByRole("button", { name: "Library", exact: true }).click();
  await modal.getByRole("button", { name: "Measure existing tracks", exact: true }).click();
  await modal.getByText("No tracks waiting for audio measurements.").waitFor();
  const updated = await library();
  assert.equal(updated.pendingProfiles, 0);
  assert.ok(updated.tracks.every((t) => Number.isFinite(t.audioProfile?.integratedLufs)));
  await modal.getByRole("button", { name: "Close", exact: true }).click();

  await page.setViewportSize({ width: 360, height: 800 });
  await inspector.waitFor({ state: "detached" });
  await showAnalysis();
  await catalog.getByRole("button", { name: "Edit reference" }).click();
  const right = await catalog.getByLabel("Track link").evaluate((input) => input.getBoundingClientRect().right);
  assert.ok(right <= 361);
  assert.deepEqual(errors, []);
  console.log(`${process.env.WEBKIT ? "WebKit" : "Chromium"}: single and bulk audio measurement, catalog comparison, reload, and narrow inspector passed`);
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    const exit = once(server, "exit");
    server.kill();
    await exit;
  }
  await rm(home, { recursive: true, force: true });
}
