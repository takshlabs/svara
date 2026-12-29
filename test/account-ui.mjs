import { chromium, webkit } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { Library } from "../server/library.mjs";
import { seedSampleFixture } from "./sample-fixture.mjs";
import { createCloud } from "./helpers/cloud.mjs";
const c = await createCloud({ CLOCK: Date.now }),
  server = await c.serve(),
  dir = mkdtempSync(join(tmpdir(), "svara-ui-"));
seedSampleFixture(dir);
const l = new Library(dir);
l.setting("setupPending", false);
l.createPlaceholder("faway", {
  title: "Other PC",
  artist: "Guest",
  duration: 20,
  tags: [],
  cues: [],
});
l.db.close();
const app = spawn(process.execPath, ["server/main.mjs"], {
  env: {
    ...process.env,
    TAAL_HOME: dir,
    PORT: "0",
    TAAL_REKORDBOX_DISCOVERY: "0",
    TAAL_VAULT: "memory",
    SVARA_CLOUD_URL: server.url,
    SVARA_PASS_KEY: c.publicKey,
  },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser, page;
try {
  const url = String((await once(app.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e);
  });
  page.setDefaultTimeout(5000);
  await page.goto(url);
  const btn = (name) =>
    page.getByRole("dialog").getByRole("button", { name, exact: true });
  // Signed out, the start screen comes first; sign in with an emailed code.
  const start = (name) => page.getByRole("button", { name, exact: true });
  await start("Email me a code").click();
  const email = "ui@example.org";
  await page.getByLabel("Email", { exact: true }).fill(email);
  await start("Send code").click();
  await page.getByLabel("Six-digit code").waitFor();
  await page.getByLabel("Six-digit code").fill(c.lastCode(email));
  await start("Sign in").click();
  await page.locator(".trackrow").first().waitFor();
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("tab", { name: "Account" }).or(btn("Account")).first().click();
  await page.getByText(/Trial —/).waitFor();
  await btn("Sync now").click();
  await page.getByText(/^Synced/).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".planbar").waitFor({ state: "hidden" });
  await page.getByLabel("Search", { exact: true }).fill("Other PC");
  const row = page.locator(".trackrow").filter({ hasText: "Other PC" });
  await row.getByText(/Not on this device/).waitFor();
  await row.dblclick();
  await page.getByText(/This track is not on this computer/).waitFor();
  await page.getByLabel("On this computer").click();
  await row.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log(
    browser.browserType().name(),
    "account and placeholder checks passed",
  );
} catch (e) {
  console.error((await page?.locator("body").innerText())?.slice(-850));
  throw e;
} finally {
  await browser?.close();
  app.kill();
  await once(app, "exit");
  await server.close();
  rmSync(dir, { recursive: true, force: true });
}
