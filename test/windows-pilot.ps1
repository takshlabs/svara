$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes

$env:SVARA_FIXTURE_DIR = Join-Path $env:RUNNER_TEMP 'Svara fixtures'
@'
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { demo, render } from "./server/demo.mjs";

const dir = process.env.SVARA_FIXTURE_DIR;
mkdirSync(dir, { recursive: true });
const path = join(dir, "Pilot track.wav");
const audio = render({ ...demo().tracks[0], duration: 4 });
writeFileSync(path, audio);
const url = pathToFileURL(path).href.replaceAll("&", "&amp;");
writeFileSync(join(dir, "Rekordbox.xml"), `<DJ_PLAYLISTS><COLLECTION>
<TRACK TrackID="1" Name="Pilot fixture" Location="${url}" AverageBpm="120" Size="${audio.length}">
<TEMPO Inizio="0.05" Bpm="120" Metro="4/4" Battito="1"/>
<POSITION_MARK Type="4" Num="0" Start="0.2" End="0.8"/>
</TRACK></COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT">
<NODE Type="1" Name="Pilot playlist" KeyType="0"><TRACK Key="1"/></NODE>
</NODE></PLAYLISTS></DJ_PLAYLISTS>`);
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
                if ($match) { return $match }
            } catch [System.Windows.Automation.ElementNotAvailableException] {
                # Navigation can replace the accessibility tree.
            }
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Could not find $name in Svara"
}

function Click-SvaraButton($name) {
    (Find-SvaraElement $name $types::Button).GetCurrentPattern($invoke).Invoke()
}

function Select-RekordboxFile($path) {
    $title = "Select a Rekordbox XML file"
    $windowType = $condition::new($element::ControlTypeProperty, $types::Window)
    $dialogTitle = $condition::new($element::NameProperty, $title)
    $dialogFilter = [System.Windows.Automation.AndCondition]::new($windowType, $dialogTitle)
    $editType = $condition::new($element::ControlTypeProperty, $types::Edit)
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    do {
        $dialog = $root.FindFirst($subtree, $dialogFilter)
        if ($dialog) {
            $edits = @($dialog.FindAll($subtree, $editType))
            $filename = $edits | Where-Object { $_.Current.Name -like "File name*" } | Select-Object -First 1
            if ($filename) { break }
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $filename) {
        if ($dialog) {
            $edits | ForEach-Object { Write-Output "Picker field: $($_.Current.Name) [$($_.Current.AutomationId)]" }
        } else {
            Write-Output "Svara dialog titles:"
            $root.FindAll($children, $windowType) | ForEach-Object { Write-Output $_.Current.Name }
            $window = $root.FindFirst($children, $condition::new($element::ProcessIdProperty, $app.Id))
            if ($window) {
                $textType = $condition::new($element::ControlTypeProperty, $types::Text)
                $window.FindAll($subtree, $textType) | ForEach-Object { Write-Output $_.Current.Name }
            }
        }
        throw "Could not find the file field in the Rekordbox picker"
    }
    $filename.GetCurrentPattern($value).SetValue($path)
    $open = $dialog.FindFirst($subtree, $condition::new($element::NameProperty, "Open"))
    if (-not $open) { throw "Could not find the Open button in the Rekordbox picker" }
    $open.GetCurrentPattern($invoke).Invoke()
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
    $null = Find-SvaraElement 'Activate Svara Pilot'
    $entry = Find-SvaraElement 'Access code' $types::Edit
    $entry.GetCurrentPattern($value).SetValue('00000000-0000-0000-0000-000000000000')
    Click-SvaraButton 'Activate'
    $null = Find-SvaraElement 'Check your access code and try again.'
    $entry.GetCurrentPattern($value).SetValue($env:SVARA_PILOT_QA_CODE)
    Click-SvaraButton 'Activate'
    $null = Find-SvaraElement 'Set up your library'
    Write-Output 'Svara activated on Windows.'

    Click-SvaraButton 'Choose XML'
    Select-RekordboxFile (Join-Path $env:SVARA_FIXTURE_DIR 'Rekordbox.xml')
    $null = Find-SvaraElement 'Review import'
    Click-SvaraButton 'Import 1 track'
    $null = Find-SvaraElement 'Pilot fixture'
    Write-Output 'The native picker and Rekordbox import passed on Windows.'

    Close-Svara $app
    $app = Start-Process -FilePath $exe -PassThru
    $null = Find-SvaraElement 'All Tracks'
    $null = Find-SvaraElement 'Pilot fixture'
    @'
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
const db = new DatabaseSync(join(process.env.LOCALAPPDATA, "Svara Pilot", "library.sqlite"), { readOnly: true });
const track = JSON.parse(db.prepare("SELECT data FROM tracks WHERE path IS NOT NULL").get().data);
assert.equal(track.title, "Pilot fixture");
assert.equal(track.rekordbox.tempos[0].bpm, 120);
assert.equal(track.cues[0].end, 0.8);
assert.ok(Number.isFinite(track.audioProfile.integratedLufs));
assert.ok(db.prepare("SELECT 1 FROM lists WHERE json_extract(data, '$.name') = 'Pilot playlist'").get());
db.close();
console.log("The installed app analyzed the track and kept the library across restart.");
'@ | node --input-type=module
    if ($LASTEXITCODE) { throw 'The installed library did not contain the analysis and playlist' }
} finally {
    Close-Svara $app
}
