# Changelog

This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.9.3] - 2027-01-03

### Added

- In Transition preview, drag either waveform to move through the mix. Use cue jumps, beat loops, and grid snapping to adjust the fade. Select **Save mix** to keep the cues and fade settings. See [Transition preview](docs/TRANSITION-PREVIEW.md).

### Changed

- In a DJ set with chapters, use **Find tracks** to search and preview a mix. **Insert after** sets the track that Srāva uses for suggestions. Selecting or playing another track keeps this choice.
- Use the arrows in **Find tracks** to return to an earlier search in the same set. Search history lasts until you close the app. Use the basket to keep tracks for later.
- Transition preview checks the beat grids across the fade. When it cannot confirm alignment, it plays at the original speeds.
- All Tracks, Favorites, Recently Added and linked lists use one track table. Labels align with their values in every style. Narrow windows remove optional columns instead of scrolling sideways. See [the track table specification](docs/TRACK-TABLE.md).
- Click the artwork to play a track. Favorite, Add to set and More keep their own column.
- The Columns menu is at the end of the header. Right-click the header to open it. Hidden columns stay with the library.
- Unrated tracks show an empty Rating cell. Bitrate shows the value; the tooltip gives the unit.
- All track tables show the same status strip.
- Grid cards show energy as E1 to E10, as the table does, and no longer show the cue count.
- Scatter Map and Track Graph track lists, the track menu and the command palette show flat rows instead of bordered boxes.
- Menus, the command palette and view buttons use sentence case. The track menu says "Add to basket".
- Settings has one Close button.
- Focus rings and drop targets use the style accent color.
- Windows uses one title bar and supports import from multiple folders. A second launch opens the existing window.

### Fixed

- Mix next rows in the inspector stay inside the panel.
- Sorting large libraries by text columns is faster.
- With reduced motion on, looping animations stop instead of flickering.
- Zooming in Scatter Map on a very large selection no longer fails in WebKit.
- The Filters button tells screen readers how many filters are on. "Add tracks" and "Back" buttons have names that match their text.

### Other changes since 0.9.0

- Add welcome screens for sign-in and saved sessions. Open the library from the welcome screen or turn on auto-open.
- Manage your profile, devices, subscription, receipts, and privacy settings from the User Button.
- Open Google sign-in and Razorpay checkout outside the app display.
- Keep local playback, edits, and export available after a trial or subscription ends.
- Organize match controls, set membership, and view status in responsive panels.
- Link imported folders in Sources and turn on automatic imports or updates from a linked Rekordbox XML export.
- Keep the workspace readable during a drag. Highlight drop targets and support touch reordering in playlists and the queue.
- Use a slight blur behind Transition preview.
- Keep offline tracks and their edits. Review import differences and locate a replacement file.
- Undo set order changes, list deletion, and clearing filters.

## [0.9.0] - 2026-12-31

### Changed

- Compact is the default layout. The previous layout stays hidden. Saved panel widths still apply.
- Srāva and Srāva Light use the Edition 03 colors, symbols, surface textures, and dividers. Bricolage Grotesque is the default interface font. Azeret Mono shows track data.
- The player spans the window. On narrow screens, the waveforms move below the controls.
- The track table, grid, inspector, and Track Graph use the new visual style. Track totals appear in the status bar above the player. Track Graph panels have a consistent inset and gap. Filters, export options, and set menus open beside their controls.
- Sample tracks and tracks without cover art use [contour artwork](src/brand/README.md). Existing covers stay in place.

### Fixed

- Hold the close-up waveform to pause playback. Drag to preview a new position. Release to seek once and restore the previous playback state. Press Escape to cancel the drag.
- The close-up waveform and beat grid move together between pixels. A track change cancels pending waveform requests.

## [0.8.5] - 2026-12-30

### Added

- Native playback on macOS 15 or later. Both deck waveforms use the PCM frames that the Mac engine plays.

- A moving, beat-gridded close-up waveform above the full-track overview in the player, with `bar.beat` counters, a next-cue countdown, zoom, a 3-Band color option, and a high-resolution detail measurement.
- Rekordbox hot cues A–P and memory cues in every view: pads, keys 1–8, the Cues tab, quantize, Colorful or CDJ cue colors, load points, and undo.
- Beat grid edits: downbeat at the playhead, shift, tempo, and reset.
- Drag focus: the Basket opens and drop targets stand out while tracks move. Favorites takes dropped tracks. B puts the selection in the Basket.
- Password sign-in, account recovery, and optional Google sign-in for account builds.
- One checklist for initial library setup.

### Fixed

- Preserve the selected position when Native Audio switches to WebKit after an audio failure.
- Keep quantized cues within the track and honor a load cue at 0:00.

### Changed

- The Compact layout takes the colors of the interface style.
- Remove the phrase boxes above the player waveform. The player is 8 px taller.
- Number keys play hot cues. The inspector tabs no longer use 1–4.
- Rekordbox XML keeps cue slots, types, loops, colors, and edited beat grids.
- Use the operating system credential store for desktop sessions.
- Use a shared table for track lists and reduce redraws during selection and playback.

## [0.8.1]

- Added the resizable track inspector, live cue controls, and compact window layout.

[Unreleased]: https://github.com/takshlabs/svara/compare/v0.9.3...main
[0.9.3]: https://github.com/takshlabs/svara/compare/v0.9.0...v0.9.3
[0.9.0]: https://github.com/takshlabs/svara/tree/v0.9.0
[0.8.5]: https://github.com/takshlabs/svara/tree/v0.8.5
[0.8.1]: https://github.com/takshlabs/svara/tree/0.8.1
