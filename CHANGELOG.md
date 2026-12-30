# Changelog

This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]

Planned for 0.8.3, on top of the 0.8.2 changes that are not tagged yet.

### Added

- A moving, beat-gridded close-up waveform above the full-track overview in the player, with `bar.beat` counters, a next-cue countdown, zoom, a 3-Band color option, and a high-resolution detail measurement.
- Rekordbox hot cues A–P and memory cues in every view: pads, keys 1–8, the Cues tab, quantize, Colorful or CDJ cue colors, load points, and undo.
- Beat grid edits: downbeat at the playhead, shift, tempo, and reset.
- Drag focus: the Basket opens and drop targets stand out while tracks move. Favorites takes dropped tracks. B puts the selection in the Basket.
- Password sign-in, account recovery, and optional Google sign-in for account builds.
- One checklist for initial library setup.

### Changed

- The Compact layout takes the colors of the interface style.
- Remove the phrase boxes above the player waveform. The player is 8 px taller.
- Number keys play hot cues. The inspector tabs no longer use 1–4.
- Rekordbox XML keeps cue slots, types, loops, colors, and edited beat grids.
- Use the operating system credential store for desktop sessions.
- Use a shared table for track lists and reduce redraws during selection and playback.

## [0.8.1]

- Added the resizable track inspector, live cue controls, and compact window layout.

[Unreleased]: https://github.com/takshlabs/svara/compare/0.8.1...release/0.8.2
[0.8.1]: https://github.com/takshlabs/svara/tree/0.8.1
