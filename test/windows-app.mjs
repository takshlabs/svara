// End-to-end check of the Windows app installer (npm run windows / windows:dev).
// Usage: node test/windows-app.mjs [release/Srava-Windows-Setup.exe]
// Installs the build, drives the WebView2 page over DevTools and the native dialogs over
// UI Automation, then uninstalls. It refuses to run if a Srāva library already exists.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { demo, render } from "../server/demo.mjs";

assert.equal(process.platform, "win32", "Run this check on Windows.");
const setup = resolve(process.argv[2] || "release/Srava-Windows-Setup.exe");
const dev = /Dev/.test(basename(setup));
const name = dev ? "Srāva Dev" : "Srāva";
const key = dev ? "Srava Dev" : "Srava";
const local = process.env.LOCALAPPDATA;
const installDir = join(local, "Programs", key);
const exe = join(installDir, "Svara.exe");
const libraryDir = join(local, "Svara");
const shellDir = join(local, dev ? "Svara Desktop Dev" : "Svara Desktop");
const shortcut = join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", name + ".lnk");
const port = 9300 + Math.floor(Math.random() * 500);
if (existsSync(join(libraryDir, "library.sqlite")) || existsSync(shellDir))
  throw Error(`A Srāva library or ${basename(shellDir)} folder already exists. Run this check on a test account.`);

const ps = (script) =>
  execFileSync("powershell.exe", ["-NoProfile", "-STA", "-Command", script], { encoding: "utf8" }).trim();
const quote = (s) => "'" + s.replaceAll("'", "''") + "'";

// Fixtures: a Rekordbox XML with one playlist and a short rendered track.
const fixtures = mkdtempSync(join(tmpdir(), "srava-app-"));
const track = join(fixtures, "App track.wav");
const audio = render({ ...demo().tracks[0], duration: 6 });
writeFileSync(track, audio);
writeFileSync(
  join(fixtures, "Rekordbox.xml"),
  `<DJ_PLAYLISTS><COLLECTION>
<TRACK TrackID="1" Name="App fixture" Artist="Fixture Artist" Location="${pathToFileURL(track).href.replaceAll("&", "&amp;")}" AverageBpm="120" Size="${audio.length}">
<TEMPO Inizio="0.05" Bpm="120" Metro="4/4" Battito="1"/>
<POSITION_MARK Type="4" Num="0" Start="0.2" End="0.8"/>
</TRACK></COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT">
<NODE Type="1" Name="App playlist" KeyType="0"><TRACK Key="1"/></NODE>
</NODE></PLAYLISTS></DJ_PLAYLISTS>`,
);

// Types a path into a native file dialog. The file name box can be missing from the UIA tree.
function pick(title, path) {
  return ps(`
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
$root = [System.Windows.Automation.AutomationElement]::RootElement
$c = [System.Windows.Automation.PropertyCondition]
$e = [System.Windows.Automation.AutomationElement]
$filter = [System.Windows.Automation.AndCondition]::new(
  $c::new($e::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window), $c::new($e::NameProperty, ${quote(title)}))
$deadline = [DateTime]::UtcNow.AddSeconds(20)
do { $d = $root.FindFirst([System.Windows.Automation.TreeScope]::Subtree, $filter); if ($d) { break }; Start-Sleep -Milliseconds 250 } while ([DateTime]::UtcNow -lt $deadline)
if (-not $d) { throw 'The dialog did not open' }
Add-Type -Namespace W -Name F -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();'
$hwnd = [IntPtr]$d.Current.NativeWindowHandle
# SendKeys types into whatever window has focus. Send each key only while the dialog has
# focus, so a focus change never pastes the path into another app.
function Send($keys) {
  if ([W.F]::GetForegroundWindow() -ne $hwnd) { return $false }
  [System.Windows.Forms.SendKeys]::SendWait($keys)
  return $true
}
$saved = [System.Windows.Forms.Clipboard]::GetDataObject()
[System.Windows.Forms.Clipboard]::SetText(${quote(path)})
try {
  # The dialog can exist before it accepts input. Retry until it closes.
  foreach ($try in 1..5) {
    Start-Sleep -Milliseconds 1000
    if (-not $root.FindFirst([System.Windows.Automation.TreeScope]::Subtree, $filter)) { return }
    $null = (New-Object -ComObject WScript.Shell).AppActivate(${quote(title)})
    Start-Sleep -Milliseconds 300
    $null = (Send '%n') -and (Send '^a') -and (Send '^v') -and (Send '{ENTER}')
  }
  Start-Sleep -Milliseconds 1000
  if ($root.FindFirst([System.Windows.Automation.TreeScope]::Subtree, $filter)) { throw 'The dialog did not accept the path' }
} finally {
  if ($saved) { [System.Windows.Forms.Clipboard]::SetDataObject($saved, $true) } else { [System.Windows.Forms.Clipboard]::Clear() }
}`);
}
const darkTitleBar = () =>
  ps(`Add-Type -Namespace W -Name D -MemberDefinition '[DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);'
$p = Get-Process Svara | Where-Object { $_.Path -eq ${quote(exe)} } | Select-Object -First 1
$v = 0; $null = [W.D]::DwmGetWindowAttribute($p.MainWindowHandle, 20, [ref]$v, 4); $v`) === "1";

let app, browser;
async function launch() {
  app = spawn(exe, [], {
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port },
    stdio: "ignore",
  });
  for (let i = 0; i < 80 && !browser; i++) {
    try {
      browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
    } catch {
      await sleep(500);
    }
  }
  assert.ok(browser, "WebView2 did not start");
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    page = browser.contexts()[0]?.pages().find((p) => p.url().startsWith("https://svara.invalid/"));
    if (!page) await sleep(250);
  }
  assert.ok(page, "The app page did not load");
  page.setDefaultTimeout(15000);
  await page.waitForLoadState();
  return page;
}
async function close() {
  await browser?.close().catch(() => {});
  browser = undefined;
  ps(`$p = Get-Process Svara -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq ${quote(exe)} }
foreach ($x in $p) { $null = $x.CloseMainWindow(); if (-not $x.WaitForExit(15000)) { $x.Kill(); throw 'The window did not close' } }`);
}

try {
  execFileSync(setup, ["/S"]);
  assert.ok(existsSync(exe) && existsSync(join(installDir, "resources", "bin", "node.exe")), "Missing app files");
  assert.ok(existsSync(shortcut), "Missing Start menu shortcut");
  assert.equal(
    ps(`(Get-ItemProperty ${quote("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + key)}).DisplayVersion`),
    JSON.parse(readFileSync("package.json", "utf8")).version,
  );
  console.log(`Installed ${name}.`);

  let page = await launch();
  assert.equal(await page.title(), "Srāva");
  assert.equal(await page.locator("[data-license-screen]").count(), 0, "The app build shows the pilot gate");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.uiShell), dev ? "linear" : "legacy");
  assert.ok(darkTitleBar(), "The title bar should start dark");
  await page.getByRole("button", { name: "Choose XML" }).click({ noWaitAfter: true });
  pick("Select a Rekordbox XML file", join(fixtures, "Rekordbox.xml"));
  await page.getByRole("button", { name: "Review import" }).click();
  await page.getByRole("button", { name: "Import 1 track" }).click();
  await page.getByRole("button", { name: "Open library", exact: true }).click({ timeout: 60000 });
  await page.locator(".trackrow").filter({ hasText: "App fixture" }).waitFor({ timeout: 60000 });
  console.log("Setup imported Rekordbox XML through the native picker.");

  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll("audio")].some((a) => !a.paused && a.currentTime > 0.3));
  await page.keyboard.press("Space");
  console.log("Playback started.");

  await page.locator("[aria-label='Show in File Explorer']").first().click();
  let shown = "";
  for (let i = 0; i < 40 && !shown; i++) {
    shown = ps(`(New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.LocationURL -eq ${quote(pathToFileURL(fixtures).href)} } | ForEach-Object { $_.Quit(); 'yes' }`);
    if (!shown) await sleep(250);
  }
  assert.ok(shown, "File Explorer did not open the track folder");
  console.log("Show in File Explorer opened the track folder.");

  await page.locator("body").click({ position: { x: 600, y: 400 } });
  const inspectors = () => page.locator(".inspector").count();
  const open = await inspectors();
  await page.keyboard.press("Control+i");
  await page.waitForFunction((n) => document.querySelectorAll(".inspector").length !== n, open);
  await page.keyboard.press("Control+i");
  await page.waitForFunction((n) => document.querySelectorAll(".inspector").length === n, open);
  console.log("Ctrl+I toggled the inspector.");

  const next = dev ? "Legacy" : "Compact";
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.locator("[aria-label='Window layout']").first().click();
  await page.getByRole("option", { name: next }).first().click();
  await page.getByRole("button", { name: "Srāva Light" }).first().click();
  await page.waitForFunction(() => document.documentElement.dataset.polarity === "light");
  await sleep(300);
  assert.ok(!darkTitleBar(), "The title bar should follow the light theme");
  await page.getByRole("button", { name: "Srāva", exact: true }).first().click();
  await page.waitForFunction(() => document.documentElement.dataset.polarity === "dark");
  await sleep(300);
  assert.ok(darkTitleBar(), "The title bar should follow the dark theme");
  await page.keyboard.press("Escape");
  await close();
  assert.ok(existsSync(join(shellDir, "window.json")), "The window frame was not saved");

  page = await launch();
  await page.locator(".trackrow").filter({ hasText: "App fixture" }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.uiShell), dev ? "legacy" : "linear");
  console.log("The library, window layout and frame survived a restart.");
  await close();

  // The uninstaller copies itself to a temporary folder and returns at once.
  execFileSync(join(installDir, "Uninstall.exe"), ["/S"]);
  for (let i = 0; i < 80 && existsSync(exe); i++) await sleep(250);
  assert.ok(!existsSync(exe) && !existsSync(shortcut), "The uninstaller left files behind");
  assert.ok(existsSync(join(libraryDir, "library.sqlite")), "The uninstaller removed the library");
  console.log(`${name} passed the Windows end-to-end check.`);
} finally {
  try {
    await close();
  } catch {}
  // WebView2 helpers release the profile shortly after the window closes.
  await sleep(3000);
  // This check created these folders, so it removes them.
  for (const dir of [fixtures, libraryDir, shellDir]) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      console.warn("Could not remove", dir, error.code);
    }
  }
}
