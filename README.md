# Taalsamhit

## Rekordbox and TKZ-downloads

This Mac is set up for `~/Documents/TKZ-Main/TKZ-downloads`. Open **Sources** to see the linked folder and the latest import report. Open **Rekordbox** in the sidebar to browse the snapshot playlists. From a playlist, use **New set** to copy its current view into a DJ set.

Select **Rescan folder** to add tracks or read a newer XML snapshot. To update the snapshot, export the collection from Rekordbox to the path shown in **Sources**. Rescan keeps manual track edits and locally edited playlists. Tracks outside the linked folder do not enter this library.

In **Track details → Analysis**, review the tempo and key sources. Select a suggested audio tag to keep it. Use **Cues** to assign hot cue slots, set loop lengths, and add estimated phrase markers. The downloaded Rekordbox XML retains grid segments and cue types. An export of a full set puts its chapters in a folder with the set name.

See [the 0.2 validation report](docs/REKORDBOX-VALIDATION.md) for results on this collection.

## Track analysis

New imports measure integrated loudness (LUFS), loudness range (LU), and true peak (dBTP) across the original audio channels. **Track details → Analysis** also shows low/mid/high spectral power and spectral centroid from the original channels, from 20 Hz to 20 kHz where the file's sample rate permits. It shows tempo and key confidence indices and a half- or double-time view of the active BPM, without editing the beat grid. A missing measurement is displayed as unavailable, not as zero.

Use **Settings → Library → Measure existing tracks** to fill in missing measurements and upgrade older 6 kHz mono profiles without changing track edits, cues, or playlists. You can also measure one file from its **Analysis** tab. No audio is uploaded. See [the open-source cross-check](docs/AUDIO-REFERENCE.md) for the methods and results.

To cross-check a catalog release, open **Chosic reference** in the same tab. Find the same mix or edit, paste its Chosic or Spotify track link, and optionally enter the BPM, key, genre, and duration shown there. Taalsamhit keeps the reference separate and flags half/double-time readings and possible version mismatches. Catalog values are entered manually, not fetched automatically.

Taalsamhit is a local DJ library and set preparation app. This build is for evaluation. Use a copy of a collection for the first compatibility test.

## Start on this Mac

Open **Taalsamhit.app** in Finder. The app starts its own local service. Quit the app to stop the service.

The Mac build uses the installed Node.js, FFmpeg, and FFprobe programs. This build includes the local YAMNet model and runtime. The build has an ad hoc signature for this Mac. It has no Apple distribution certificate or notarization.

## Explore tracks

- **Scatter Map** plots any two track features. Choose **Density** to see where tracks overlap or **Points** to inspect small groups. Drag a rectangle to select an area. Zoom, export the selection, or add the tracks to a set from the panel beside the map. The track list provides a keyboard path through the same results.
- **Track Graph** keeps an anchor while you compare ranked transitions. Select a node to see its key relationship, tempo shift, and energy change. Use **Preview transition** to hear the overlap. Use **Set anchor** to explore from the selected track. The score is a heuristic on a 100-point scale.

## Try a set

1. Select the cover of a sample track to play it. Select the title to load it without playback.
2. Open **Matches**. Select the play icon beside a score to hear a transition.
3. Select **+** beside **DJ Sets**. Enter a name and select **Create**.
4. Use **Find a track to add** (⌘K / Ctrl+K) to search the library by title, artist, file name, BPM, or key. Canvas seed slots and insertion buttons focus that search. Results prioritize text relevance while you type; clear the search to return to transition ranking once there is an anchor. The track picker also works in Classic sets and playlists. In Classic sets, set the target energy for each chapter or use **+** on the chapter bar to add another chapter.
5. Drag tracks to change their order. Select **Smart Sort** to apply an order within each chapter. Use **Undo** to reverse the last list edit.
6. Select the download icon in the heading to export the full set. Use the download icon beside target energy to export one chapter.

In the track list, select row numbers to act on multiple tracks. You can also drag a track onto a playlist or set in the sidebar. Use the pencil in **Track details** to correct tags, key, tempo, and energy. Use the waveform to seek. In **Cues**, add a cue at the playback position. A cue name is editable. Select its time to start playback there.

## Workspace layout

The library opens in **Vinyl Grid** by default. Select the center of a record to play its track. Select a point on the card waveform to play from there. Each card shows the track format, energy, cue count, and number of matches that score 85 or higher. The card shows RMS level when available. Use **Crate Table** or **Compact list** in the library toolbar to change the view. Taalsamhit saves your choice. As the workspace gets wider, the list adds genre, playable waveforms, mood, danceability, and RMS level. In a narrow window, open the sidebar with **Toggle sidebar** and the inspector with **Toggle track details**. A wide set editor shows the running order and suggestions side by side. In the set energy chart, select a track to open its chapter.

## Check a transition

1. Open **Transition preview** from a set, the Track Graph, or **Mix next** in the track inspector.
2. Review the incoming target. Taalsamhit uses a named drop cue first, then a peak cue or an estimate. Select a different cue or enter its time in **Adjust timing**.
3. Select **Play crossfade**. The two waveform lanes show the rendered levels during the lead-in, fade, and incoming solo. Select **Jump to target** to hear the approach to the drop. Use **Play on** to set the length after the fade or target, whichever comes later.
   If a long solo section puts the target beyond the preview limit, the waveform marks a skip. The preview keeps the fade, the approach to the target, and the available audio after it.
4. Use **Beat sync** to align the bar starts and match tempo with pitch lock. It uses Rekordbox grids when available. It uses the original tempos if a grid is unavailable, changes during the fade, or requires a shift of more than 12%. If timing still sounds off, adjust the Track B offset in **Adjust timing**. Turn off **Bass swap** for a standard equal-power fade.
5. Select **Save mix** to keep the preview settings for this track pair. A saved mix appears whenever you preview that pair in the same order. Rekordbox XML exports include the set order, grids, and track cues. Saved preview settings stay in Taalsamhit.

## Change the appearance

Open **Settings → Appearance**. Select a style to apply it immediately. Use **Interface font** to change the font independently. Select **Style default** to use the font for each style. The app saves both settings in the local library. Select **Reset** to restore Studio and its default font.

## Import a collection

- Use **Import Music → Choose files** or **Choose folder** to reference music where it is. The app reads subfolders. It skips hidden entries and symbolic links during a folder scan.
- Use **Choose files** for a playlist with relative paths. Keep the playlist on its original drive. Select only trusted files. Inspect the paths in the review window.
- Dragging files into the window or using **browse** in the drop area copies each file into app storage before review. Canceling the import leaves these copies on disk. Identical copies share a SHA-256 name.
- Supported inputs include MP3, M4A, FLAC, WAV, AIFF, Ogg, Opus, and AAC. The local FFmpeg build must support the codec. The player can make a cached AAC copy when the web view cannot play the original.
- The first import hides the sample collection by default. Select **Settings → Library** to show it again. A sample in a custom list stays visible.
- The app checks duplicates by path for files in place. It can add new cue positions to existing records. It keeps your other edits. Importing a playlist again creates a separate list.
- Keep the app open during analysis. If you close it, completed tracks remain in the library. Select the same source again to process the remaining files.

## Data and backups

The default Mac folder is `~/Library/Application Support/Taalsamhit`. The app shows the active path in **Settings → Library**. On Windows, the service uses `%LOCALAPPDATA%\Taalsamhit`. The `TAAL_HOME` environment variable overrides the default.

**Back up database** writes a dated SQLite snapshot in the backups folder. Copy that snapshot, the audio and covers folders, and your original music to a separate device. A database backup contains paths, analysis, and lists. It does not contain audio. For recovery, quit the app, preserve the whole existing data folder, and place a copy of the snapshot as `library.sqlite` in a fresh app data folder. Restore the audio and cover folders to their previous locations. Keep the original paths for external music.

Removing a track deletes its library entry and list references. Audio stays on disk. The app stores converted previews, copied audio, and sample WAV files until you remove them. Exported playlists can refer to those files. Check dependencies before you remove any file.

The app sends no audio to a remote service. The optional **Search Beatport** link opens the website with the track artist and title. CSV and playlist exports can contain absolute paths.

## Development

Use Node.js 22.13 or later with `node:sqlite`, npm, FFmpeg, and FFprobe. The tested Mac has Node.js 22.23.1 and FFmpeg 9.0.2. SQLite can produce an experimental feature warning on this Node.js release.

```sh
npm ci
npm run dev
```

Open the loopback URL printed by the command. The default is http://127.0.0.1:5173. Use `PORT` to change it. The browser build runs from the local Node service. For the unrestricted Mac app, install the Xcode command line tools and run `npm run mac`. For separate Windows and Mac invite builds see [Private trials](docs/TRIALS.md).

### Develop on Windows

Install Git, Node.js 22.13 or later, FFmpeg, and FFprobe. Make sure PowerShell can find these programs on `PATH`. Sign in to GitHub with an account that has access to the repository.

```powershell
git clone https://github.com/takshlabs/Taalsamhit.git
Set-Location Taalsamhit
npm.cmd ci
npm.cmd run dev
```

Open the local URL printed by the service. Use `Ctrl+C` to stop it.

The Windows desktop project is in `desktop/windows`. Install the .NET 10 SDK to compile it. After `npm.cmd ci`, run these commands from the project root to compile the desktop project and test the library service over a Windows named pipe.

```powershell
dotnet build desktop/windows/Taalsamhit.Windows.csproj
node --test test/windows-desktop.test.mjs
```

Use the [Windows installer build steps](docs/TRIALS.md#cloudflare-setup) on macOS to package the desktop project with its runtime files and the WebView2 installer. Use Windows 11 to test installation and startup.

### Development checks

The Aeonik Fono font is a local licensed asset. The browser uses fallback fonts if the file is absent. To run the font check in `npm run test:ui`, put your licensed copy at `public/aeonik-fono-regular.otf` before you build.

| Command | Check |
| --- | --- |
| `npm test` | Audio signals, matching, cue times, format fixtures, database behavior |
| `npm run test:responsive` | Workspace breakpoints, gallery spacing, map controls and table overflow. Set `WEBKIT=1` to use WebKit. |
| `npm run test:ui` | Chromium import, playback, editing, navigation, transition preview, and export |
| `WEBKIT=1 npm run test:ui` | The same workflow in WebKit |
| `npm run test:finding` | Track discovery and insertion, playlist picking, transition search, and destination search. Set `WEBKIT=1` to run it in WebKit. |
| `node test/ui-collection.mjs "/path/to/app data"` | Layout, playback, rescan, and XML export against a copy of the linked collection |
| `node test/preview-audit.mjs "/path/to/app data"` | Preview plans for the linked collection and render checks across source formats |
| `Taalsamhit.app/Contents/MacOS/Taalsamhit --smoke-test` | Native startup with a temporary library |
| `TAAL_BENCH=$(mktemp -d) node test/bench.mjs` | Synthetic 10,000-track metadata test on macOS |

The browser tests require the Playwright browser binaries. Install them with `npx playwright install chromium webkit` if necessary.

See the [original engineering and research notes](docs/ENGINEERING.md) for the 0.1 design and the [0.2 validation report](docs/REKORDBOX-VALIDATION.md) for current results.
