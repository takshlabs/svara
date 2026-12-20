import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { chromium } from "playwright";
import { demo, render } from "../server/demo.mjs";

assert.equal(process.platform, "win32", "This check needs Windows");
const code = process.env.SVARA_PILOT_QA_CODE;
assert.match(code || "", /^[a-f\d-]{36}$/, "Set an access code for the isolated pilot check");
const portCheck = createServer().listen(0, "127.0.0.1");
await once(portCheck, "listening");
const port = portCheck.address().port;
await new Promise((resolve) => portCheck.close(resolve));

const exe = join(process.env.LOCALAPPDATA, "Programs", "Svara Pilot", "Svara.exe");
const desktop = spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: "ignore",
});
const exited = once(desktop, "exit");
let browser;
try {
  const endpoint = `http://127.0.0.1:${port}`;
  for (let retry = 0; retry < 120; retry++) {
    if (desktop.exitCode !== null) assert.fail("Svara closed during startup");
    try {
      if ((await fetch(endpoint + "/json/version")).ok) break;
    } catch {
      // WebView2 can take time to start on a clean system.
    }
    await setTimeout(500);
  }
  browser = await chromium.connectOverCDP(endpoint, { timeout: 15000 });
  const context = browser.contexts()[0];
  const page = context.pages()[0] || await context.waitForEvent("page", { timeout: 10000 });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const api = (route, data = {}) => page.evaluate(async ({ route, data }) => {
    const response = await fetch("/" + route, {
      method: "POST",
      headers: { "X-Taal": "1" },
      body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error(route + " returned " + response.status);
    return response.json();
  }, { route, data });

  await page.getByRole("heading", { name: "Activate Svara Pilot" }).waitFor();
  await page.getByLabel("Access code").fill("00000000-0000-0000-0000-000000000000");
  await button("Activate").click();
  await page.getByText("Check your access code and try again.").waitFor();
  await page.getByLabel("Access code").fill(code);
  await button("Activate").click();
  await page.getByRole("heading", { name: "Set up your library" }).waitFor();
  assert.equal((await api("library")).picker, true, "The installed Windows app needs native selection");
  await button("Skip for now").click();
  await page.locator(".table.list .trackrow").first().waitFor();

  await button("Import Music").click();
  const audio = render({ ...demo().tracks[0], duration: 4 });
  await page.locator('dialog input[type="file"]').setInputFiles([
    { name: "Pilot test.wav", mimeType: "audio/wav", buffer: audio },
    { name: "Rekordbox.xml", mimeType: "application/xml", buffer: Buffer.from(
      `<DJ_PLAYLISTS><COLLECTION><TRACK TrackID="1" Name="Pilot fixture" Size="${audio.length}"
      Location="file://localhost/Z:/Previous/Pilot%20test.wav" AverageBpm="120">
      <TEMPO Inizio="0.05" Bpm="120" Metro="4/4" Battito="1"/>
      <POSITION_MARK Type="4" Num="0" Start="0.2" End="0.8"/>
      </TRACK></COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT">
      <NODE Type="1" Name="Pilot playlist" KeyType="0"><TRACK Key="1"/></NODE>
      </NODE></PLAYLISTS></DJ_PLAYLISTS>`,
    ) },
  ]);
  await button("Import 1 track").click();
  await page.getByText("1 track imported", { exact: false }).first().waitFor({ timeout: 25000 });
  const library = await api("library");
  const track = library.tracks.find((entry) => entry.title === "Pilot fixture");
  assert.ok(track, "Expected the Rekordbox title");
  assert.equal(track.rekordbox.tempos[0].bpm, 120);
  assert.equal(track.cues[0].end, 0.8);
  assert.ok(Number.isFinite(track.audioProfile.integratedLufs), "Expected an audio analysis result");
  assert.ok(library.lists.some((list) => list.name === "Pilot playlist"));
  await page.reload();
  await page.getByRole("heading", { name: "All Tracks" }).waitFor();
  assert.equal((await api("library")).tracks.length, 1);
  console.log("Installed Svara activated, imported Rekordbox XML, analyzed audio, and reopened on Windows.");
} finally {
  await browser?.close();
  if (desktop.exitCode === null) desktop.kill();
  await exited;
}
