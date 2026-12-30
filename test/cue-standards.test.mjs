import test from "node:test";
import assert from "node:assert/strict";
import {
  CDJ_HOT_CUE,
  CDJ_HOT_LOOP,
  MEMORY_CUE,
  MEMORY_LOOP,
  REKORDBOX_PALETTE,
  assignSlots,
  cueKind,
  cueRgb,
  cueStart,
  cueTitle,
  defaultColor,
  formatSeconds,
  hotCueAt,
  inkOn,
  memoryCues,
  nextCue,
  nextFreeSlot,
  normalizeCue,
  normalizeCues,
  rgbCss,
  slotFromLetter,
  slotLetter,
  sortCues,
} from "../src/cue-standards.mjs";

test("Rekordbox slots map to letters A–P and memory cues have none", () => {
  assert.equal(slotLetter(0), "A");
  assert.equal(slotLetter(7), "H");
  assert.equal(slotLetter(8), "I");
  assert.equal(slotLetter(15), "P");
  assert.equal(slotLetter(16), "");
  assert.equal(slotLetter(-1), "");
  assert.equal(slotFromLetter("c"), 2);
  assert.equal(slotFromLetter("P"), 15);
  assert.equal(slotFromLetter("Z"), -1);
});

test("cue kinds follow Type and Num", () => {
  assert.equal(cueKind({ time: 1, type: 0, num: 2 }), "hot");
  assert.equal(cueKind({ time: 1, type: 4, num: 2, end: 3 }), "hot-loop");
  assert.equal(cueKind({ time: 1, type: 0, num: -1 }), "memory");
  assert.equal(cueKind({ time: 1, type: 4, num: -1, end: 3 }), "memory-loop");
  assert.equal(cueKind({ time: 1, type: 4, num: -1, end: 0.5 }), "memory", "a loop needs an end after its start");
  assert.equal(cueKind({ time: 1, type: 3, num: -1 }), "load");
  assert.equal(cueKind({ time: 1, type: 1, num: -1 }), "fade-in");
  assert.equal(cueKind({ time: 1, type: 2, num: -1 }), "fade-out");
  assert.equal(cueKind({ time: 1 }), "memory");
  assert.equal(cueTitle({ time: 1, type: 0, num: 1, name: "Drop" }), "Hot cue B · Drop");
  assert.equal(cueTitle({ time: 1, type: 4, num: -1, end: 2, name: "" }), "Memory loop");
});

test("colors: stored RGB in Colorful mode, hardware colors in CDJ mode", () => {
  const hot = { time: 1, type: 0, num: 0, color: [1, 2, 3] };
  assert.deepEqual(cueRgb(hot), [1, 2, 3]);
  assert.deepEqual(cueRgb(hot, "cdj"), CDJ_HOT_CUE);
  assert.deepEqual(cueRgb({ time: 1, type: 4, num: 0, end: 2 }, "cdj"), CDJ_HOT_LOOP);
  assert.deepEqual(cueRgb({ time: 1, num: -1, color: [9, 9, 9] }, "cdj"), MEMORY_CUE);
  assert.deepEqual(cueRgb({ time: 1, type: 4, num: -1, end: 2 }), MEMORY_LOOP);
  // Uncolored hot cues take the Rekordbox COLORFUL pad defaults.
  assert.deepEqual(cueRgb({ time: 1, num: 0 }), [255, 18, 123]);
  assert.deepEqual(cueRgb({ time: 1, num: 1 }), [80, 180, 255]);
  assert.deepEqual(defaultColor(9), defaultColor(1));
  assert.equal(REKORDBOX_PALETTE.length, 16);
  assert.deepEqual(REKORDBOX_PALETTE[9].rgb, CDJ_HOT_CUE);
  assert.equal(rgbCss([40, 226, 20]), "rgb(40, 226, 20)");
  assert.equal(rgbCss([40, 226, 20], 0.5), "rgba(40, 226, 20, 0.5)");
  assert.equal(inkOn([40, 226, 20]), "#0b0b0f");
  assert.equal(inkOn([48, 90, 255]), "#ffffff");
});

test("normalizing keeps Rekordbox values, repairs loops, and keeps one cue per slot", () => {
  assert.deepEqual(normalizeCue({ time: 1, name: 9, type: 4, num: 2, end: 0.5, color: [1, 2, 300], extra: 1 }), {
    name: "Cue",
    time: 1,
    type: 0,
    num: 2,
  });
  assert.equal(normalizeCue({ time: 5 }, 5), null);
  assert.equal(normalizeCue({ time: -1 }), null);
  assert.deepEqual(normalizeCue({ time: 1, num: 12, type: 0 }).num, 12);
  const cues = normalizeCues([
    { time: 1, name: "A", type: 0, num: 0 },
    { time: 2, name: "Also A", type: 0, num: 0 },
    { time: 3, name: "Memory", type: 0, num: -1 },
  ]);
  assert.deepEqual(cues.map((c) => c.num), [0, -1, -1]);
});

test("plain cues take free pads in list order, as on export", () => {
  const cues = assignSlots([
    { name: "Intro", time: 0 },
    { name: "Taken", time: 1, type: 0, num: 0 },
    { name: "Build", time: 2 },
    { name: "Load", time: 3, type: 3 },
  ]);
  assert.deepEqual(cues.map((c) => [c.name, c.num]), [["Intro", 1], ["Taken", 0], ["Build", 2], ["Load", -1]]);
  const many = assignSlots(Array.from({ length: 10 }, (_, i) => ({ name: "C" + i, time: i })));
  assert.deepEqual(many.map((c) => c.num), [0, 1, 2, 3, 4, 5, 6, 7, -1, -1]);
});

test("pads, memory lists and the next cue", () => {
  const cues = [
    { time: 30, type: 0, num: 2 },
    { time: 10, type: 0, num: -1 },
    { time: 20, type: 0, num: 0 },
    { time: 5, type: 1, num: -1 },
  ];
  assert.deepEqual(sortCues(cues).map((c) => c.time), [20, 30, 5, 10]);
  assert.deepEqual(memoryCues(cues).map((c) => c.time), [5, 10]);
  assert.equal(hotCueAt(cues, 2).time, 30);
  assert.equal(nextFreeSlot(cues), 1);
  assert.equal(nextCue(cues, 10).time, 20);
  assert.equal(nextCue(cues, 0).time, 10, "fades are not countdown targets");
  assert.equal(nextCue(cues, 30), null);
});

test("a Load cue at the start takes priority over a later memory cue", () => {
  const memory = { time: 10, type: 0, num: -1 };
  assert.equal(cueStart([memory]), 10);
  assert.equal(cueStart([{ time: 0, type: 3, num: -1 }, memory]), 0);
});

test("XML seconds use a dot and keep sub-millisecond positions", () => {
  assert.equal(formatSeconds(2), "2.000");
  assert.equal(formatSeconds(46.2001), "46.2001");
  assert.equal(formatSeconds(99.00027), "99.00027");
  assert.equal(formatSeconds(1e-7), "0.0000001");
});
