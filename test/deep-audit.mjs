import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { Library } from "../server/library.mjs";
import { chain, withFlow } from "../src/flow.mjs";
import { importReferenceLibrary } from "./helpers/reference-library.mjs";

const count = Number(process.env.TRACKS || 1500);
const home = await mkdtemp(join(tmpdir(), "srava-deep-audit-"));
const names = {
  none: "Set without grids",
  partial: "Set with one grid",
  jump: "Set with large tempo change",
  paired: "Set with stable grids",
  single: "Set with one track",
  empty: "Empty audit crate",
  playlist: "Audit playlist",
  canvas: "Audit Canvas set",
  flow: "Audit Flow set",
};
const longTitle = "Srāva · São Paulo · 東京 · Αθήνα · रात · " + "Unquantized live bootleg / ".repeat(4);
let app, browser, page, library;

try {
  assert.equal(await importReferenceLibrary(home, { finishSetup: true }), 3);
  library = new Library(home);
  const reference = library.library().tracks.map(({ id }) => library.get(id));
  const first = { ...reference[0], title: longTitle, bpm: 0, detectedBpm: 0, tempoVariable: true, key: "2A",
    tags: ["ambient", "jungle", "drum & bass"], notes: "Keep this note", cues: [{ time: 8, name: "Mix out" }] };
  const second = { ...reference[1], title: "Audit duplicate", bpm: 0, detectedBpm: 0, tempoVariable: true, key: "2B", cues: [] };
  const third = { ...reference[2], title: "Grid at 172", bpm: 172, detectedBpm: 172, phase: 0, tempoVariable: false };
  const fourth = { ...third, id: randomUUID(), path: join(home, "tempo-jump.flac"), title: "Grid at 112",
    bpm: 112, detectedBpm: 112 };
  const fifth = { ...fourth, id: randomUUID(), path: join(home, "tempo-match.flac"), title: "Second grid at 172",
    bpm: 172, detectedBpm: 172 };
  for (const target of [fourth, fifth]) await copyFile(third.path, target.path);
  const gone = { ...second, id: randomUUID(), path: join(home, "Unmounted", "Missing.flac"), title: "Audit offline track" };
  const chapter = (name, tracks) => ({ name, ids: tracks.map(({ id }) => id), target: 0 });
  library.atomic(() => {
    for (const track of [first, second, third, fourth, fifth, gone]) library.save(track);
    for (let i = 6; i < count; i++) {
      const { wave, waveColors, ...metadata } = second;
      library.save({ ...metadata, id: randomUUID(),
        title: i % 9 === 0 ? second.title : "Fixture track " + String(i).padStart(5, "0"),
        path: join(home, "Fixture folder", i + [".mp3", ".wav", ".aiff", ".flac"][i % 4]) });
    }
    library.setting("sourceOffline", [gone.id]);
    for (const [id, tracks] of Object.entries({
      none: [first, second], partial: [third, second], jump: [third, fourth], paired: [third, fifth],
      single: [first], empty: [], playlist: [first, second, third], canvas: [third, fifth], flow: [third, fifth],
    })) {
      const set = { id, name: names[id], kind: ["empty", "playlist"].includes(id) ? "playlist" : "set",
        chapters: [chapter("Opening", tracks)], ...(id === "canvas" && { canvas: true }) };
      library.saveList(id === "flow" ? withFlow(set, chain(tracks.map(({ id }) => id))) : set);
    }
    library.setting("mixes", { [JSON.stringify([first.id, second.id])]: {
      bars: 7, tail: 9, fadeSeconds: 6.5, tailSeconds: 9.5, sync: true, bass: true, nudge: 10, target: 30,
    } });
    library.setting("sourceFolders", [{ id: "unmounted", path: join(home, "Unmounted"), auto: false }]);
  });
  library.db.close();
  library = null;
  async function startServer() {
    app = spawn(process.execPath, ["server/main.mjs"], {
      env: { ...process.env, PORT: "0", TAAL_HOME: home, SVARA_CLOUD_URL: "", TAAL_REKORDBOX_DISCOVERY: "0" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    return Promise.race([
      once(app.stdout, "data").then(([chunk]) => String(chunk).trim()),
      once(app, "exit").then(([code]) => { throw Error("The test server stopped: " + code); }),
    ]);
  }
  let url = await startServer();
  const engine = process.env.WEBKIT ? webkit : chromium;
  browser = await engine.launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
  const button = (name, area = page) => area.getByRole("button", { name, exact: true }).first();
  const dialog = page.getByRole("dialog", { name: "Transition preview" });
  const sequence = page.locator(".sequence > .mini");
  const request = async (path, payload = {}) => {
    const response = await page.request.post(url + "/" + path, { data: payload, headers: { "X-Taal": "1" } });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  async function open(name) {
    const item = button(name);
    const sidebar = button("Toggle sidebar");
    await sidebar.waitFor();
    if (await sidebar.getAttribute("aria-expanded") === "false") await sidebar.click();
    await item.click();
  }
  async function fits(region) {
    assert.ok(await region.evaluate((el) => el.scrollWidth <= el.clientWidth + 2), "Surface overflows horizontally");
  }
  async function checkEnergy() {
    const codes = page.locator(".table .trackrow .energy-code");
    await codes.first().waitFor();
    const labels = await codes.allTextContents();
    assert.ok(labels.every((label) => /^(E(?:[1-9]|10)|—)$/.test(label)));
    assert.equal(await page.locator(".table .trackrow .energy-bars").count(), 0);
    assert.equal(await codes.first().evaluate(el => getComputedStyle(el, "::before").content), "none");
  }
  async function sound() {
    return page.evaluate(() => ({
      paused: document.querySelector("audio")?.paused,
      track: document.querySelector("audio")?.dataset.id,
    }));
  }
  const checkedInputs = new Set();
  async function checkInputs(label) {
    const active = page.locator("dialog[open]").last();
    const scope = await active.count() ? active : page;
    for (const field of await scope.locator("input:not([type=checkbox]):not([type=range]):not([type=file]):not([type=hidden]),textarea,[contenteditable=true]").all()) {
      if (!await field.isVisible() || !await field.isEnabled() || !await field.isEditable()) continue;
      const before = await sound();
      const name = await field.evaluate(el => el.labels?.[0]?.textContent?.trim() || el.getAttribute("aria-label") || el.name || el.placeholder);
      await field.evaluate(el => {
        el.addEventListener("keydown", function capture(event) {
          queueMicrotask(() => {
            const seen = JSON.parse(el.dataset.keys ?? "[]");
            el.dataset.keys = JSON.stringify([...seen, [event.key, event.defaultPrevented]]);
          });
        });
      });
      await field.press("Space");
      await field.press("ArrowLeft");
      await field.press("ArrowRight");
      const seen = JSON.parse(await field.getAttribute("data-keys") || "[]");
      assert.ok(seen.length >= 3, label + " " + name + " did not receive keystrokes");
      for (const [key, prevented] of seen) assert.ok(!prevented, label + " " + name + " blocked " + key);
      assert.deepEqual(await sound(), before, label + " changed deck playback");
      checkedInputs.add(label + " " + name);
    }
  }

  await page.goto(url);
  const grid = page.locator(".table .trackrow");
  await grid.first().waitFor();
  await checkEnergy();
  for (const mode of ["Compact list", "Table", "Split"]) {
    await button(mode).click();
    await checkEnergy();
  }
  const started = performance.now();
  const measured = await request("library");
  assert.equal(measured.tracks.length, count);
  assert.equal(measured.tracks.find(track => track.id === gone.id).offline, true);
  await fits(page.locator(".table"));
  assert.ok(await grid.count() < 100, "The large library rendered too many rows");
  const scrolled = await page.locator(".table .trackrow").first().evaluate(el => {
    const scroller = el.closest(".scroll") ?? el.closest(".table");
    scroller.scrollTop = scroller.scrollHeight;
    return scroller.scrollHeight;
  });
  assert.ok(scrolled > 3000);
  await grid.first().waitFor();
  assert.ok(await page.locator(".track-library-table").evaluate(table => {
    const header = table.querySelector(".thead");
    return table.scrollTop > 0 &&
      Math.abs(header.getBoundingClientRect().top - table.getBoundingClientRect().top) < 1 &&
      getComputedStyle(header).position === "sticky";
  }), "The header stays visible after scrolling the large library");
  console.log("Library fixture", { count, visibleRows: await grid.count(), milliseconds: Math.round(performance.now() - started) });

  const search = page.getByRole("searchbox", { name: "Search", exact: true }).or(page.getByRole("textbox", { name: "Search", exact: true })).first();
  await checkInputs("Library");
  await search.fill("Srāva");
  await grid.first().getByText(longTitle, { exact: true }).waitFor();
  await grid.first().getByText(longTitle, { exact: true }).click();
  await fits(page.locator(".table"));
  const details = page.getByRole("complementary", { name: "Track details" });
  if (!await details.isVisible()) await button("Show details").click();
  await button("Matches", details).click();
  await checkInputs("Matches");
  await page.getByRole("searchbox", { name: "Search transition matches" }).fill("no-result-audit-001");
  assert.match(await details.textContent(), /no transition matches/i);
  await search.fill("not-a-library-track-001");
  await page.getByText(/No matching tracks/).first().waitFor();
  await button("Clear filters").click();
  await page.getByRole("status").getByRole("button", { name: "Undo", exact: true }).click();
  assert.equal(await search.inputValue(), "not-a-library-track-001");
  await search.clear();

  console.log("Library, Inspector and filter checks passed.");
  await open(names.empty);
  await page.getByText(/Find tracks in the track picker to start this/).waitFor();
  await open(names.single);
  assert.equal(await sequence.count(), 1);
  assert.equal(await sequence.getByRole("button", { name: /^Preview transition/ }).count(), 0);
  await open(names.playlist);
  await checkInputs("Track picker");
  const initial = await sequence.locator(".names strong").allTextContents();
  await sequence.first().getByRole("button", { name: "Remove from chapter", exact: true }).click();
  await sequence.nth(1).waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".sequence > .mini").length === 2);
  await sequence.first().locator(".names strong").click();
  const cueSaved = page.waitForResponse(response => response.url() === url + "/edit");
  await page.keyboard.press("m");
  assert.equal((await cueSaved).status(), 200);
  await page.locator(".toast").getByText(/Added a memory cue/).waitFor();
  assert.equal((await request("library")).tracks.find(({ id }) => id === second.id).cues.length, 1);
  const cueUndone = page.waitForResponse(response => response.url() === url + "/edit");
  await page.keyboard.press("Control+z");
  assert.equal((await cueUndone).status(), 200);
  assert.equal(await sequence.count(), 2);
  assert.equal((await request("library")).tracks.find(({ id }) => id === second.id).cues.length, 0);
  await page.keyboard.press("Control+z");
  await sequence.nth(2).waitFor();
  assert.deepEqual(await sequence.locator(".names strong").allTextContents(), initial);
  assert.deepEqual((await request("library")).tracks.find(({ id }) => id === first.id).cues, first.cues);

  async function cancelDrag(source) {
    for (let i = 0; i < 5; i++) {
      const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
      await source.dispatchEvent("dragstart", { dataTransfer });
      await page.waitForFunction(() => document.documentElement.dataset.drag === "tracks");
      await page.locator(".top").dispatchEvent("dragover", { dataTransfer });
      await page.keyboard.press("Escape");
      await page.locator(".top").dispatchEvent("drop", { dataTransfer });
      await source.dispatchEvent("dragend", { dataTransfer });
      await dataTransfer.dispose();
      assert.equal(await page.locator("[data-track-drop-active]").count(), 0);
      assert.equal(await page.locator("html").getAttribute("data-drag"), null);
    }
  }
  await cancelDrag(sequence.first());
  await sequence.first().locator(".reorder-grip").dragTo(sequence.last());
  await sequence.last().getByText(initial[0], { exact: true }).waitFor();
  await page.keyboard.press("Control+z");
  await sequence.first().getByText(initial[0], { exact: true }).waitFor();
  await sequence.first().locator(".names strong").click({ modifiers: [process.platform === "darwin" ? "Meta" : "Control"] });
  await sequence.nth(1).locator(".names strong").click({ modifiers: ["Shift"] });
  await page.getByRole("status", { name: "View status" }).getByText("2 tracks", { exact: true }).waitFor();
  if (!await details.isVisible()) await button("Show details").click();
  await details.getByText("2 tracks selected", { exact: true }).waitFor();
  await sequence.first().locator(".reorder-grip").dragTo(sequence.last());
  await sequence.first().getByText(initial[2], { exact: true }).waitFor();
  assert.deepEqual(await sequence.locator(".names strong").allTextContents(), [initial[2], ...initial.slice(0, 2)]);
  await page.keyboard.press("Control+z");
  await sequence.first().getByText(initial[0], { exact: true }).waitFor();

  console.log("Playlist undo and batch drag checks passed.");
  await open("All Tracks");
  await cancelDrag(grid.first());
  for (const [kind, selector] of [["canvas", ".set-stage [data-node]"], ["flow", ".flow-card"]]) {
    await open(names[kind]);
    const plate = page.locator(selector).first().locator("strong");
    await plate.scrollIntoViewIfNeeded();
    const original = (await request("library")).lists.find(list => list.id === kind);
    const box = await plate.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 18, { steps: 5 });
    await page.locator(".record-world.dragging").waitFor({ state: "attached" });
    await page.keyboard.press("Escape");
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 23);
    await page.mouse.up();
    await page.locator(".record-world.dragging").waitFor({ state: "detached" });
    assert.deepEqual((await request("library")).lists.find(list => list.id === kind), original);
  }
  await open(names.none);
  await cancelDrag(sequence.first());
  const preview = async () => {
    await sequence.getByRole("button", { name: /^Preview transition to / }).first().click();
    await dialog.waitFor();
  };
  await preview();
  assert.ok(await dialog.getByLabel("Beat sync", { exact: true }).isDisabled());
  await dialog.getByText(/No stable beat grid/).waitFor();
  await dialog.getByText(/Relative keys.*\/100/).waitFor();
  await dialog.locator(".mix-decks").waitFor();
  assert.equal(await dialog.getByRole("slider").count(), 1);
  assert.equal(await dialog.evaluate(el => getComputedStyle(el, "::backdrop").backdropFilter), "blur(3px)");
  await fits(dialog);
  const fade = dialog.getByRole("combobox", { name: "Transition duration", exact: true });
  const tail = dialog.getByRole("combobox", { name: "Play on", exact: true });
  assert.equal(await fade.textContent(), "6.5 seconds");
  assert.equal(await tail.textContent(), "9.5 seconds");
  await fade.click();
  await page.getByRole("option", { name: "4 bars", exact: true }).click();
  await dialog.getByText(/Adjust timing/).click();
  await checkInputs("Transition target");
  await dialog.getByRole("spinbutton", { name: "Target in seconds", exact: true }).fill("35.125");
  await button("Set target", dialog).click();
  await page.waitForFunction(() => [...document.querySelectorAll(".mix-wave > svg path")]
    .every(el => el.getAttribute("d").length > 40));
  await button("Save mix", dialog).click();
  await button("Reset saved mix", dialog).waitFor();
  const mixKey = JSON.stringify([first.id, second.id]);
  const { mixes } = await request("library");
  assert.equal(mixes[mixKey].bars, 4);
  assert.equal(mixes[mixKey].fadeSeconds, undefined);
  assert.equal(mixes[mixKey].tailSeconds, 9.5);
  assert.equal(mixes[mixKey].target, 35.125);
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: join(process.env.SHOT_DIR, "Srava-Transition-Preview-Restored.png") });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  const stoppedServer = once(app, "exit");
  app.kill("SIGKILL");
  await stoppedServer;
  url = await startServer();
  await page.goto(url);
  await open(names.none);
  await preview();
  await button("Reset saved mix", dialog).waitFor();
  assert.equal(await fade.textContent(), "4 bars");
  assert.equal(await tail.textContent(), "9.5 seconds");
  await page.keyboard.press("Escape");

  await open(names.partial);
  await preview();
  assert.ok(await dialog.getByLabel("Beat sync", { exact: true }).isDisabled());
  await dialog.getByText(/No stable beat grid/).waitFor();
  await fits(dialog);
  await page.keyboard.press("Escape");
  await open(names.jump);
  await preview();
  assert.ok(await dialog.getByLabel("Beat sync", { exact: true }).isDisabled());
  await dialog.getByText(/Tempo difference exceeds 12%/).waitFor();
  await page.keyboard.press("Escape");

  await open(names.paired);
  await preview();
  assert.ok(await dialog.getByLabel("Beat sync", { exact: true }).isEnabled());
  await button("Play crossfade", dialog).click();
  await button("Pause preview", dialog).waitFor();
  const seek = dialog.getByRole("slider", { name: "Seek transition" });
  for (const value of ["0.44", "2.34", "1.23", "3.9", "2.5"]) await seek.fill(value);
  await page.waitForFunction(() => document.querySelector(".mix-wave input").valueAsNumber >= 2.5);
  await button("Pause preview", dialog).click();
  const stopped = Number(await seek.inputValue());
  assert.ok(stopped >= 2.5 && stopped < 6, `Unexpected preview clock ${stopped}`);
  for (const [width, height, theme] of [[1440, 900, "srava-light"], [1440, 900, "ink"], [1280, 720, "paper"], [420, 670, "paper"]]) {
    await page.keyboard.press("Escape");
    const appearance = (await request("library")).appearance;
    await request("change", { action: "appearance", value: { ...appearance, style: theme } });
    await page.reload();
    await page.locator("html[data-style='" + theme + "']").waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    await open("All Tracks");
    await checkEnergy();
    await open(names.paired);
    await preview();
    await page.setViewportSize({ width, height });
    await fits(dialog);
    assert.equal(await dialog.evaluate(el => getComputedStyle(el, "::backdrop").backdropFilter), "blur(3px)");
    const contrast = await dialog.evaluate(el => {
      const canvas = document.createElement("canvas").getContext("2d");
      const linear = x => (x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      const luminance = (css) => {
        canvas.fillStyle = css;
        canvas.fillRect(0, 0, 1, 1);
        const rgb = canvas.getImageData(0, 0, 1, 1).data;
        return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
      };
      return [el, el.querySelector(".mix-caption"), el.querySelector(".actions .primary")].map(node => {
        const css = getComputedStyle(node);
        const background = css.backgroundColor === "rgba(0, 0, 0, 0)" ? getComputedStyle(el).backgroundColor : css.backgroundColor;
        const a = luminance(css.color) + 0.05, b = luminance(background) + 0.05;
        return Math.max(a, b) / Math.min(a, b);
      });
    });
    assert.ok(contrast.every(ratio => ratio >= 4.5), theme + " contrast " + contrast);
    if (process.env.SHOT_DIR && width === 420) {
      await page.waitForFunction(() => Array.from(document.querySelectorAll(".mix-wave > svg path"))
        .every(el => el.getAttribute("d").length > 40));
      await page.screenshot({ path: join(process.env.SHOT_DIR, "Srava-Transition-Preview-Restored-Narrow.png") });
    }
  }
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(names.playlist);
  const beforeDelete = (await request("library")).lists.find(list => list.id === "playlist");
  await button("Edit list").click();
  await checkInputs("Rename");
  await button("Delete").click();
  await page.getByRole("dialog").getByRole("button", { name: /delete|continue|confirm/i }).last().click();
  await page.getByRole("status").getByRole("button", { name: "Undo", exact: true }).click();
  assert.deepEqual((await request("library")).lists.find(list => list.id === "playlist"), beforeDelete);
  await open("Sources");
  await page.getByText("1 track offline. Track edits and set positions are kept.").waitFor();
  await button("Review folder").click();
  await page.getByText(/0 added.*0 moved.*1 offline/).waitFor();
  assert.ok(await button("Import 0 tracks").isDisabled());
  await button("Cancel").click();
  assert.deepEqual(errors, []);
  console.log("Deep audit passed", engine.name(), "editable fields checked", [...checkedInputs]);
} finally {
  library?.db.close();
  await browser?.close();
  if (app && app.exitCode === null) {
    const stopped = once(app, "exit");
    app.kill();
    await stopped;
  }
  await rm(home, { recursive: true, force: true });
}
