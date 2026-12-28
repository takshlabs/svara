$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms

$env:SVARA_FIXTURE_DIR = Join-Path $env:RUNNER_TEMP 'Svara fixtures'
@'
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { homedir } from "node:os";
import { demo, render } from "./server/demo.mjs";

const dir = process.env.SVARA_FIXTURE_DIR;
mkdirSync(dir, { recursive: true });
const path = join(dir, "Pilot track.wav");
const audio = render({ ...demo().tracks[0], duration: 4 });
writeFileSync(path, audio);
writeFileSync(join(dir, "Direct pilot fixture.wav"), render({ ...demo().tracks[1], duration: 3 }));
writeFileSync(join(dir, "Interrupted pilot fixture.wav"), render({ ...demo().tracks[2], duration: 3 }));
const url = pathToFileURL(path).href.replaceAll("&", "&amp;");
const xml = `<DJ_PLAYLISTS><COLLECTION>
<TRACK TrackID="1" Name="Pilot fixture" Location="${url}" AverageBpm="120" Size="${audio.length}">
<TEMPO Inizio="0.05" Bpm="120" Metro="4/4" Battito="1"/>
<POSITION_MARK Type="4" Num="0" Start="0.2" End="0.8"/>
</TRACK></COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT">
<NODE Type="1" Name="Pilot playlist" KeyType="0"><TRACK Key="1"/></NODE>
</NODE></PLAYLISTS></DJ_PLAYLISTS>`;
writeFileSync(join(dir, "Rekordbox.xml"), xml);
const discovery = join(homedir(), "Documents", "Svara QA");
mkdirSync(discovery, { recursive: true });
writeFileSync(join(discovery, "Auto Rekordbox.xml"), xml);
'@ | node --input-type=module
if ($LASTEXITCODE) { throw 'Could not create the import fixture' }

$exe = Join-Path $env:LOCALAPPDATA 'Programs\Svara Pilot\Svara.exe'
$root = [System.Windows.Automation.AutomationElement]::RootElement
$children = [System.Windows.Automation.TreeScope]::Children
$subtree = [System.Windows.Automation.TreeScope]::Subtree
$element = [System.Windows.Automation.AutomationElement]
$types = [System.Windows.Automation.ControlType]
$condition = [System.Windows.Automation.PropertyCondition]
$invoke = [System.Windows.Automation.InvokePattern]::Pattern
$value = [System.Windows.Automation.ValuePattern]::Pattern

function Find-SvaraElement($name, $type = $null) {
    $owner = $condition::new($element::ProcessIdProperty, $app.Id)
    $filter = $condition::new($element::NameProperty, $name)
    if ($type) {
        $filter = [System.Windows.Automation.AndCondition]::new(
            $filter, $condition::new($element::ControlTypeProperty, $type))
    }

    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        if ($app.HasExited) { throw "Svara closed while waiting for $name" }
        foreach ($window in $root.FindAll($children, $owner)) {
            try {
                $match = $window.FindFirst($subtree, $filter)
                if ($match -and ($type -ne $types::Button -or $match.Current.IsEnabled)) { return $match }
                if ($type -eq $types::Button) {
                    $buttons = $window.FindAll($subtree, $condition::new($element::ControlTypeProperty, $type))
                    $match = $buttons | Where-Object {
                        $_.Current.IsEnabled -and ($_.Current.Name -replace '\s+', ' ').Trim() -eq $name
                    } | Select-Object -First 1
                    if ($match) { return $match }
                }
            } catch [System.Windows.Automation.ElementNotAvailableException] {
                # Navigation can replace the accessibility tree.
            }
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    foreach ($window in $root.FindAll($children, $owner)) {
        $window.FindAll($subtree, [System.Windows.Automation.Condition]::TrueCondition) |
            Where-Object { $_.Current.Name } |
            Select-Object -First 65 |
            ForEach-Object { Write-Host "$($_.Current.ControlType.ProgrammaticName): $($_.Current.Name)" }
    }
    throw "Could not find $name in Svara"
}

function Click-SvaraButton($name) {
    (Find-SvaraElement $name $types::Button).GetCurrentPattern($invoke).Invoke()
}

function Select-PilotFile($title, $path = $null) {
    $windowType = $condition::new($element::ControlTypeProperty, $types::Window)
    $dialogTitle = $condition::new($element::NameProperty, $title)
    $dialogFilter = [System.Windows.Automation.AndCondition]::new($windowType, $dialogTitle)
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    do {
        $dialog = $root.FindFirst($subtree, $dialogFilter)
        if ($dialog) { break }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $dialog) { throw "The Windows dialog did not open: $title" }

    # The file name edit control can be absent from the dialog's UI Automation tree.
    $shell = New-Object -ComObject WScript.Shell
    if (-not $shell.AppActivate($title)) { throw "Could not focus the Windows dialog: $title" }
    if (-not $path) {
        [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
        return
    }
    [System.Windows.Forms.Clipboard]::SetText($path)
    [System.Windows.Forms.SendKeys]::SendWait('%n')
    [System.Windows.Forms.SendKeys]::SendWait('^a')
    [System.Windows.Forms.SendKeys]::SendWait('^v')
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
}

function Close-Svara($process) {
    if ($process -and -not $process.HasExited) {
        $null = $process.CloseMainWindow()
        if (-not $process.WaitForExit(10000)) { $process.Kill(); $process.WaitForExit() }
    }
}

if ($env:SVARA_PILOT_QA_CODE -notmatch '^[a-f0-9-]{36}$') { throw 'A QA access code is required' }
$app = Start-Process -FilePath $exe -PassThru
try {
    $null = Find-SvaraElement ("Activate Sr" + [char]0x0101 + "va Pilot")
    $entry = Find-SvaraElement 'Access code' $types::Edit
    $entry.GetCurrentPattern($value).SetValue('00000000-0000-0000-0000-000000000000')
    Click-SvaraButton 'Activate'
    $null = Find-SvaraElement 'Check your access code and try again.'
    $entry.GetCurrentPattern($value).SetValue($env:SVARA_PILOT_QA_CODE)
    Click-SvaraButton 'Activate'
    $null = Find-SvaraElement 'Set up your library'
    $null = Find-SvaraElement 'Auto Rekordbox.xml' $types::Text
    Write-Output 'Svara activated and found the Rekordbox export on Windows.'

    Click-SvaraButton 'Skip for now'
    $null = Find-SvaraElement 'ALL TRACKS' $types::Text
    $null = Find-SvaraElement 'Import music to start your library.' $types::Text
    Click-SvaraButton 'Import Music'
    Click-SvaraButton 'Import Rekordbox XML'
    Select-PilotFile 'Select a Rekordbox XML file' (Join-Path $env:SVARA_FIXTURE_DIR 'Rekordbox.xml')
    $null = Find-SvaraElement 'Review import' $types::Text
    Write-Output 'The Rekordbox review opened from the native picker.'
    Click-SvaraButton 'Import 1 track'
    $null = Find-SvaraElement 'ALL TRACKS' $types::Text
    $null = Find-SvaraElement 'Pilot fixture'
    Write-Output 'The native picker and Rekordbox import passed on Windows.'

    Click-SvaraButton 'Import Music'
    Click-SvaraButton 'Choose files'
    Select-PilotFile 'Select files for Svara'
    Click-SvaraButton 'Choose files'
    Select-PilotFile 'Select files for Svara' (Join-Path $env:SVARA_FIXTURE_DIR 'Direct pilot fixture.wav')
    Click-SvaraButton 'Import 1 track'
    $null = Find-SvaraElement 'Direct pilot fixture'
    Write-Output 'The native picker could cancel, reopen, and import audio on Windows.'

    Close-Svara $app
    @'
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { Library } from "./server/library.mjs";
const library = new Library(join(process.env.LOCALAPPDATA, "Svara Pilot"));
const path = join(process.env.SVARA_FIXTURE_DIR, "Interrupted pilot fixture.wav");
const { token } = await library.prepare([{ path }]);
library.start({ token, selection: [0] });
library.jobController.abort();
while (library.job.busy) await setTimeout(10);
assert.equal(library.job.paused, true);
library.db.close();
'@ | node --input-type=module
    if ($LASTEXITCODE) { throw 'Could not create the interrupted import fixture' }
    $app = Start-Process -FilePath $exe -PassThru
    $null = Find-SvaraElement 'ALL TRACKS' $types::Text
    $null = Find-SvaraElement 'Pilot fixture'
    Click-SvaraButton 'Resume import'
    $null = Find-SvaraElement 'Interrupted pilot fixture'
    @'
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
const db = new DatabaseSync(join(process.env.LOCALAPPDATA, "Svara Pilot", "library.sqlite"), { readOnly: true });
const track = JSON.parse(db.prepare("SELECT data FROM tracks WHERE json_extract(data, '$.title') = 'Pilot fixture'").get().data);
assert.equal(track.title, "Pilot fixture");
assert.equal(track.rekordbox.tempos[0].bpm, 120);
assert.equal(track.cues[0].end, 0.8);
assert.ok(Number.isFinite(track.audioProfile.integratedLufs));
assert.ok(db.prepare("SELECT 1 FROM lists WHERE json_extract(data, '$.name') = 'Pilot playlist'").get());
assert.ok(db.prepare("SELECT 1 FROM tracks WHERE json_extract(data, '$.title') = 'Direct pilot fixture'").get());
assert.ok(db.prepare("SELECT 1 FROM tracks WHERE json_extract(data, '$.title') = 'Interrupted pilot fixture'").get());
assert.ok(!db.prepare("SELECT 1 FROM settings WHERE k='importQueue'").get());
db.close();
console.log("The installed app kept the library across restart and resumed the interrupted import.");
'@ | node --input-type=module
    if ($LASTEXITCODE) { throw 'The installed library did not contain the analysis and playlist' }
} finally {
    Close-Svara $app
}
