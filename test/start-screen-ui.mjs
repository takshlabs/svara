// Start screen: password sign-in, create account, forgot password, email code, Google (system browser + loopback),
// Stay signed in, offline banner, keyboard path and the two window sizes.
// Usage: node build.mjs && node test/start-screen-ui.mjs
import { chromium, webkit } from "playwright";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { Library } from "../server/library.mjs";
import { seedSampleFixture } from "./sample-fixture.mjs";
import { createCloud } from "./helpers/cloud.mjs";

const CLIENT_ID = "client-123.apps.googleusercontent.com";
const b64url = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const c = await createCloud({
  CLOCK: Date.now,
  GOOGLE_CLIENT_ID: CLIENT_ID,
  GOOGLE_CLIENT_SECRET: "shh",
  GOOGLE_FETCH: async () =>
    Response.json({
      id_token: `${b64url({ alg: "RS256" })}.${b64url({
        iss: "https://accounts.google.com",
        aud: CLIENT_ID,
        sub: "77",
        email: "google-ui@example.org",
        email_verified: true,
        exp: Math.floor(Date.now() / 1000) + 3600,
      })}.c2ln`,
    }),
});
const cloud = await c.serve();
const dirs = [];
const apps = [];

async function startApp({ cloudUrl = cloud.url } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "svara-start-"));
  dirs.push(dir);
  seedSampleFixture(dir);
  const l = new Library(dir);
  l.setting("setupPending", false);
  l.db.close();
  const launches = join(dir, "launches.txt");
  const app = spawn(process.execPath, ["server/main.mjs"], {
    env: {
      ...process.env,
      TAAL_HOME: dir,
      PORT: "0",
      TAAL_REKORDBOX_DISCOVERY: "0",
      TAAL_VAULT: "memory",
      TAAL_LAUNCH_LOG: launches,
      SVARA_CLOUD_URL: cloudUrl,
      SVARA_PASS_KEY: c.publicKey,
      SVARA_GOOGLE_CLIENT_ID: CLIENT_ID,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  apps.push(app);
  const url = String((await once(app.stdout, "data"))[0]).trim();
  return { url, launches };
}

let browser, page;
const pageErrors = [];
try {
  const { url, launches } = await startApp();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => (errors.push(e.message), pageErrors.push(e.stack)));
  page.setDefaultTimeout(8000);
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const heading = (name) => page.getByRole("heading", { name, exact: true }).waitFor();
  const library = () => page.locator(".trackrow").first().waitFor();
  async function signOut() {
    await page.evaluate(() =>
      fetch("/account/signout", { method: "POST", headers: { "X-Taal": "1" }, body: "{}" }),
    );
    await page.reload();
    await heading("Sign in to Srāva");
  }

  // 1. First run: the start screen, never the library.
  await page.goto(url);
  await heading("Sign in to Srāva");
  assert.equal(await page.locator(".trackrow").count(), 0);
  assert.equal(await page.getByLabel("Email", { exact: true }).getAttribute("autocomplete"), "username");
  assert.equal(await page.getByLabel("Password", { exact: true }).getAttribute("autocomplete"), "current-password");
  await btn("Continue with Google").waitFor();
  assert(await page.getByLabel("Stay signed in").isChecked());

  // 2. Create an account: email + new password, then the emailed code.
  const email = "start@example.org";
  await btn("Create account").click();
  await heading("Create your account");
  assert.equal(await page.getByLabel("Create a password").getAttribute("autocomplete"), "new-password");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Create a password").fill("short");
  await page.getByRole("button", { name: "Create account" }).last().click();
  await page.getByText("Use at least 10 characters for your password.").waitFor();
  await page.getByLabel("Create a password").fill("a long enough password");
  await page.getByLabel("Create a password").press("Enter");
  await page.getByLabel("Six-digit code").waitFor();
  await page.getByText(`We sent a code to ${email}`).waitFor();
  await page.getByLabel("Six-digit code").fill(c.lastCode(email));
  await btn("Verify and start").click();
  await library();
  await signOut();

  // 3. Password sign-in; a wrong password shows the shared error; show/hide works.
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("not the password");
  await btn("Sign in").click();
  await page.getByText("Email or password is incorrect.").waitFor();
  await btn("Show password").click();
  assert.equal(await page.getByLabel("Password", { exact: true }).getAttribute("type"), "text");
  await btn("Hide password").click();
  await page.getByLabel("Password", { exact: true }).fill("a long enough password");
  await page.getByLabel("Password", { exact: true }).press("Enter");
  await library();
  await signOut();

  // 4. Forgot password: code + new password, then sign in with it.
  c.db.exec("DELETE FROM limits"); // the one-code-a-minute limit is covered by cloud tests
  await page.getByLabel("Email", { exact: true }).fill(email);
  await btn("Forgot password?").click();
  await heading("Reset your password");
  await btn("Send code").click();
  await page.getByText(`We sent a code to ${email}`).waitFor();
  await page.getByLabel("Six-digit code").fill(c.lastCode(email));
  await page.getByLabel("New password").fill("another long password");
  await btn("Save password and sign in").click();
  await library();
  await signOut();

  // 5. Email code sign-in with Stay signed in off: the hint appears and the session is not kept.
  await btn("Email me a code").click();
  await heading("Sign in with a code");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Stay signed in").uncheck();
  await page.getByText("You'll need the internet to open Srāva next time.").waitFor();
  c.db.exec("DELETE FROM limits");
  await btn("Send code").click();
  await page.getByText(`We sent a code to ${email}`).waitFor();
  await page.getByLabel("Six-digit code").fill(c.lastCode(email));
  await btn("Sign in").click();
  await library();
  const info = await page.evaluate(() =>
    fetch("/account", { method: "POST", headers: { "X-Taal": "1" }, body: "{}" }).then((r) => r.json()),
  );
  assert.equal(info.persistent, false);
  await signOut();

  // 6. Google: the system browser gets an S256 request; the loopback callback signs in.
  await btn("Continue with Google").click();
  await page.getByText("Finish signing in with Google in your browser.").waitFor();
  let auth;
  for (let i = 0; i < 50 && !auth; i++) {
    if (existsSync(launches)) auth = readFileSync(launches, "utf8").trim().split("\n").at(-1);
    if (!auth) await new Promise((r) => setTimeout(r, 100));
  }
  const params = new URL(auth).searchParams;
  assert.equal(params.get("code_challenge_method"), "S256");
  const back = new URL(params.get("redirect_uri"));
  back.searchParams.set("state", params.get("state"));
  back.searchParams.set("code", "ui-code");
  assert.equal((await fetch(back)).status, 200);
  await library();
  await signOut();

  // Google cancel returns to the form.
  await btn("Continue with Google").click();
  await btn("Cancel").click();
  await page.getByText("Google sign-in was cancelled.").waitFor();
  await btn("Continue with Google").waitFor();

  // 7. Keyboard only: Tab from email reaches the password, Enter submits.
  await page.reload();
  await heading("Sign in to Srāva");
  await page.getByLabel("Email", { exact: true }).focus();
  await page.keyboard.type(email);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("autocomplete")), "current-password");
  await page.keyboard.type("another long password");
  await page.keyboard.press("Enter");
  await library();
  await signOut();

  // 8. Narrow window: the artwork becomes a header band and the card still fits.
  await page.setViewportSize({ width: 820, height: 700 });
  const art = await page.locator(".start-art").boundingBox();
  assert(art.height <= 160 && art.width >= 800, "artwork collapses to a band");
  const card = await page.locator(".start-card").boundingBox();
  assert(card.x >= 0 && card.x + card.width <= 820);
  await page.screenshot({ path: join(tmpdir(), "srava-start-820.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: join(tmpdir(), "srava-start-1440.png") });

  // 9. Offline: a banner, no Google button, and an inline error on submit.
  const offline = await startApp({ cloudUrl: "http://127.0.0.1:9" });
  await page.goto(offline.url);
  await page.getByText("You're offline. Connect to the internet to sign in.").waitFor();
  assert.equal(await btn("Continue with Google").count(), 0);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("another long password");
  await btn("Sign in").click();
  await page.locator(".start-error").filter({ hasText: /internet/i }).waitFor();

  assert.deepEqual(errors, []);
  console.log(browser.browserType().name(), "start screen checks passed");
} catch (e) {
  console.error(pageErrors.join("\n"));
  console.error((await page?.locator("body").innerHTML().catch(() => ""))?.slice(0, 900));
  await page?.screenshot({ path: join(tmpdir(), "srava-start-fail.png") }).catch(() => {});
  throw e;
} finally {
  await browser?.close();
  for (const app of apps) {
    app.kill();
    await once(app, "exit").catch(() => {});
  }
  await cloud.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
}
