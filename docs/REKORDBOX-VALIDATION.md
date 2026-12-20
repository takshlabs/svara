# Taalsamhit 0.2 validation

## Linked collection

The application references the music in `~/Documents/TKZ-Main/TKZ-downloads`. The original Rekordbox 7 export is in the Taalsamhit application data folder. Open **Sources** to see both paths.

| Check | Result |
| --- | ---: |
| Local audio files analyzed | 1,419 |
| Files with Rekordbox metadata | 1,368 |
| Files without a Rekordbox match | 51 |
| Old paths linked by unique filename and byte size | 28 |
| Old paths without a match inside the folder | 0 |
| Rekordbox records outside the linked folder | 328 |
| Rekordbox playlists in Taalsamhit | 44 |
| Ordered playlist entries checked | 1,657 |
| Beat grid segments checked | 1,955 |
| Cue and loop records checked | 171 |
| Files processed by the local tag model | 1,419 |
| Files with at least one model tag suggestion | 1,268 |

The verification checks that export keeps playlist order, repeated positions, grid segment times and meter, and cue details. It reads the output with a fresh parser and compares the values with the source. It also checks the in-scope path choices against the original snapshot. The full snapshot contains 56 playlists and 1,724 records. Playlists with only out-of-scope tracks are absent from Taalsamhit.

Each of the 28 old paths maps to a current path with a Rekordbox record. The app uses the current record when two paths refer to the same file. Four pairs have different cue records. Both records remain available in the XML snapshot. The comparison uses filename and byte size because the original file locations are unavailable.

The **Rekordbox XML** export supports grids, hot cues, memory cues, loop endpoints, and cue colors. The Rekordbox 7 file chooser accepted the XML path during the test. Import into the live collection and hardware playback still need validation. The test restored the original XML path and browser setting.

## Analysis results

The tempo estimate matched the Rekordbox BPM within 1% on 1,338 of 1,368 tracks. The independent key estimate agreed on 841 of 1,368 tracks. These compare two analysis systems on this collection. They do not measure accuracy against hand-labeled audio. Taalsamhit uses Rekordbox metadata when available and shows the independent estimate on the **Analysis** tab.

The earlier energy estimate gave 1,289 files the highest score. The new scale ranks an audio score within the collection. It uses RMS, pulse strength, bass level, and brightness. It spans 1 to 10, with equal signals sharing a rank. A rescan can change the rank when the collection changes. A manual energy edit keeps its value.

The tag model is YAMNet. It inspects short excerpts for broad sounds, moods, and styles. Its genre predictions are too broad for labels such as liquid drum and bass or dark rollers. It can miss events outside the excerpts. The app keeps model labels as suggestions and preserves their separation from imported tags. See [model details and reproducible setup](../ml/README.md).

Cue suggestions use regular pulse and changes in the level of the audio. They can supplement the current cue list. The transition preview uses local tempo and meter at each cue. It disables tempo matching when the overlap crosses a grid change. The player uses two browser audio elements, so exact timing still needs a listening check.

## Interface work

The update adds a source audit, a folder browser, a Rekordbox playlist tree, a cue editor, and an analysis view. The interface uses quick press feedback, specific transition properties, and reduced motion support. Dense lists keep direct navigation and the player stays in place. Design references were [Emil Kowalski’s design engineering skill](https://github.com/emilkowalski/skills/tree/main/skills/emil-design-eng) and [Inspora’s product gallery](https://www.inspora.design/?category=Product).

## Repeat the checks

```sh
npm test
npm run test:ui
WEBKIT=1 npm run test:ui
node test/collection-audit.mjs "$HOME/Library/Application Support/Taalsamhit"
node test/ui-collection.mjs "$HOME/Library/Application Support/Taalsamhit"
WEBKIT=1 node test/ui-collection.mjs "$HOME/Library/Application Support/Taalsamhit"
```

The tests cover a linked track that moved, repeated playlist positions, manual edits across rescans, grid changes, cue and loop metadata, energy calibration, playback, and XML export. The collection UI checks use a temporary copy of the application database. The app uses the [Rekordbox XML specification](https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf).
