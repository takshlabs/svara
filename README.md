<img src="public/logo.svg" width="72" height="72" alt="Srāva logo">

# Srāva

Srāva helps DJs prepare sets on macOS and Windows. It imports Rekordbox libraries, analyzes tracks, and helps you plan transitions. Audio stays on your computer. Account builds sync sets, playlists, and track edits.

## Repository map

| Path | Contents |
| --- | --- |
| `src/`, `public/` | Shared React interface, CSS, and assets |
| `server/` | Local Node.js service, SQLite library, and audio analysis |
| `desktop/` | macOS Swift shell and shared packaging |
| `desktop/windows/` | Windows .NET shell, WebView2, and NSIS installer |
| `cloud/`, `licensing/` | Hosted account service and pilot access |
| `ml/`, `test/`, `docs/` | Optional local model, checks, and documentation |

```mermaid
flowchart LR
    Mac["macOS · Swift and WKWebView"] --> UI["Shared React and CSS"]
    Win["Windows · .NET and WebView2"] --> UI
    UI --> Node["Local Node.js service"]
    Node --> SQLite["SQLite library"]
    Node --> Audio["Audio files and analysis"]
    Node -. "Account builds" .-> Cloud["Hosted sync"]
```

## Build and test

Install Node.js 22.13 or later, npm, FFmpeg, and FFprobe. Run commands from the repository root.

| Task | Command |
| --- | --- |
| Install packages | `npm ci` |
| Run in a browser | `npm run dev` |
| Build and test shared code | `npm run check` |
| Build macOS with Xcode Command Line Tools | `npm run mac` |
| Build the Windows host with the .NET 10 SDK | `dotnet build desktop/windows/Svara.Windows.csproj -c Release` |
| Package the 0.8.2 Windows app with .NET 10, Git Bash, and NSIS | `npm run windows` from the 0.8.2 source |

For a local account test, run `npm run preview` and open <http://127.0.0.1:18781>. The terminal shows the sign-in code.

[Development](docs/DEVELOPMENT.md) · [Cloud setup](cloud/README.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)
