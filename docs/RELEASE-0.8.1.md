# Srāva 0.8.1

## Track inspector

Use ⌘I to open the inspector. Drag its left edge to set a width from 300 to 420 pixels. Double-click the edge to restore 328 pixels.

- Pin a track to keep its details visible while you browse. The arrows follow the current track order.
- Select an energy or danceability bar to save a manual value. A dot identifies a manual edit.
- Click the artist name to filter All Tracks. Select a harmonic key to filter Mix next. Use Shift-click to apply the key to All Tracks.
- Click the waveform or a cue to start playback there. Add cues only when the inspector and player show the same track.
- Use keys 1 to 4 while the inspector has focus to switch tabs.
- Select Re-analyze to measure loudness and spectral power again. This keeps your track edits and beat grid.

## Window layout

The standard build starts with Legacy. Select Settings → Appearance → Window layout → Compact to use the new sidebar, tabs, and navigation history. Both layouts include the new inspector.

The development build starts with Compact and includes the color controls. Run `npm run mac:dev` to build it. Run `npm run mac` for the standard build.

## Windows

Run `npm run windows` for the standard build and `npm run windows:dev` for Srāva Dev. Each command writes an installer to `release/`: `Srava-Windows-Setup.exe` or `Srava-Dev-Windows-Setup.exe`. The build needs Git Bash, the .NET 10 SDK and NSIS (`TAAL_DOTNET`, `TAAL_MAKENSIS`).

- The app uses the same library folder as the Mac app (`%LOCALAPPDATA%\Svara`) and has no pilot gate. Srāva Dev keeps separate window and layout settings.
- The installer includes Node.js 24.24.0 and FFmpeg 9.1, the versions the pilot uses. The Mac app uses Homebrew versions.
- Shortcuts use Ctrl in place of ⌘. Use Ctrl+I to open the inspector.
- Show in File Explorer replaces Reveal in Finder.
- The title bar follows the light or dark interface style. The window keeps its size and position.
- Run `node test/windows-app.mjs release/Srava-Windows-Setup.exe` on a test account to install, check and uninstall a build.

[Previous release](RELEASE-0.8.0.md)
