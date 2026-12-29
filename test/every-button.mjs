// Clicks every visible, enabled control in every main view of both window layouts and fails on page errors,
// console errors and server errors. Native pickers, Finder/Explorer and the browser launcher are stubbed.
// Usage: node build.mjs && node test/every-button.mjs   (LAYOUTS=legacy or linear to run one layout)
import { chromium, webkit } from "playwright";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { seedSampleFixture } from "./sample-fixture.mjs";

// Controls that would end the run or have no effect in a browser: they are covered by flow tests instead.
const SKIP = [
  /^(Delete|Remove|Clear|Forget|Reset library|Erase)\b/i, // destructive: covered by library tests
  /Sign out|Delete account/i,
  /^Quit|^Close window/i,
];
const CONTROL = [
  "button",
  "[role=button]",
  "[role=tab]",
  "[role=menuitem]",
  "[role=menuitemradio]",
  "[role=menuitemcheckbox]",
  "[role=switch]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=combobox]",
  "input[type=checkbox]",
  "input[type=radio]",
  "summary",
].join(",");

const home = mkdtempSync(join(tmpdir(), "srava-crawl-"));
seedSampleFixture(home);
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, TAAL_HOME: home, PORT: "0", TAAL_REKORDBOX_DISCOVERY: "0" },
  stdio: ["ignore", "pipe", "pipe"],
});
const serverErrors = [];
server.stderr.on("data", (d) => {
  const text = String(d);
  if (!/ExperimentalWarning|trace-warnings/.test(text)) serverErrors.push(text.trim());
});

const failures = [];
let clicked = 0;
let shots = 0;
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  let where = "start";
  page.on("pageerror", (e) => failures.push(`[pageerror] ${where}: ${e.message}`));
  page.on("console", (m) => {
    // 4xx answers are handled in the UI (for example a preview of a fixture without audio).
    if (m.type() === "error" && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text()))
      failures.push(`[console] ${where}: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) failures.push(`[http ${r.status()}] ${where}: ${r.url()}`);
  });
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  page.on("popup", (p) => p.close().catch(() => {}));
  // Native pickers answer as if cancelled; reveal and external pages do nothing.
  await page.route(/\/pick$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "null" }));
  await page.route(/\/reveal$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }));
  await page.route(/^https:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());

  await page.goto(url, { timeout: 30000, waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Skip for now", exact: true }).click({ timeout: 30000 });
  await page.locator(".trackrow").first().waitFor({ timeout: 30000 });

  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const settle = async () => {
    await page.keyboard.press("Escape").catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(60);
  };
  async function setLayout(mode) {
    await page.evaluate((mode) => {
      const saved = JSON.parse(localStorage.getItem("srava.shell.v1") || "{}");
      localStorage.setItem("srava.shell.v1", JSON.stringify({ ...saved, mode }));
    }, mode);
    await page.reload({ timeout: 30000, waitUntil: "domcontentloaded" });
    await page.locator(".trackrow").first().waitFor({ timeout: 30000 });
  }
  const sidebar = (name) => async () => {
    await settle();
    // An earlier click may have collapsed the sidebar (the choice is remembered): open it again.
    const toggle = page.getByRole("button", { name: "Toggle sidebar", exact: true }).first();
    if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
    await page.locator("nav, aside").getByRole("button", { name, exact: true }).first().click();
    await page.waitForTimeout(150);
  };
  const viewMode = (name) => async () => {
    await sidebar("All Tracks")();
    const b = page.getByRole("button", { name, exact: true });
    if (await b.count()) await b.first().click();
    await page.waitForTimeout(150);
  };
  const inspectorTab = (name) => async () => {
    await sidebar("All Tracks")();
    await page.locator(".trackrow").first().click({ position: { x: 200, y: 20 } });
    if (!(await page.locator(".inspector").count())) await page.keyboard.press("i");
    await page.getByRole("tab", { name, exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(150);
  };
  const settingsTab = (name) => async () => {
    await settle();
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.getByRole("tab", { name, exact: true }).or(button(name)).first().click().catch(() => {});
    await page.waitForTimeout(150);
  };
  const firstList = (heading) => async () => {
    await settle();
    const items = page.locator("nav, aside").locator(`[data-list-kind=${heading}], .lists button`);
    if (await items.count()) await items.first().click();
    await page.waitForTimeout(150);
  };
  const open = (name) => async () => {
    await sidebar("All Tracks")();
    await button(name).click().catch(() => {});
    await page.waitForTimeout(200);
  };
  const views = {
    "All Tracks": sidebar("All Tracks"),
    "Vinyl Grid": viewMode("Vinyl Grid"),
    "Crate Table": viewMode("Crate Table"),
    "Compact list": viewMode("Compact list"),
    Favorites: sidebar("Favorites"),
    "Recently Added": sidebar("Recently Added"),
    Sources: sidebar("Sources"),
    "Scatter Map": sidebar("Scatter Map"),
    "Track Graph": sidebar("Track Graph"),
    "Auto Groups": sidebar("Auto Groups"),
    "First list": firstList("list"),
    "Inspector Overview": inspectorTab("Overview"),
    "Inspector Cues": inspectorTab("Cues"),
    "Inspector Matches": inspectorTab("Matches"),
    "Inspector Analysis": inspectorTab("Analysis"),
    Queue: open("Queue"),
    "Import Music": open("Import Music"),
    "Track actions": async () => {
      await sidebar("All Tracks")();
      await page.locator(".trackrow").first().hover();
      await page.locator(".trackrow").first().getByRole("button", { name: /^(More|Actions for)/ }).first().click().catch(() => {});
      await page.waitForTimeout(150);
    },
    "Settings Appearance": settingsTab("Appearance"),
    "Settings Library": settingsTab("Library"),
    "Settings Shortcuts": settingsTab("Shortcuts"),
    "Command palette": async () => {
      await sidebar("All Tracks")();
      await page.keyboard.press("Control+k");
      await page.waitForTimeout(200);
    },
  };

  const label = (el) =>
    el.evaluate((e) =>
      (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || e.getAttribute("name") || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60),
    );
  async function controls() {
    return page.locator(CONTROL).evaluateAll((els) =>
      els
        .map((e, index) => {
          const r = e.getBoundingClientRect();
          const style = getComputedStyle(e);
          const visible = r.width > 0 && r.height > 0 && style.visibility !== "hidden" && style.display !== "none";
          const enabled = !e.disabled && e.getAttribute("aria-disabled") !== "true";
          const name = (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || e.getAttribute("name") || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 60);
          // Repeated items (rows, tiles, list entries): only the first two are clicked.
          const item = e.closest("[role=row], .trackrow, .tile, li");
          const repeat = item && item.parentElement ? [...item.parentElement.children].indexOf(item) > 1 : false;
          return { index, visible: visible && !repeat, enabled, name, role: e.getAttribute("role") || e.tagName.toLowerCase() };
        })
        .filter((c) => c.visible && c.enabled && c.name),
    );
  }

  const layouts = (process.env.LAYOUTS || "legacy,linear").split(",");
  for (const layout of layouts) {
    await setLayout(layout);
    // Controls shared by many views (top bar, sidebar, player) are clicked once per layout.
    const seen = new Set();
    for (const [view, go] of Object.entries(views)) {
      where = `${layout} / ${view}`;
      await go();
      const before = seen.size;
      const list = await controls();
      for (const c of list) {
        const key = c.role + ":" + c.name.replace(/\d+/g, "#");
        if (seen.has(key) || SKIP.some((re) => re.test(c.name))) continue;
        seen.add(key);
        where = `${layout} / ${view} / ${c.role} "${c.name}"`;
        try {
          await go();
          const all = page.locator(CONTROL);
          // Find the control again by role and name: the DOM can change between clicks.
          const items = await controls();
          const match = items.find((i) => i.role === c.role && i.name === c.name);
          if (!match) continue;
          const target = all.nth(match.index);
          if ((await label(target)) !== c.name) continue;
          await target.click({ timeout: 1500, trial: false }).catch(async () => {
            await target.click({ timeout: 1500, force: true });
          });
          clicked++;
          await page.waitForTimeout(120);
          const alive = await page.locator("#root *").count();
          if (!alive) {
            failures.push(`[blank] ${where}: the app rendered nothing`);
            await page.reload({ timeout: 30000, waitUntil: "domcontentloaded" });
            await page.locator(".trackrow").first().waitFor({ timeout: 30000 });
          }
        } catch (e) {
          failures.push(`[click] ${where}: ${e.message.split("\n")[0]}`);
          if (shots < 6) await page.screenshot({ path: join(tmpdir(), `srava-every-button-${++shots}.png`) }).catch(() => {});
          await page.reload({ timeout: 30000, waitUntil: "domcontentloaded" }).catch(() => {});
          await page.locator(".trackrow").first().waitFor({ timeout: 30000 }).catch(() => {});
        }
      }
      console.log(`${layout} / ${view}: ${seen.size - before} new controls`);
    }
  }
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 10 });
}
for (const e of serverErrors) failures.push(`[server] ${e}`);
const report = join(tmpdir(), "srava-every-button.txt");
writeFileSync(report, failures.join("\n") + "\n");
console.log(`Clicked ${clicked} controls. ${failures.length} problems. Report: ${report}`);
if (failures.length) {
  for (const f of [...new Set(failures)].slice(0, 80)) console.log(f);
  process.exit(1);
}
