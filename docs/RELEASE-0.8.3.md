# Srāva 0.8.3

## A player that reads like a CDJ

- The player shows a moving close-up of the track above the full-track overview. The needle stays at 25% of the width, so you see more of what comes next. Select the chip in the lane corner to center it.
- Beat grid lines come from Rekordbox, from your edit, or from a steady tempo estimate. Bar numbers sit on the downbeats. Beside the waveform, `60.2` shows bar 60, beat 2; the right side counts the beats to the next cue.
- The close-up shows 8 bars. Hold Ctrl (⌘ on a Mac) and scroll to show 2 to 32 bars. Scroll without a key to move a few beats. Drag the waveform to move through the track. Use ← and → to move one beat, with Shift one bar.
- The overview shows the whole track, the part that is played, and the part the close-up shows. Point at it to see the distance from the playhead in bars.
- The row of boxes above the player waveform is gone.
- Settings → Appearance → Player: choose RGB or 3-Band waveform colors (blue lows, amber mids, white highs), Colorful or CDJ cue colors, the playhead position, and quantize.

## Cues follow Rekordbox

- Hot cues A to H are pads, and I to P show when a track has them. Memory cues are red triangles under the waveform. Loops show their length.
- Press 1 to 8 to play from hot cue A to H. On the track in the player, an empty pad stores the playhead. Shift + 1 to 8 deletes the hot cue. M adds a memory cue at the playhead.
- Double-click the waveform to set a hot cue in the next free pad (Shift: a memory cue). Drag a cue to move it. With quantize on (Q in the player, or Shift + Q), cues snap to the beat.
- The Cues tab lists every cue by time, with its bar and beat. Right-click a pad or select Edit to change the name, the start, the loop end, the slot, or the color (the 16 Rekordbox colors).
- Every cue and grid change shows a message with Undo. Ctrl + Z (⌘ + Z) also undoes it, except in a Flow, which has its own undo.
- Rekordbox XML import and export keep the slot, the type, the loop end, the color, and your grid edits. A track that you drop on the player loads at its Load cue or its first memory cue.

## Beat grid

Press G or select the BPM in the player. Put the downbeat at the playhead, move the grid by 1 or 10 ms, change the tempo by 0.01 BPM or by half or double, or go back to the imported grid. Tempo changes are for steady grids only.

## Compact layout and a calmer interface

- The Compact layout takes the colors of your interface style: a hint of the style's background in the surfaces and the style's accent color. Its structure, type, and density do not change.
- While you drag tracks, the Basket opens and the places that take tracks stand out: the Basket, Favorites, your sets and playlists, an open Queue, and the player. The rest of the window steps back. The Basket closes again if the tracks went somewhere else.
- B puts the selected tracks in the Basket. The selection toolbar stays above an open Basket.

## Keyboard changes

| Key | Action |
| --- | --- |
| 1–8 | Play from hot cue A–H, or set it at the playhead |
| Shift + 1–8 | Delete hot cue A–H |
| M | Add a memory cue at the playhead |
| Shift + Q | Switch quantize on or off |
| G | Open or close the beat grid |
| B | Put the selection in the Basket |
| Ctrl + Z (⌘ + Z) | Undo the last cue or grid change |

The inspector tabs no longer use 1 to 4. Select the tab instead.
