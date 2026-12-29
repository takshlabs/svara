import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";

assert.equal(process.platform, "win32", "Run installer QA on Windows.");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "Use a disposable GitHub-hosted runner.");
const [phase, candidate, candidateVersion, baseline, baselineVersion] = process.argv.slice(2);
assert.ok(phase === "install" || phase === "upgrade", "Select the install or upgrade check.");
assert.ok(candidate && candidateVersion, "Provide the draft installer and its version.");

const local = process.env.LOCALAPPDATA;
const program = join(local, "Programs", "Srava");
const app = join(program, "Svara.exe");
const resources = join(program, "resources");
const library = join(local, "Svara");
const profile = join(local, "Svara Desktop");
const database = join(library, "library.sqlite");
const shortcut = join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Srāva.lnk");
const fixtureTitle = "Srava release upgrade fixture";

for (const path of [program, library, profile, shortcut]) {
  assert.ok(!existsSync(path), "The runner already has a Srāva installation or library.");
}

function powershell(script) {
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", script], {
    encoding: "utf8",
    timeout: 90000,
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

function checkWindow(name) {
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  powershell(`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$element = [System.Windows.Automation.AutomationElement]
$condition = [System.Windows.Automation.PropertyCondition]
$subtree = [System.Windows.Automation.TreeScope]::Subtree
$any = [System.Windows.Automation.Condition]::TrueCondition
$process = Start-Process -FilePath ${quote(app)} -PassThru
try {
  $root = $element::RootElement
  $owner = $condition::new($element::ProcessIdProperty, $process.Id)
  $expected = $condition::new($element::NameProperty, ${quote(name)})
  $deadline = [DateTime]::UtcNow.AddSeconds(55)
  do {
    if ($process.HasExited) { throw "Srava exited during startup with code $($process.ExitCode)." }
    $labels = foreach ($window in $root.FindAll([System.Windows.Automation.TreeScope]::Children, $owner)) {
      try {
        if ($window.FindFirst($subtree, $expected)) { return }
        $window.FindAll($subtree, $any) | Select-Object -First 30 | ForEach-Object { $_.Current.Name }
      } catch [System.Windows.Automation.ElementNotAvailableException] {}
    }
    if ($labels -match 'could not start|could not load') { break }
    Start-Sleep -Milliseconds 500
  } while ([DateTime]::UtcNow -lt $deadline)
  $startupLog = ${quote(join(profile, "startup-error.log"))}
  if (Test-Path -LiteralPath $startupLog) {
    [Console]::Error.WriteLine((Get-Content -LiteralPath $startupLog -Tail 20) -join [Environment]::NewLine)
  }
  throw "Srava did not show ${name}. Window labels: $($labels -join ' | ')"
} finally {
  if (!$process.HasExited) {
    $null = $process.CloseMainWindow()
    if (!$process.WaitForExit(10000)) { $process.Kill(); $process.WaitForExit() }
  }
}
`);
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

if (phase === "install") {
  install(candidate, candidateVersion);
  console.log("The draft installer registered version " + candidateVersion + ".");
  checkWindow("Get started");
  await uninstall();
  for (const path of [library, profile]) {
    rmSync(path, { recursive: true, force: true, maxRetries: 15, retryDelay: 250 });
  }
  console.log("Clean installation, first launch, and uninstall passed.");
} else {
  assert.ok(baseline && baselineVersion, "Provide the baseline installer and its version.");
  assert.notEqual(candidateVersion, baselineVersion, "Use a previous version as the baseline.");
  install(baseline, baselineVersion);
  seedPreviousLibrary();
  const oldFile = join(resources, "release-qa-old-file.txt");
  writeFileSync(oldFile, "old release resource");
  install(candidate, candidateVersion);
  assert.ok(!existsSync(oldFile), "The upgrade left an old app resource.");
  checkWindow(fixtureTitle);
  await uninstall();
  console.log("The upgrade preserved the previous library. Uninstall removed the app and retained its data.");
}
