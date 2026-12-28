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

[Previous release](RELEASE-0.8.0.md)
