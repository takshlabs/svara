// Browser check for the basket. Run with `npm run test:basket-ui` (Chromium) or WEBKIT=1.
import { chromium, webkit } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { Library } from "../server/library.mjs";
import { seedSampleFixture } from "./sample-fixture.mjs";

const temp = mkdtempSync(join(tmpdir(), "svara-basket-ui-"));
seedSampleFixture(temp);
const lib = new Library(temp);
lib.setting("setupPending", false);
for (const [id, extra] of [
  ["canvas-set", { canvas: true, kind: "set" }],
  ["plain-list", { kind: "playlist" }],
])
  lib.saveList({
    id,
    name: id,
    folders: [],
    chapters: [{ name: "Tracks", ids: [], target: 0 }],
    ...extra,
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
  page.setDefaultTimeout(8000);
  await page.goto(url);
  const rows = page.locator(".table.list .trackrow");
  const title = (i) => rows.nth(i).locator(".names strong").innerText();
  const basket = page.getByRole("region", { name: "Basket" });
  const items = basket.locator("li");
  const toggle = page.locator(".basket-toggle");
  await rows.first().waitFor();
  const names = await Promise.all([0, 1, 2, 3].map(title));

  // From a row, then from the actions menu.
  await rows.nth(0).hover();
  await rows.nth(0).locator(".basket-add").click();
  await toggle.getByText("1", { exact: true }).waitFor();
  await rows.nth(1).click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Stage in Crate", exact: true })
    .click();
  await toggle.click();
  await items.nth(1).waitFor();

  // Drag in two selected rows together.
  for (const i of [2, 3]) await rows.nth(i).locator(".num").click();
  await rows.nth(2).locator(".names").dragTo(basket);
  await items.nth(3).waitFor();
  assert.deepEqual(await items.locator("strong").allInnerTexts(), names);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  // The basket is saved.
  await page.reload();
  await rows.first().waitFor();
  await toggle.click();
  assert.deepEqual(await items.locator("strong").allInnerTexts(), names);

  // Ctrl-click picks two; dragging one takes both onto the canvas, marked used.
  await page.getByRole("button", { name: "canvas-set" }).click();
  await page.locator(".set-stage").waitFor();
  for (const i of [0, 2])
    await items
      .nth(i)
      .locator(".basket-track")
      .click({ modifiers: ["ControlOrMeta"] });
  await basket.getByText("2 of 4 selected").waitFor();
  await items.nth(0).dragTo(page.locator(".set-stage"), {
    targetPosition: { x: 200, y: 60 },
  });
  await page.locator(".set-record").nth(1).waitFor();
  assert.deepEqual(await page.locator(".set-record > strong").allInnerTexts(), [
    names[0],
    names[2],
  ]);
  await basket.getByText("Used").nth(1).waitFor();
  assert.equal(await items.count(), 4, "placed tracks stay in the basket");

  // The basket stays reachable in the canvas's focus view.
  await page.getByRole("button", { name: "Focus view", exact: true }).click();
  await items.nth(1).dragTo(page.locator(".set-stage"), {
    targetPosition: { x: 200, y: 60 },
  });
  await page.locator(".set-record").nth(2).waitFor();
  await page.getByRole("button", { name: "Exit focus view" }).click();

  // Both picks also drop onto a playlist in the sidebar.
  const [saved] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith("/change")),
    items.nth(0).dragTo(page.getByRole("button", { name: "plain-list" })),
  ]);
  assert.equal(saved.postDataJSON().list.chapters[0].ids.length, 2);

  // Remove the picks, then empty the rest after confirming.
  await page
    .getByRole("button", { name: "Remove selected from basket" })
    .click();
  await toggle.getByText("2", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Empty basket" }).click();
  await page.locator("dialog .primary").click();
  await basket.getByText("Drag tracks here").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    `Basket UI passed in ${process.env.WEBKIT ? "WebKit" : "Chromium"}.`,
  );
} finally {
  await browser?.close();
  server.kill();
}
