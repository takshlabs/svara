import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { demo, render } from "../server/demo.mjs";

const home = await mkdtemp(join(tmpdir(), "svara-setup-"));
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, TAAL_HOME: home, PORT: "0", TAAL_REKORDBOX_DISCOVERY: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
const exited = once(server, "exit");
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 390, height: 720 },
    reducedMotion: "reduce",
  });
  const errors = [];
  let openAttempts = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  // Test browser file inputs without opening OS dialogs.
  await page.route("**/library", async (route) => {
    if (++openAttempts === 1) {
      await route.fulfill({ status: 502, json: { error: "Library temporarily unavailable" } });
      return;
    }
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), picker: false },
    });
  });
  await page.goto(url);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.getByRole("alert").getByText("Srāva could not open the library.").waitFor();
  await button("Try again").click();
  await page.getByRole("heading", { name: "Get started" }).waitFor();
  assert.equal(await button("Review import").isDisabled(), true);
  const setup = page.locator(".library-setup");
  assert.ok(await setup.evaluate((el) => el.scrollWidth <= el.clientWidth));

  const buffer = render({ ...demo().tracks[0], duration: 3 });
  await page.getByLabel("Choose music files").setInputFiles({
    name: "Sample.wav",
    mimeType: "audio/wav",
    buffer,
  });
  await page.getByLabel("Choose XML").setInputFiles({
    name: "Rekordbox.xml",
    mimeType: "application/xml",
    buffer: Buffer.from(`<DJ_PLAYLISTS><COLLECTION>
      <TRACK TrackID="1" Location="file://localhost/Z:/Old/Sample.wav" Name="Fixture"
        Size="${buffer.length}" AverageBpm="120">
        <TEMPO Inizio="0.05" Bpm="120" Metro="4/4" Battito="1"/>
      </TRACK></COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT">
        <NODE Type="1" Name="Opening" KeyType="0"><TRACK Key="1"/></NODE>
      </NODE></PLAYLISTS></DJ_PLAYLISTS>`),
  });
  await page.route("**/review", async (route) => {
    const response = await route.fetch();
    const review = await response.json();
    const unavailable = Array.from({ length: 140 }, (_, i) => ({
      name: "Missing fixture " + (i + 1), path: "/missing/" + (i + 1) + ".wav", missing: true,
    }));
    await route.fulfill({ response, json: { ...review, entries: [...review.entries, ...unavailable] } });
  }, { times: 1 });
  await button("Review import").click();
  await page.getByRole("heading", { name: "Review import" }).waitFor();
  await page.getByText("1 Rekordbox paths linked", { exact: false }).waitFor();
  await button("Next").click();
  await page.getByText("Missing fixture 140", { exact: false }).waitFor();
  assert.equal(await button("Import 1 track").isEnabled(), true);
  await button("Cancel").click();
  await button("Review import").click();
  let submissions = 0;
  await page.route("**/import", async (route) => {
    submissions++;
    if (submissions === 1) {
      await route.fulfill({ status: 400, json: { error: "Wait for the current library job to finish, then try again." } });
      return;
    }
    await route.continue();
  });
  const confirm = button("Import 1 track");
  await confirm.evaluate((element) => {
    element.click();
    element.click();
  });
  await page.getByRole("alert").getByText("Wait for the current library job to finish, then try again.").waitFor();
  assert.equal(submissions, 1);
  let statusChecks = 0;
  await page.route("**/status", async (route) => {
    if (++statusChecks === 1) {
      await route.fulfill({ status: 502, json: { error: "Status temporarily unavailable" } });
      return;
    }
    await route.continue();
  });
  await confirm.click();
  await page.getByText("Reconnecting to Srāva…", { exact: true }).waitFor();
  // Get started stays up with every step checked and offers the first set.
  await button("New set").waitFor({ timeout: 60000 });
  for (const step of ["Add your music folder", "Import Rekordbox XML", "Analyze tracks"])
    await page.getByRole("heading", { name: step + " (done)" }).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("Open library").click();
  await page.getByRole("heading", { name: "All Tracks" }).waitFor();
  await page.locator(".table.list .trackrow").getByText("Fixture").waitFor();
  await page
    .locator(".rekordbox-nav")
    .getByRole("button", { name: /Opening/ })
    .waitFor();
  await page.reload();
  await page.locator(".table.list .trackrow").getByText("Fixture").waitFor();
  assert.equal(await setup.count(), 0);
  assert.equal(await page.title(), "Srāva");
  assert.equal(await page.locator("html").getAttribute("data-style"), "srava");
  assert.equal(submissions, 2);
  assert.ok(statusChecks > 1);
  assert.deepEqual(errors, []);
  console.log("Svara setup, combined import, and restart passed");
} finally {
  await browser?.close();
  server.kill();
  await exited;
  await rm(home, { recursive: true, force: true });
}
