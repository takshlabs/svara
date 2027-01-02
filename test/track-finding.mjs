import { chromium, webkit } from "playwright";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { demo, render } from "../server/demo.mjs";
import { Library } from "../server/library.mjs";

const dir = mkdtempSync(join(tmpdir(), "taal-finding-"));
const db = new Library(dir);
const [sample, alternate] = demo().tracks;
writeFileSync(
  join(dir, "radio-only.wav"),
  render({ ...alternate, duration: 9 }),
);
const special = [
  "Needle",
  "Needle (After-Hours Remix)",
  "After Hours (Needle Dub)",
];
db.atomic(() => {
  for (let i = 0; i < 80; i++) {
    const named = i >= 77;
    db.save({
      ...(i < 77 ? sample : alternate),
      id: "find-" + i,
      path: join(
        dir,
        named
          ? ["radio-only.wav", "needle-dj-edit.wav", "club-dub.wav"][i - 77]
          : "track-" + i + ".wav",
      ),
      demo: false,
      codec: "wav",
      sampleRate: 44100,
      title: named
        ? special[i - 77]
        : "Crate Track " + String(i).padStart(2, "0"),
      artist: named ? "Björk & JÓNSI" : "Crate Artist",
      fav: i === 78,
      added: 1000 + i,
    });
  }
});
db.setting("samples", false);
db.setting("setupPending", false);
db.db.close();
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, TAAL_HOME: dir, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
const exited = once(server, "exit");
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 1700, height: 900 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(2200);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  const dialog = page.locator("dialog");
  const topSearch = page.locator(".top input");
  async function create(name, kind) {
    await button(kind === "playlist" ? "New playlist" : "New DJ set")
      .first()
      .click();
    if (kind === "canvas") await button("Canvas", dialog).click();
    await dialog.getByLabel("Name").fill(name);
    await button("Create", dialog).click();
    await page
      .locator(".heading h1")
      .getByText(name, { exact: true })
      .waitFor();
  }
  async function scenario(name, run) {
    try {
      await run();
      console.log("PASS:", name);
    } catch (error) {
      console.error("FAIL:", name, error.message);
      process.exitCode = 1;
    }
  }
  await page.goto(url);
  await button("Vinyl Grid").click();
  await page
    .locator(".cover-tile")
    .first()
    .waitFor({ timeout: 8000 })
    .catch(async (error) => {
      console.error(await page.locator("body").innerText(), errors);
      throw error;
    });
  await create("Discovery Canvas", "canvas");
  const canvas = page.locator(".set-picks");
  const find = (root) =>
    root.getByRole("searchbox", { name: "Find a track to add" });
  await scenario(
    "Canvas seed slot focuses search; a deep result can be added",
    async () => {
      await button("First track").click();
      await find(canvas).waitFor();
      await page.waitForFunction(
        () =>
          document.activeElement?.getAttribute("aria-label") ===
          "Find a track to add",
      );
      await find(canvas).fill("bjork needle");
      await button("Add Needle", canvas).waitFor();
      assert.equal(
        await canvas.locator(".set-pick strong").first().textContent(),
        "Needle",
      );
      await button("Play Needle", canvas).click();
      await button("Pause Needle", canvas).click();
      await button("Add Needle", canvas).click();
      await page
        .locator(".set-record strong")
        .getByText("Needle", { exact: true })
        .waitFor();
      await page.waitForFunction(
        () => document.querySelector(".track-picker input").value === "",
      );
      assert.equal(await button("Add Needle", canvas).count(), 0);
      await find(canvas).fill("after hours remix jonsi");
      await button("Add " + special[1], canvas).click();
      await page
        .locator(".set-record strong")
        .getByText(special[1], { exact: true })
        .waitFor();
      await page.waitForFunction(
        () => document.querySelector(".track-picker input").value === "",
      );
      const badge = page.locator(".set-record .sleeve b").first();
      assert.equal(await badge.innerText(), "01");
      const colors = (el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor];
      assert.deepEqual(await badge.evaluate(colors), ["rgb(248, 250, 252)", "rgb(15, 23, 42)"]);
      assert.deepEqual(await page.locator(".set-connector").evaluate(colors), [
        "rgb(147, 197, 253)", "rgba(15, 23, 42, 0.9)",
      ]);
      await button("Auto-arrange").waitFor();
      await button("Export set").waitFor();
      assert.equal(await page.locator(".heading .smart").count(), 0);
      const bridge = button("Insert before " + special[1]);
      await bridge.waitFor();
      await bridge.click();
      await canvas.getByText("Insert a track", { exact: true }).waitFor();
      await find(canvas).fill("needle dub");
      await button("Add " + special[2], canvas).click();
      await page
        .locator(".set-record strong")
        .getByText(special[2], { exact: true })
        .waitFor();
      assert.deepEqual(
        await page.locator(".set-record strong").allTextContents(),
        [special[0], special[2], special[1]],
      );
      await button("Close tracks", canvas).click();
      await page.keyboard.press("Control+k");
      await find(canvas).waitFor();
      await page.waitForFunction(
        () =>
          document.activeElement?.getAttribute("aria-label") ===
          "Find a track to add",
      );
    },
  );
  await scenario(
    "Canvas picker keeps its results and add action in a 320px window",
    async () => {
      await page.setViewportSize({ width: 320, height: 640 });
      await button("Add track").click();
      await find(canvas).fill("crate track 74");
      const candidate = button("Add Crate Track 74", canvas);
      const box = await find(canvas).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 320);
      await candidate.click();
      await page
        .locator(".set-record strong")
        .getByText("Crate Track 74", { exact: true })
        .waitFor();
      await page.setViewportSize({ width: 1700, height: 900 });
    },
  );
  await create("Discovery Classic", "classic");
  const classic = page.locator(".suggestions");
  await scenario(
    "Classic set can browse past the first page, find by file name and add",
    async () => {
      await button("Show more tracks", classic).click();
      assert.equal(await classic.locator(".set-pick").count(), 60);
      await find(classic).fill("needle dj edit");
      await button("Add " + special[1], classic).click();
      await page
        .locator(".sequence strong")
        .getByText(special[1], { exact: true })
        .waitFor();
    },
  );
  await create("Discovery Playlist", "playlist");
  await scenario(
    "Playlist exposes favorites, sort, and recoverable empty results at 390px",
    async () => {
      await page.setViewportSize({ width: 390, height: 760 });
      await button("Favorites only", classic).click();
      await classic
        .getByText("Showing 1 of 1 eligible tracks", { exact: true })
        .waitFor();
      await find(classic).fill("missing recording");
      await classic
        .getByText("No tracks match this search.", { exact: true })
        .waitFor();
      await button("Clear track search", classic).click();
      await button("Favorites only", classic).click();
      await classic.getByRole("combobox", { name: "Sort tracks to add" }).click();
      await page.getByRole("option", { name: "Recently added", exact: true }).click();
      assert.equal(
        await classic.locator(".set-pick strong").first().textContent(),
        special[2],
      );
      const box = await find(classic).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 390);
      await page.setViewportSize({ width: 1700, height: 900 });
    },
  );
  await scenario(
    "Library and picker agree on normalized track search",
    async () => {
      await button("Srāva home").click();
      await topSearch.fill("after-hours remix bjork");
      await page
        .locator(".cover-tile")
        .getByText(special[1], { exact: true })
        .waitFor();
      assert.equal(await page.locator(".cover-tile").count(), 1);
    },
  );
  await scenario(
    "Inspector Matches finds a known track outside the top 12",
    async () => {
      await topSearch.fill("");
      await button("Matches").click();
      const matchSearch = page.getByRole("searchbox", {
        name: "Search transition matches",
      });
      await matchSearch.fill("jonsi needle dub");
      await button("Preview transition to " + special[2]).waitFor();
    },
  );
  await scenario("Add-to-list can find a destination by name", async () => {
    // Edit track lives on the Overview tab; the previous scenario left the inspector on Matches.
    await page.getByRole("tab", { name: "Overview", exact: true }).or(button("Overview")).first().click();
    await page
      .getByRole("button", { name: "Edit track", exact: true })
      .waitFor();
    await button("Actions for Crate Track 00").click();
    await page.getByRole("menuitem", { name: "Add to set" }).click();
    await dialog
      .getByRole("searchbox", { name: "Find a set, playlist or chapter" })
      .fill("discovery playlist");
    assert.equal(await dialog.locator(".review button").count(), 1);
    await button("Discovery Playlist", dialog).click();
    await dialog.waitFor({ state: "hidden" });
    await button("Discovery Playlist").click();
    await page
      .locator(".sequence strong")
      .getByText("Crate Track 00", { exact: true })
      .waitFor();
  });
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
  await exited;
  rmSync(dir, { recursive: true, force: true });
}
