import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

assert.equal(process.platform, "win32", "Run installer QA on Windows.");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "Use a disposable GitHub-hosted runner.");
const [candidate, candidateVersion, baseline, baselineVersion] = process.argv.slice(2);
assert.ok(candidate && candidateVersion && baseline && baselineVersion, "Provide both installers and their versions.");
assert.notEqual(candidateVersion, baselineVersion, "Use a previous version for the upgrade test.");

const local = process.env.LOCALAPPDATA;
const program = join(local, "Programs", "Srava");
const app = join(program, "Svara.exe");
const resources = join(program, "resources");
const library = join(local, "Svara");
const profile = join(local, "Svara Desktop");
const database = join(library, "library.sqlite");
const shortcut = join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Srāva.lnk");
const fixtureTitle = "Srava release upgrade fixture";
const port = 9300 + Math.floor(Math.random() * 500);

for (const path of [program, library, profile, shortcut]) {
  assert.ok(!existsSync(path), "The runner already has a Srāva installation or library.");
}

function powershell(script) {
  return execFileSync("pwsh.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    timeout: 30000,
  }).trim();
}

function install(executable, version) {
  execFileSync(resolve(executable), ["/S"], { timeout: 120000 });
  assert.ok(existsSync(app), "The installer did not create Svara.exe.");
  assert.ok(existsSync(shortcut), "The installer did not create the Start menu shortcut.");
  const installedVersion = powershell(
    "(Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Srava').DisplayVersion",
  );
  assert.equal(installedVersion, version);
}

async function uninstall() {
  execFileSync(join(program, "Uninstall.exe"), ["/S"], { timeout: 60000 });
  for (let attempt = 0; attempt < 80 && (existsSync(program) || existsSync(shortcut)); attempt++) {
    await wait(250);
  }
  assert.ok(!existsSync(program) && !existsSync(shortcut), "The uninstaller left the program or shortcut.");
  assert.ok(existsSync(database), "The uninstaller removed the library.");
}

async function checkWebView(verify) {
  const child = spawn(app, [], {
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port },
    stdio: "ignore",
  });
  let browser;
  try {
    for (let attempt = 0; attempt < 80 && !browser; attempt++) {
      assert.equal(child.exitCode, null, "The app quit before WebView2 opened.");
      browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, { timeout: 1000 }).catch(() => null);
      if (!browser) await wait(500);
    }
    assert.ok(browser, "WebView2 did not start.");
    let page;
    for (let attempt = 0; attempt < 40 && !page; attempt++) {
      page = browser.contexts()[0]?.pages().find((tab) => tab.url().startsWith("https://svara.invalid/"));
      if (!page) await wait(250);
    }
    assert.ok(page, "The app page did not load.");
    page.setDefaultTimeout(20000);
    await page.waitForLoadState();
    assert.equal(await page.title(), "Srāva");
    await verify(page);
  } finally {
    await browser?.close().catch(() => {});
    powershell(
      "$app = Get-Process -Id " + child.pid + " -ErrorAction SilentlyContinue; " +
      "if ($app) { $null = $app.CloseMainWindow(); if (!$app.WaitForExit(15000)) { $app.Kill(); throw 'The app did not close.' } }",
    );
  }
}

function seedPreviousLibrary() {
  const libraryUrl = pathToFileURL(join(resources, "server", "library.mjs")).href;
  const seed = `
    import { Library } from ${JSON.stringify(libraryUrl)};
    const library = new Library(process.argv[1]);
    library.createPlaceholder("release-qa-track", { title: process.argv[2], artist: "Release QA", duration: 120, tags: [], cues: [] });
    library.setting("setupPending", false);
    library.db.close();
  `;
  execFileSync(join(resources, "bin", "node.exe"), [
    "--input-type=module", "-e", seed, library, fixtureTitle,
  ], { timeout: 30000 });
}

install(candidate, candidateVersion);
await checkWebView(async (page) => {
  const steps = page.locator(".getting-started-step");
  await steps.nth(3).waitFor();
  assert.equal(await steps.count(), 4);
});
console.log("The draft installer opened the first-run checklist.");
await uninstall();
for (const path of [library, profile]) {
  rmSync(path, { recursive: true, force: true, maxRetries: 15, retryDelay: 250 });
}

install(baseline, baselineVersion);
seedPreviousLibrary();
const oldFile = join(resources, "release-qa-old-file.txt");
writeFileSync(oldFile, "old release resource");
install(candidate, candidateVersion);
assert.ok(!existsSync(oldFile), "The upgrade left an old app resource.");
await checkWebView(async (page) => {
  await page.locator(".trackrow").filter({ hasText: fixtureTitle }).waitFor();
});
await uninstall();
console.log("The upgrade preserved the previous library. Uninstall removed the app and retained its data.");
