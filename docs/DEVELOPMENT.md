# Svara development

Use Node.js 22.13 or later with `node:sqlite`, npm, FFmpeg, and FFprobe. The tested Mac has Node.js 22.23.1 and FFmpeg 9.0.2. SQLite can produce an experimental feature warning on this Node.js release.

```sh
npm ci
npm run dev
```

Open the loopback URL printed by the command. The default is http://127.0.0.1:5173. Use `PORT` to change it. The browser build runs from the local Node service. For the unrestricted Mac app, install the Xcode command line tools and run `npm run mac`. For separate Windows and Mac invite builds see [Private trials](TRIALS.md).

### Develop on Windows

Install Git, Node.js 22.13 or later, FFmpeg, and FFprobe. Make sure PowerShell can find these programs on `PATH`. Sign in to GitHub with an account that has access to the repository.

```powershell
git clone https://github.com/takshlabs/svara.git
Set-Location svara
npm.cmd ci
npm.cmd run dev
```

Open the local URL printed by the service. Use `Ctrl+C` to stop it.

The Windows desktop project is in `desktop/windows`. Install the .NET 10 SDK to compile it. After `npm.cmd ci`, run these commands from the project root to compile the desktop project and test Rekordbox import over a Windows named pipe. Keep FFmpeg and FFprobe on `PATH`.

```powershell
dotnet build desktop/windows/Svara.Windows.csproj
node --test test/windows-desktop.test.mjs
```

Use the [Windows installer build steps](TRIALS.md#cloudflare-setup) on macOS to package the desktop project with its runtime files and the WebView2 installer. Use Windows 11 to test installation and startup.

### Development checks

The Aeonik Fono font is a local licensed asset. The browser uses fallback fonts if the file is absent. To run the font check in `npm run test:ui`, put your licensed copy at `public/aeonik-fono-regular.otf` before you build.

| Command | Check |
| --- | --- |
| `npm test` | Audio signals, matching, cue times, format fixtures, database behavior |
| `npm run test:responsive` | Workspace breakpoints, gallery spacing, map controls and table overflow. Set `WEBKIT=1` to use WebKit. |
| `npm run test:ui` | Chromium import, playback, editing, navigation, transition preview, and export |
| `node test/library-setup.mjs` | First launch, combined music and Rekordbox import, and restart. Set `WEBKIT=1` to use WebKit. |
| `WEBKIT=1 npm run test:ui` | The same workflow in WebKit |
| `npm run test:finding` | Track discovery and insertion, playlist picking, transition search, and destination search. Set `WEBKIT=1` to run it in WebKit. |
| `node test/ui-collection.mjs "/path/to/app data"` | Layout, playback, rescan, and XML export against a copy of the linked collection |
| `node test/preview-audit.mjs "/path/to/app data"` | Preview plans for the linked collection and render checks across source formats |
| `Svara.app/Contents/MacOS/Svara --smoke-test` | Native startup with a temporary library |
| `TAAL_BENCH=$(mktemp -d) node test/bench.mjs` | Synthetic 10,000-track metadata test on macOS |

The browser tests require the Playwright browser binaries. Install them with `npx playwright install chromium webkit` if necessary.

See the [original engineering and research notes](ENGINEERING.md) for the 0.1 design and the [0.2 validation report](REKORDBOX-VALIDATION.md) for current results.
