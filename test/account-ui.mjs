import { chromium, webkit } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { albumBlocker, importReferenceLibrary } from "./helpers/reference-library.mjs";
import { createCloud } from "./helpers/cloud.mjs";

if (process.env.CI && albumBlocker) {
  console.warn(albumBlocker);
  process.exit(0);
}
const dir = mkdtempSync(join(tmpdir(), "srava-release-ui-"));
const cloud = await createCloud({ CLOCK: Date.now });
let app, server, browser, page;
const email = "ui@example.org";
try {
  const count = await importReferenceLibrary(dir, { finishSetup: true });
  server = await cloud.serve();
  app = spawn(process.execPath, ["server/main.mjs"], {
    env: {
      ...process.env, TAAL_HOME: dir, PORT: "0", TAAL_REKORDBOX_DISCOVERY: "0",
      TAAL_VAULT: "memory", SVARA_CLOUD_URL: server.url, SVARA_PASS_KEY: cloud.publicKey,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [line] = await Promise.race([
    once(app.stdout, "data"),
    once(app, "exit").then(([code]) => assert.fail("Local service stopped: " + code)),
  ]);
  const url = String(line).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  const button = name => page.getByRole("button", { name, exact: true });

  await page.goto(url);
  await page.getByRole("heading", { name: "Welcome to Srāva" }).waitFor();
  if (process.env.SRAVA_TEST_SCREENSHOTS)
    await page.screenshot({ path: join(process.env.SRAVA_TEST_SCREENSHOTS, "welcome.png") });
  await button("Email me a code").click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await button("Send code").click();
  await page.getByLabel("Six-digit code").waitFor();
  await page.getByLabel("Six-digit code").fill(cloud.lastCode(email));
  await button("Sign in").click();
  await page.getByRole("heading", { name: "Welcome back" }).waitFor();
  await page.getByText(new RegExp(count + " tracks ready")).waitFor();
  await page.getByLabel("Auto-open library next time").check();
  await page.getByRole("heading", { name: "Welcome back" }).waitFor();
  if (process.env.SRAVA_TEST_SCREENSHOTS)
    await page.screenshot({ path: join(process.env.SRAVA_TEST_SCREENSHOTS, "welcome-back.png") });
  await button("Open Library").focus();
  await page.keyboard.press("Enter");
  await page.locator(".trackrow").first().waitFor();
  await page.reload();
  await page.locator(".trackrow").first().waitFor();
  await button("User account").click();
  await button("Account & Profile").click();
  await page.getByText("Active devices and sessions").waitFor();
  await page.getByLabel("Display name").fill("Test DJ");
  await button("Save profile").click();
  await button("Subscription & Billing").click();
  await page.getByText("Invoices and receipts").waitFor();
  if (process.env.SRAVA_TEST_SCREENSHOTS)
    await page.screenshot({ path: join(process.env.SRAVA_TEST_SCREENSHOTS, "billing.png") });
  await button("Startup & Privacy").click();
  const [exported] = await Promise.all([
    page.waitForEvent("download"),
    button("Export account data").click(),
  ]);
  assert.equal(exported.suggestedFilename(), "Srava-account.json");
  assert.equal(await exported.failure(), null);
  const autoOpenSaved = page.waitForResponse(response => response.url() === url + "/account/startup");
  await page.getByLabel("Auto-open library when signed in").click();
  assert.equal((await (await autoOpenSaved).json()).autoOpen, false);
  await page.keyboard.press("Escape");

  cloud.db.exec("UPDATE users SET trial_end=0");
  const result = await page.request.post(url + "/account/refresh", { headers: { "X-Taal": "1" }, data: {} });
  assert.equal((await result.json()).entitlement.entitled, false);
  const local = await page.request.post(url + "/library", { headers: { "X-Taal": "1" }, data: {} });
  const { tracks } = await local.json();
  const audio = await page.request.get(url + "/audio?id=" + tracks[0].id, { headers: { Range: "bytes=0-99" } });
  assert.equal(audio.status(), 206, "Local audio plays after the trial");
  await button("User account").click();
  await button("Sign out").click();
  await button("Confirm sign out").click();
  await button("Open local library").click();
  assert.equal(await page.locator(".trackrow").count(), count);
  assert.deepEqual(errors, []);
  console.log(browser.browserType().name() + ": startup, account, local playback and sign-out passed.");
} catch (error) {
  console.error((await page?.locator("body").innerText())?.slice(0, 1200));
  throw error;
} finally {
  await browser?.close();
  if (app && app.exitCode == null && app.signalCode == null) {
    const stopped = once(app, "exit");
    app.kill();
    await stopped;
  }
  await server?.close();
  cloud.db.close();
  rmSync(dir, { recursive: true, force: true });
}
