# Repository instructions for coding agents

- Use ADS-STE100 Simplified Technical English for user-facing text.
- Use `desktop/` for macOS and packaging, `desktop/windows/` for the Windows host, and `src/` or `server/` for shared code. Limit edits to the paths that the task requires.
- Keep changes for unrelated platforms in separate PRs. Branch from `main` and use the branch and commit conventions in [CONTRIBUTING.md](CONTRIBUTING.md). Never push directly to `main`.
- Preserve existing work, commits, and tags. Get explicit approval before you delete refs, discard changes, rewrite history, force-push, or move groups of files.
- Keep secrets, signing material, SQLite databases, personal Rekordbox exports, and local music outside Git.
- For every manual or automated Srāva app test, import the real tracks from `~/Documents/TKZ-Main/TKZ-downloads/ALIX PEREZ - Alix Perez - Sabotage LP` into a temporary library. If the folder is unavailable, report the blocker. Keep the tracks and temporary library out of Git.
- Run `npm run test:waveform` and `WEBKIT=1 npm run test:waveform` after changes to waveform selection or playback.
- Before opening a PR, run `npm ci` and `npm run check`. For macOS changes, run `npm run mac` on macOS. For Windows changes, run `dotnet build desktop/windows/Svara.Windows.csproj -c Release` on Windows. On 0.8.2 and later, run `npm run windows` for installer changes. Report which checks ran and their results.
