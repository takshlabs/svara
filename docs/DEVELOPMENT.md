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
| `node server/playlist-check.mjs "/path/to/app data" --skip "Name,Name"` | Playlist check: for each ordered playlist, how often the track played next is in the Classic and Learned top 10 and top 100. Reads the library without changing it. Skip lists that aren't in play order; without `--skip` it skips what the last learn skipped. Learned uses the saved learned rules. |
| `node server/learn.mjs "/path/to/app data" --skip "Name,Name"` | Learn the Learned rules from the ordered playlists, as Settings → Library does. Prints the held-out result and weights. Writes only the `learnLast`, `learnSkip` and, when Learned beats Classic, `learnedRules` settings. |
| `node server/sound-vectors.mjs "/path/to/app data"` | Find CLAP sound vectors for tracks without one, as Settings → Library does. Needs `ml/clap-audio.onnx` and ONNX Runtime (`ml/README.md`). Close Svara first. Writes only each track's `sound` field. |
| `npm run test:finding` | Track discovery and insertion, playlist picking, transition search, and destination search. Set `WEBKIT=1` to run it in WebKit. |
| `npm run test:rules-ui` | Next-track rules: the Classic/Learned switch, learning from playlists in Settings, and Learned ranking by stored sound vectors. Set `WEBKIT=1` to run it in WebKit. |
| `npm run test:basket-ui` | The basket: adding from rows, the menu and by dragging, selecting several tracks, dropping onto sets, and saving. Set `WEBKIT=1` to run it in WebKit. |
| `npm run test:flow-ui` | Flow sets: creating one, dropping from the basket, branching, linking, inserting, moving, undo, keyboard use, transition labels, basket ranking, routes and the main path, and saving. Set `WEBKIT=1` to run it in WebKit. |
| `node test/ui-collection.mjs "/path/to/app data"` | Layout, playback, rescan, and XML export against a copy of the linked collection |
| `node test/preview-audit.mjs "/path/to/app data"` | Preview plans for the linked collection and render checks across source formats |
| `Svara.app/Contents/MacOS/Svara --smoke-test` | Native startup with a temporary library |
| `TAAL_BENCH=$(mktemp -d) node test/bench.mjs` | Synthetic 10,000-track metadata test on macOS |

The browser tests require the Playwright browser binaries. Install them with `npx playwright install chromium webkit` if necessary.

See the [original engineering and research notes](ENGINEERING.md) for the 0.1 design and the [0.2 validation report](REKORDBOX-VALIDATION.md) for current results.

## Accounts and sync in 0.8.0

Use `npm run preview` from the project root. This starts the local test service on port 18780 and the app on port 18781. Use a test email address. The terminal shows the code. No email is sent. Stop the preview with Ctrl+C.

The preview saves its keys in `release/local.env`. It saves accounts, sync records and a separate app library in `release/preview-data`. Keep the keys private. Do not use them for a public build. Use `node desktop/preview.mjs --service-only` with the test installers. Run `node desktop/test-service.mjs` to prepare the two launcher scripts.

| Part | Source |
| --- | --- |
| Account and billing APIs | `cloud/worker.mjs`, `cloud/billing.mjs` |
| Sync storage | `cloud/vault.mjs` |
| Account client and read-only rules | `server/account.mjs`, `server/policy.mjs` |
| Sync engine and song IDs | `server/sync.mjs`, `server/sid.mjs`, `src/portable.mjs` |
| Account controls | `src/account.jsx`, `src/account.mjs` |

Run `npm run build`, `npm test`, `npm run test:account-ui` and `npm run test:preview`. The browser test needs Playwright Chromium. Set `WEBKIT=1` to use WebKit. The preview test needs both ports free.

For a configured build, set these environment variables before you run `bash desktop/trial-mac.sh` or `bash desktop/windows.sh` on the Mac build host.

- Set `SVARA_CLOUD_URL` to the HTTPS origin of the account service.
- Set `SVARA_SITE_URL` to the separate account portal origin. The app opens the account and device links there.
- Set `SVARA_PASS_KEY` to the base64 public key from `node cloud/keys.mjs`. Keep the signing key on the service.
- Leave `TRIAL_URL` unset. The staging script rejects both access modes together.

The desktop packager includes the interface and uses Outfit. In a development build, you can put the licensed font in `public/aeonik-fono-regular.otf`. The file is outside Git. A normal `npm run dev` without account configuration keeps the original unrestricted development mode.
