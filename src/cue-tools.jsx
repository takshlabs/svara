// Cue actions shared by the player lanes, the Cues tab and the keyboard. Every change goes through the store's
// `changeCues`, which saves it, keeps it on the undo stack and shows a toast with Undo.
import { useApp } from "./common";
import { barBeatAt, barBeatLabel, beatGrid, quantize } from "./beatgrid.mjs";
import {
  MEMORY,
  assignSlots,
  hotCueAt,
  isHot,
  kindName,
  movedCue,
  nextFreeSlot,
  slotLetter,
  withCue,
  withHotCue,
  withMemoryCue,
  withoutCue,
} from "./cue-standards.mjs";

// "1:42.5": minutes, seconds and tenths, cut (not rounded) so the readout never runs ahead of the audio.
export function clock(seconds) {
  const tenths = Math.floor(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 10 + 1e-6);
  return Math.floor(tenths / 600) + ":" + String(Math.floor(tenths / 10) % 60).padStart(2, "0") + "." + (tenths % 10);
}

const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

export function useCueTools() {
  const { audio, look, readOnly, changeCues, notify, seek, setPanel, setTab } = useApp();
  const loaded = (t) => !!t && audio.current?.dataset.id === t.id;
  const canEdit = (t) => loaded(t) && !readOnly && !t.away;
  const playhead = (t) => (loaded(t) ? audio.current.currentTime || 0 : 0);
  function snap(t, time) {
    const a = audio.current;
    const duration = (loaded(t) && a.native && a.duration) || (t.duration > 0 ? t.duration : Infinity);
    const position = time >= duration ? Math.max(0, duration - 0.001) : Math.max(0, time);
    if (look.quantize === false) return position;
    const grid = beatGrid(t);
    const nearest = quantize(grid, position);
    if (nearest >= 0 && nearest < duration) return nearest;
    const inside = quantize(grid, position, "beat", nearest < 0 ? "after" : "before");
    return inside >= 0 && inside < duration ? inside : position;
  }
  const where = (t, time) => barBeatLabel(barBeatAt(beatGrid(t), time)) || clock(time);
  const cuesOf = (t) => assignSlots(t?.cues ?? []);
  function refuse(t) {
    notify(
      readOnly
        ? "Srāva is read-only."
        : t?.away
          ? "This track is not on this computer."
          : "Play or select the track to change its cues.",
    );
    return null;
  }
  function setHot(t, num, at) {
    if (!canEdit(t)) return refuse(t);
    const time = snap(t, at ?? playhead(t));
    return changeCues(t, withHotCue(t.cues ?? [], num, time), `Set hot cue ${slotLetter(num)} at ${where(t, time)}`);
  }
  function addMemory(t, at, note = "") {
    if (!canEdit(t)) return refuse(t);
    const time = snap(t, at ?? playhead(t));
    return changeCues(t, withMemoryCue(t.cues ?? [], time), note + `Added a memory cue at ${where(t, time)}`);
  }
  const tools = {
    canEdit,
    playhead,
    snap,
    where,
    setHot,
    addMemory,
    // A hot cue in the next free pad A–H, else a memory cue.
    addCue(t, at, memory = false) {
      if (!canEdit(t)) return refuse(t);
      const num = memory ? MEMORY : nextFreeSlot(cuesOf(t));
      if (num !== MEMORY) return setHot(t, num, at);
      return addMemory(t, at, memory ? "" : "Pads A–H are full. ");
    },
    moveCue(t, index, time) {
      const cue = cuesOf(t)[index];
      if (!cue) return null;
      if (!canEdit(t)) return refuse(t);
      return changeCues(t, movedCue(t.cues, index, time), `Moved the ${lower(kindName(cue))} to ${where(t, time)}`);
    },
    changeCue(t, index, patch, label) {
      const cue = cuesOf(t)[index];
      if (!cue) return null;
      if (readOnly) return refuse(t);
      return changeCues(t, withCue(t.cues, index, patch), label ?? `Changed the ${lower(kindName(cue))}`);
    },
    deleteCue(t, index) {
      const cue = cuesOf(t)[index];
      if (!cue) return null;
      if (readOnly) return refuse(t);
      return changeCues(t, withoutCue(t.cues, index), `Deleted the ${lower(kindName(cue))}`);
    },
    deleteHot(t, num) {
      const index = cuesOf(t).findIndex((c) => isHot(c) && c.num === num);
      if (index < 0) return notify(`Hot cue ${slotLetter(num)} is empty.`);
      return tools.deleteCue(t, index);
    },
    // Go to a cue. `play` undefined keeps the play state.
    jump(t, cue, play) {
      if (!t || !cue) return;
      seek(cue.time, play ?? (loaded(t) && !audio.current.paused), t);
    },
    seekTo(t, time) {
      seek(time, false, t);
    },
    // A pad or a number key: jump to the hot cue and play, or store the playhead in an empty pad.
    pressHot(t, num) {
      if (!t) return;
      const cue = hotCueAt(cuesOf(t), num);
      if (cue) return tools.jump(t, cue, true);
      if (canEdit(t)) return setHot(t, num);
      notify(`Hot cue ${slotLetter(num)} is empty.`);
    },
    openCues() {
      setPanel(true);
      setTab("Cues");
    },
  };
  return tools;
}
