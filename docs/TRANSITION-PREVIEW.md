# Transition preview

Open **Preview transition** for two tracks. The upper waveform shows track A. The lower waveform shows track B. The white line shows the playback position. The small waveforms below show the mixed audio.

| Action | Control |
| --- | --- |
| Scrub the mix | Drag either waveform. Release it to continue playback if the mix was playing. |
| Go to a position | Click a waveform or the small overview. |
| Move one cue | Hold Shift and drag one waveform. You can also select **Move cues**. |
| Ignore the grid | Hold Alt or Option while you drag. To keep this setting, switch off **Snap to grid**. |
| Move one beat | Focus the overview. Use the left or right arrow key. |
| Adjust the cue by a fixed distance | Use the beat jump pads for A or B. Select **Auto** to restore the automatic cue for that deck. |
| Repeat part of the mix | Select a loop length in beats. Use **½** or **2×** to change the length. Select **Exit loop** to continue. |
| Keep the cues and fade settings | Select **Save mix**. The loop applies to this preview only. |

## How Srāva checks a grid

The preview uses your edited grid first, then the imported Rekordbox grid. For an estimated grid, Srāva checks peaks in three frequency bands at 150 columns per second. It compares the timing of attacks in groups of 16 beats. Each group needs attacks on at least four different beats. The check rejects competing pulses and drift. It can bridge one quiet group between two matching groups if the quiet group has no conflicting pulse.

The preview compares changes in bass and overall level before and after each possible section boundary. It looks for a sustained rise on B and a late decrease on A. If the first rise has a weak lead-in, Srāva can use a later rise. Use **Track B target** to select a different rise. Your drop and peak cues take priority over inferred targets.

**Checked grid** means that the estimated pulse passed the checks for the fade. The checks cannot prove where a musical phrase starts. A manual beat jump can move a cue into a weak section. Srāva then uses the original playback speeds. If the beat markers are wrong, close the preview and correct the grid in the player. The preview does not change the track grid or its stored cues.

## Engineering references

- [Mixxx transport and quantization controls](https://manual.mixxx.org/2.5/en/chapters/user_interface) describe beat jumps, loops and cue snapping.
- [CueIt](https://github.com/CurePortal/Cueit) separates grid detection, section analysis and cue selection.
- [PulseGrid](https://github.com/ysy-ym/pulsegrid) uses the two tracks in a transition to select cue points.

Srāva uses its own waveform data, beat grid, stereo time stretch and Web Audio playback. No external service receives the audio.

## Verification

After `npm run build`, run `node test/transition-preview.mjs` and `WEBKIT=1 node test/transition-preview.mjs`. Each run imports the reference album into a temporary library. The test checks all six ordered pairs and operates the controls on one pair. The tests in `test/transition-grid.test.mjs` also check drift, missing pulses, phase changes, edited grids and manual cues.
