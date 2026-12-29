// Performance probe: 2,000 tracks. Reports load time, long tasks while searching, selecting, opening the inspector and
// scrolling, and frame times while scrolling. Fails only on gross regressions (BUDGET_* below).
// Usage: node build.mjs && node test/perf.mjs
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { Library } from "../server/library.mjs";
import { demo } from "../server/demo.mjs";

const COUNT = Number(process.env.TRACKS || 2000);
const BUDGET_LOAD_MS = 6000;
const BUDGET_BLOCKING_MS = 1500; // total blocking time of one interaction

const home = mkdtempSync(join(tmpdir(), "srava-perf-"));
{
  const library = new Library(home);
  const { tracks, lists } = demo();
  library.atomic(() => {
    for (let i = 0; i < COUNT; i++) {
      const base = tracks[i % tracks.length];
      library.save({
        ...base,
        id: `perf-${i}`,
        demo: false,
        title: `${base.title} ${i}`,
        artist: `${base.artist} ${i % 97}`,
        bpm: base.bpm + (i % 9) - 4,
      });
    }
    for (const list of lists) library.saveList({ ...list, demo: false });
  });
  library.setting("setupPending", false);
  library.db.close();
}
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, TAAL_HOME: home, PORT: "0", TAAL_REKORDBOX_DISCOVERY: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
const results = {};
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(30000);
  await page.addInitScript(() => {
    window.__long = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__long.push({ start: e.startTime, duration: e.duration });
    }).observe({ type: "longtask", buffered: true });
  });
  const started = Date.now();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.locator(".trackrow").first().waitFor().catch(async (e) => {
    console.error((await page.locator("body").innerText()).slice(0, 600));
    throw e;
  });
  results.loadMs = Date.now() - started;

  // Total blocking time (sum of long-task time above 50 ms) for one interaction, measured after it settles.
  async function blocking(name, action) {
    await page.waitForTimeout(300);
    const from = await page.evaluate(() => performance.now());
    const t0 = Date.now();
    await action();
    await page.waitForTimeout(400);
    const tbt = await page.evaluate(
      (from) => window.__long.filter((e) => e.start >= from).reduce((sum, e) => sum + Math.max(0, e.duration - 50), 0),
      from,
    );
    results[name] = { blockingMs: Math.round(tbt), wallMs: Date.now() - t0 - 400 };
  }

  const search = page.getByLabel("Search", { exact: true });
  await blocking("search", async () => {
    await search.click();
    await page.keyboard.type("Solar 1", { delay: 40 });
    await page.locator(".trackrow").first().waitFor();
  });
  await blocking("clearSearch", async () => {
    await search.fill("");
    await page.locator(".trackrow").nth(20).waitFor();
  });
  await blocking("select", async () => {
    for (let i = 0; i < 8; i++) await page.locator(".trackrow").nth(i).click({ position: { x: 200, y: 10 } });
  });
  await blocking("arrowKeys", async () => {
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowDown");
  });

  // Frame times while scrolling the list for two seconds.
  const scroll = await page.evaluate(async () => {
    const row = document.querySelector(".trackrow");
    let box = row?.parentElement;
    while (box && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement;
    if (!box) return null;
    const frames = [];
    let last = performance.now();
    const end = last + 2000;
    await new Promise((resolve) => {
      function step(now) {
        frames.push(now - last);
        last = now;
        box.scrollTop += 60;
        if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) box.scrollTop = 0;
        if (now < end) requestAnimationFrame(step);
        else resolve();
      }
      requestAnimationFrame(step);
    });
    frames.shift();
    frames.sort((a, b) => a - b);
    const pick = (q) => frames[Math.min(frames.length - 1, Math.floor(q * frames.length))];
    return {
      frames: frames.length,
      p50: Math.round(pick(0.5) * 10) / 10,
      p95: Math.round(pick(0.95) * 10) / 10,
      over50: frames.filter((f) => f > 50).length,
    };
  });
  results.scroll = scroll;
  await blocking("views", async () => {
    for (const name of ["Favorites", "Recently Added", "All Tracks"]) {
      await page.locator("nav, aside").getByRole("button", { name, exact: true }).first().click();
      await page.waitForTimeout(100);
    }
  });
  results.domNodes = await page.evaluate(() => document.getElementsByTagName("*").length);
  results.rowsInDom = await page.locator(".trackrow").count();
} finally {
  await browser?.close();
  server.kill();
  await once(server, "exit");
  rmSync(home, { recursive: true, force: true, maxRetries: 10 });
}
console.log(JSON.stringify(results, null, 1));
const slow = Object.entries(results).filter(([, v]) => v?.blockingMs > BUDGET_BLOCKING_MS);
if (results.loadMs > BUDGET_LOAD_MS || slow.length) {
  console.error("Over budget:", results.loadMs > BUDGET_LOAD_MS ? "load" : "", slow.map(([k]) => k).join(", "));
  process.exit(1);
}
