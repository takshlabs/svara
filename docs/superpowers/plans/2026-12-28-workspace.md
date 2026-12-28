# Srāva workspace on main

Use the supplied three-plane design. Keep the audio engine, database and import review process.
Run npm run build before browser tests. Use temporary libraries.

- [x] Test window control positions in desktop/main.swift. Align the controls in window coordinates. Send file drops to the existing review process.
- [x] Test navigation with Queue open. Use separate drawer state in src/app.jsx. Update src/dialogs.jsx for queue order, duration, set creation and source detection.
- [x] Check computed colors and spacing in the local build. Update the shell, table, src/deck.jsx and src/set-canvas.jsx. Keep the existing transition preview.
- [x] Test selection and shortcuts in the table and both maps. Share commands with the context menu and search. Check that text fields retain keyboard input.
- [x] Run npm test, browser tests and npm run mac. Test the local app with a separate data directory.

## Local verification

The base commit is 806d83f. Use a separate test library for each test.
The queue follows the current view until the first manual change. Save it as a DJ set to keep it after a restart.
The A key adds tracks to the last DJ set you opened. If you did not open a set, it opens the destination list.

- The macOS build, code signature check and native WebKit smoke test passed.
- The Node test suite passed 238 tests. The optional CLAP test did not run because the model was absent.
- The WebKit tests covered layout, the queue, XML import and export, waveform data, audio playback, transitions, keyboard commands, account access and match rules.
- The tests used simulated file drops. They did not use Finder.

To test the packaged web files and server, run these commands from the worktree.

```sh
npm run mac
./Srāva.app/Contents/MacOS/Svara --smoke-test
export SRAVA_TEST_RESOURCES="$PWD/Srāva.app/Contents/Resources"
WEBKIT=1 node test/workspace-ui.mjs
WEBKIT=1 node test/drawers-ui.mjs
```
