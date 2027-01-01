import { chromium, webkit } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { seedSampleFixture } from "./sample-fixture.mjs";
const temp = mkdtempSync(join(tmpdir(), "taal-ui-"));
seedSampleFixture(temp);
const server = spawn(process.execPath, ["server/main.mjs"], {
  cwd: process.env.SRAVA_TEST_RESOURCES || process.cwd(),
  env: {
    ...process.env,
    TAAL_HOME: temp,
    PORT: "0",
    TAAL_REKORDBOX_DISCOVERY: "0",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
console.log(temp);
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: process.env.REDUCED_MOTION ? "reduce" : "no-preference",
  });
  const errors = [];
  page.on("response", async (r) => {
    if (r.status() >= 400) console.log(r.url(), await r.text().catch(() => ""));
  });
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log(msg.text());
  });
  page.setDefaultTimeout(5000);
  await page.goto(url);
  const btn = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await btn("Skip for now");
  const row = page.locator(".table.list .trackrow"),
    key = (k) => page.keyboard.press(k);
  await row.first().waitFor();
  await page.mouse.move(1, 1);
  // The loaded track uses the table's active tint, taken from the style (docs/TRACK-TABLE.md).
  const [style, token] = await row.first().evaluate((el) => {
    const probe = document.createElement("i");
    probe.style.background = "var(--tt-active)";
    el.parentElement.append(probe);
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [getComputedStyle(el).backgroundColor, value];
  });
  assert.equal(style, token);
  assert.notEqual(style, "rgba(0, 0, 0, 0)");
  await row.first().locator(".names").click();
  await row
    .nth(3)
    .locator(".names")
    .click({ modifiers: ["Shift"] });
  const bar = page.getByRole("toolbar", { name: "Selected tracks" });
  await bar.getByText("4 selected").waitFor();
  await btn("Tag / BPM");
  await page.getByLabel("Add tag", { exact: true }).fill("qa check");
  await btn("Apply");
  await bar.getByText("Tag / BPM").waitFor();
  await key("q");
  await key("ControlOrMeta+Shift+q");
  await page.locator(".queue-list li").nth(3).waitFor();
  assert.equal(await page.locator(".queue-list li").count(), 4);
  await key("j");
  await key("ArrowDown");
  await page.locator(".queue-list li:nth-child(2) .queue-play:focus").waitFor();
  await key("k");
  await page.locator(".queue-list li:first-child .queue-play:focus").waitFor();
  await key("Escape");
  await page.locator(".workspace-drawer").waitFor({ state: "detached" });
  await key("Escape");
  await bar.waitFor({ state: "detached" });
  await row.nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Inspect cues" }).click();
  await page.locator(".cue").first().waitFor();
  await key("ControlOrMeta+i");
  await page.locator(".inspector").waitFor({ state: "detached" });
  await key("ControlOrMeta+Backslash");
  await page.locator(".shell.collapsed").waitFor();
  await key("ControlOrMeta+k");
  await page.getByRole("listbox", { name: "Commands" }).waitFor();
  const search = page.getByRole("textbox", { name: "Search", exact: true });
  await search.fill("key:8A bpm:123-124");
  await row.first().waitFor();
  for (const item of await row.all())
    assert.equal(await item.locator(".col-key").innerText(), "8A");
  await search.fill("> Go to Track Graph");
  await key("Enter");
  const nodes = page.locator(".graph-node");
  await nodes.first().click({ modifiers: ["Meta"] });
  await nodes.nth(1).click({ modifiers: ["Meta"] });
  await bar.getByText("2 selected").waitFor();
  await key("Escape");
  await key("ControlOrMeta+k");
  await search.fill("> Go to Scatter Map");
  await key("Enter");
  await page.locator(".scatter-canvas canvas").waitFor();
  await key("ControlOrMeta+k");
  await search.fill("> Toggle 1-bit artwork");
  await key("Enter");
  await page
    .locator('button[aria-label="1-bit artwork"][aria-pressed=true]')
    .waitFor();
  // Check that the saved order survives a reload and reaches the XML exporter.
  await btn("All Tracks");
  await btn("Queue");
  const titles = await page
    .locator(".queue-list .names strong")
    .allTextContents();
  await btn("Save queue as DJ set");
  await page.locator("dialog input").fill("Weekend session");
  await btn("Create");
  await page.getByRole("heading", { name: "Weekend session" }).waitFor();
  await page.reload();
  await btn("Weekend session");
  await page.locator(".sequence .mini").nth(3).waitFor();
  assert.deepEqual(
    await page.locator(".sequence .mini .names strong").allTextContents(),
    titles,
  );
  await key("ControlOrMeta+k");
  await page
    .getByRole("searchbox", { name: "Find a track to add" })
    .fill("> Export set to Rekordbox");
  const download = page.waitForEvent("download");
  await key("Enter");
  assert.equal((await download).suggestedFilename(), "Weekend session.xml");
  await btn("All Tracks");
  await search.fill("qa check");
  await row.first().waitFor();
  assert.equal(await row.count(), 4);
  assert.deepEqual(errors, []);
  console.log("Workspace actions and shortcuts passed");
} finally {
  await browser?.close();
  // Windows keeps the library files locked until the service exits.
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(temp, { recursive: true, force: true });
}
