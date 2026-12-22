// Browser check for the next-track rules: the Classic/Learned switch in the Matches
// tab, learning from playlists in Settings → Library, and Learned using the stored
// sound vectors. Run with `npm run test:rules-ui` (Chromium) or WEBKIT=1.
import { chromium, webkit } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { demo } from "../server/demo.mjs";
import { chain } from "../src/flow.mjs";
import { seedSoundDj } from "./sound-fixture.mjs";
import { available } from "../ml/clap.mjs";

const temp = mkdtempSync(join(tmpdir(), "svara-rules-ui-"));
// Demo-like display fields, so tracks render as real ones do.
const { wave, ...look } = demo().tracks[0];
const lib = seedSoundDj(temp, (t) => ({
  ...look,
  id: t.id,
  title: t.title,
  artist: t.artist,
  bpm: t.bpm,
  key: t.key,
  energy: t.energy,
  demo: false,
  codec: "wav",
  sampleRate: 48000,
  // Different lengths: the same length and nearly the same sound means a copy.
  duration: 120 + 3 * Number(t.id.slice(1)),
  cues: [],
  tags: [],
}));
lib.setting("setupPending", false);
// Copies of songs: one named like a second download, one only alike by ear.
for (const [id, of, title] of [
  ["copy-name", "t10", "A - Tt10 (1)"],
  ["copy-sound", "t20", "Unnamed"],
]) {
  const { path, ...track } = lib.get(of);
  lib.save({ ...track, path: temp + "/" + id + ".wav", id, title });
}
lib.mutate({
  action: "basket",
  value: "add",
  ids: ["t11", "t10", "t22", "t33", "t20", "t44", "t55", "t30", "t66"],
});
lib.mutate({
  action: "save",
  list: {
    id: "rules-flow",
    name: "Rules flow",
    kind: "set",
    chapters: [{ name: "Opening", ids: [], target: 0 }],
    flow: chain(["t0"]),
  },
});
lib.db.close();

const server = spawn(process.execPath, ["server/main.mjs"], {
  env: {
    ...process.env,
    TAAL_HOME: temp,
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
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const requests = [];
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  page.setDefaultTimeout(8000);
  await page.goto(url);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const rules = page.getByRole("group", { name: "Next-track rules" }).first();

  // Select Tt0 and open its matches: Classic, and Learned not available yet.
  await page.locator(".table.list .trackrow").first().click();
  await button("Matches").click();
  await rules.waitFor();
  assert.equal(
    await rules.getByText("Classic").getAttribute("aria-pressed"),
    "true",
  );
  assert.ok(await rules.getByText("Learned").isDisabled());
  assert.ok(!requests.includes("/sound-vectors"), "Classic needs no vectors");

  // Learn in Settings → Library, skipping the list that isn't in play order.
  await button("Settings").click();
  await button("Library").click();
  const dialog = page.locator("dialog");
  // Vectors are already stored; without the model Svara says it can't add more.
  await dialog
    .getByText(
      available()
        ? "All 202 tracks have a sound vector."
        : /Sound comparison is not installed/,
    )
    .waitFor();
  await dialog.getByLabel("Everything").check();
  await button("Learn from my playlists").click();
  const result = dialog.locator(".learn-result");
  await result.getByText("Beat the Classic rules").waitFor({ timeout: 60000 });
  assert.match(await result.innerText(), /All 110 moves: Learned/);
  // Learned can now be chosen here too.
  await dialog.getByRole("button", { name: "Learned", exact: true }).click();
  await page.keyboard.press("Escape");

  // Learned ranks by sound: the top matches for Tt0 come from its group (every
  // tenth track), one copy per song, using vectors fetched on demand.
  const panel = page.locator("#track-details");
  await panel.getByText("Showing 12 of 199 matches").waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll("#track-details .mini")]
      .slice(0, 5)
      .every((m) => /^Tt\d*0\b/.test(m.innerText)),
  );
  assert.ok(requests.includes("/sound-vectors"));
  assert.equal(
    await rules.getByText("Learned").getAttribute("aria-pressed"),
    "true",
  );

  // The choice is kept.
  await page.reload();
  await page.locator(".table.list .trackrow").first().click();
  await button("Matches").click();
  await rules.waitFor();
  assert.equal(
    await rules.getByText("Learned").getAttribute("aria-pressed"),
    "true",
  );
  // A flow ranks the basket by the same rules: tracks that sound like Tt0 first.
  await page.locator(".basket-toggle").click();
  await page.getByRole("button", { name: "Rules flow" }).click();
  await page.locator(".flow-card .flow-text").click();
  const basket = () => page.locator(".basket li strong").allInnerTexts();
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".basket li strong")]
      .slice(0, 3)
      .every((n) => /0$/.test(n.innerText)),
  );
  assert.equal((await basket()).length, 9);
  await page.locator('nav button[title="All Tracks"]').click();
  await page.locator(".basket-toggle").click();
  await page.locator(".table.list .trackrow").first().click();
  await button("Matches").click();

  // Back to Classic: Svara's own order, still one copy per song.
  await rules.getByText("Classic").click();
  await panel.getByText("Showing 12 of 199 matches").waitFor();
  // The Track Graph shows each song once too, and never the song it starts from.
  await page.locator('nav button[title="Track Graph"]').click();
  await page.getByText(/^1–\d+ of 199/).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    `Next-track rules UI passed in ${process.env.WEBKIT ? "WebKit" : "Chromium"}.`,
  );
} finally {
  await browser?.close();
  server.kill();
}
