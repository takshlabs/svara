// The one cue standard for Srāva. Every surface (player lanes, inspector, Cues tab, track table, graph, previews,
// Rekordbox XML import and export) takes cue kinds, slots, colors and labels from this module.
//
// Rekordbox XML <POSITION_MARK>:
//   Type   0 cue, 1 fade-in, 2 fade-out, 3 load, 4 loop (a loop has End).
//   Num    0..7 hot cues A–H (CDJ-3000 pads), 8..15 hot cues I–P (Performance mode), -1 memory cue.
//   Start  seconds, End seconds (loops), Name, Red/Green/Blue 0..255.

export const CUE_TYPE = Object.freeze({ CUE: 0, FADE_IN: 1, FADE_OUT: 2, LOAD: 3, LOOP: 4 });
export const MEMORY = -1;
export const PAD_SLOTS = 8;
export const HOT_SLOTS = 16;

// The 16 hot cue colors that Rekordbox offers, in its own order.
export const REKORDBOX_PALETTE = Object.freeze([
  { name: "Magenta", rgb: [222, 68, 207] },
  { name: "Violet", rgb: [180, 50, 255] },
  { name: "Purple", rgb: [170, 66, 255] },
  { name: "Periwinkle", rgb: [100, 115, 255] },
  { name: "Blue", rgb: [48, 90, 255] },
  { name: "Sky", rgb: [80, 180, 255] },
  { name: "Cyan", rgb: [0, 224, 255] },
  { name: "Teal", rgb: [31, 163, 130] },
  { name: "Emerald", rgb: [16, 177, 118] },
  { name: "Green", rgb: [40, 226, 20] },
  { name: "Lime", rgb: [165, 225, 22] },
  { name: "Olive", rgb: [180, 190, 4] },
  { name: "Mustard", rgb: [195, 175, 4] },
  { name: "Orange", rgb: [224, 100, 27] },
  { name: "Red", rgb: [230, 40, 40] },
  { name: "Pink", rgb: [255, 18, 123] },
]);

// Rekordbox "COLORFUL" defaults for pads A–H, as palette positions.
const COLORFUL_PADS = [15, 5, 10, 2, 8, 13, 4, 12];

// CDJ mode: the hardware look without per-cue colors.
export const CDJ_HOT_CUE = Object.freeze([40, 226, 20]);
export const CDJ_HOT_LOOP = Object.freeze([224, 100, 27]);
export const MEMORY_CUE = Object.freeze([230, 40, 40]);
export const MEMORY_LOOP = Object.freeze([224, 100, 27]);
export const LOAD_CUE = Object.freeze([150, 150, 160]);
export const FADE_CUE = Object.freeze([120, 130, 150]);

export const COLOR_MODES = Object.freeze(["colorful", "cdj"]);

export const isHot = (cue) => Number.isInteger(cue?.num) && cue.num >= 0 && cue.num < HOT_SLOTS;
export const isMemory = (cue) => !!cue && !isHot(cue);
export const isLoop = (cue) => cue?.type === CUE_TYPE.LOOP && Number.isFinite(cue.end) && cue.end > cue.time;

export function slotLetter(num) {
  return Number.isInteger(num) && num >= 0 && num < HOT_SLOTS ? String.fromCharCode(65 + num) : "";
}

export function slotFromLetter(letter) {
  const code = String(letter || "").toUpperCase().charCodeAt(0) - 65;
  return code >= 0 && code < HOT_SLOTS ? code : MEMORY;
}

// "hot" | "hot-loop" | "memory" | "memory-loop" | "load" | "fade-in" | "fade-out"
export function cueKind(cue) {
  if (cue?.type === CUE_TYPE.LOAD) return "load";
  if (cue?.type === CUE_TYPE.FADE_IN) return "fade-in";
  if (cue?.type === CUE_TYPE.FADE_OUT) return "fade-out";
  if (isHot(cue)) return isLoop(cue) ? "hot-loop" : "hot";
  return isLoop(cue) ? "memory-loop" : "memory";
}

export const validRgb = (rgb) =>
  Array.isArray(rgb) && rgb.length === 3 && rgb.every((n) => Number.isInteger(n) && n >= 0 && n <= 255);

export function defaultColor(num) {
  return isHot({ num }) ? [...REKORDBOX_PALETTE[COLORFUL_PADS[num % PAD_SLOTS]].rgb] : [...MEMORY_CUE];
}

// The color to draw. COLORFUL uses each cue's stored color (or the pad default); CDJ uses the hardware colors.
export function cueRgb(cue, mode = "colorful") {
  const kind = cueKind(cue);
  if (kind === "load") return LOAD_CUE;
  if (kind === "fade-in" || kind === "fade-out") return FADE_CUE;
  if (mode === "cdj") {
    if (kind === "hot") return CDJ_HOT_CUE;
    if (kind === "hot-loop") return CDJ_HOT_LOOP;
    return kind === "memory-loop" ? MEMORY_LOOP : MEMORY_CUE;
  }
  if (validRgb(cue.color)) return cue.color;
  if (kind === "hot" || kind === "hot-loop") return defaultColor(cue.num);
  return kind === "memory-loop" ? MEMORY_LOOP : MEMORY_CUE;
}

export function rgbCss(rgb, alpha = 1) {
  const [r, g, b] = validRgb(rgb) ? rgb : MEMORY_CUE;
  return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const cueCss = (cue, mode, alpha) => rgbCss(cueRgb(cue, mode), alpha);

// Black or white text on a cue color.
export function inkOn(rgb) {
  const [r, g, b] = validRgb(rgb) ? rgb : MEMORY_CUE;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.55 ? "#0b0b0f" : "#ffffff";
}

// Short label for a badge: "A".."P"; memory cues have no letter.
export const cueBadge = (cue) => slotLetter(cue?.num);

export function kindName(cue) {
  return {
    hot: "Hot cue " + slotLetter(cue.num),
    "hot-loop": "Hot loop " + slotLetter(cue.num),
    memory: "Memory cue",
    "memory-loop": "Memory loop",
    load: "Load point",
    "fade-in": "Fade-in",
    "fade-out": "Fade-out",
  }[cueKind(cue)];
}

// Accessible title: "Hot cue B · Drop".
export function cueTitle(cue) {
  return cue?.name ? kindName(cue) + " · " + cue.name : kindName(cue);
}

// Short label for menus and lists: "A · Intro", "Memory · Break", "Load point".
export function cueLabel(cue) {
  const kind = cueKind(cue);
  const head = isHot(cue) ? slotLetter(cue.num) : kind === "memory" || kind === "memory-loop" ? "Memory" : kindName(cue);
  return cue?.name ? head + " · " + cue.name : head;
}

// Hot cues by slot, then the rest by time.
export function sortCues(cues) {
  return [...cues].sort((a, b) => {
    const ha = isHot(a),
      hb = isHot(b);
    if (ha !== hb) return ha ? -1 : 1;
    return ha ? a.num - b.num : a.time - b.time;
  });
}

export const hotCues = (cues) => cues.filter(isHot).sort((a, b) => a.num - b.num);
export const memoryCues = (cues) => cues.filter((c) => isMemory(c)).sort((a, b) => a.time - b.time);
export const hotCueAt = (cues, num) => cues.find((c) => c.num === num && isHot(c));

export function nextFreeSlot(cues, limit = PAD_SLOTS) {
  for (let num = 0; num < limit; num++) if (!hotCueAt(cues, num)) return num;
  return MEMORY;
}

// The next cue after `seconds` (memory and hot cues, like the CDJ-3000 beat countdown).
export function nextCue(cues, seconds, epsilon = 0.01) {
  let best = null;
  for (const c of cues)
    if (c.time > seconds + epsilon && c.type !== CUE_TYPE.FADE_IN && c.type !== CUE_TYPE.FADE_OUT && (!best || c.time < best.time))
      best = c;
  return best;
}

// Validate one cue from the page, a sync peer or an import. Unknown Rekordbox values (any Num from -1 up, Type 0..4,
// RGB) are kept as they are so a round trip does not change them. Returns null for an unusable cue.
export function normalizeCue(raw, duration) {
  if (!raw || typeof raw !== "object" || !Number.isFinite(raw.time) || raw.time < 0) return null;
  if (Number.isFinite(duration) && raw.time >= duration) return null;
  const cue = { name: typeof raw.name === "string" ? raw.name.slice(0, 300) : "Cue", time: raw.time };
  if (Number.isInteger(raw.type) && raw.type >= 0 && raw.type <= 4) cue.type = raw.type;
  if (Number.isInteger(raw.num) && raw.num >= MEMORY && raw.num <= 2147483647) cue.num = raw.num;
  if (Number.isFinite(raw.end) && raw.end > raw.time) cue.end = raw.end;
  // A loop needs an end. Keep the position as a plain cue otherwise.
  else if (cue.type === CUE_TYPE.LOOP) cue.type = CUE_TYPE.CUE;
  if (validRgb(raw.color)) cue.color = [...raw.color];
  return cue;
}

// One cue per hot cue slot. A later cue on a taken slot becomes a memory cue, so nothing is lost.
export function normalizeCues(list, duration) {
  const taken = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const cue = normalizeCue(raw, duration);
    if (!cue) continue;
    if (Number.isInteger(cue.num) && cue.num >= 0) {
      if (taken.has(cue.num)) cue.num = MEMORY;
      else taken.add(cue.num);
    }
    out.push(cue);
  }
  return out;
}

// Cues from older imports (Traktor, VirtualDJ, tags) have no slot. Rekordbox export gives plain cues and loops the
// free pads A–H in list order, then memory; other types are memory. The player and the Cues tab show the same.
export function assignSlots(cues) {
  const taken = new Set(cues.map((c) => c.num).filter((n) => Number.isInteger(n) && n >= 0));
  const free = Array.from({ length: PAD_SLOTS }, (_, i) => i).filter((i) => !taken.has(i));
  return cues.map((c) => {
    const type = c.type ?? CUE_TYPE.CUE;
    if (Number.isInteger(c.num) && c.type != null) return c;
    const num = Number.isInteger(c.num)
      ? c.num
      : type === CUE_TYPE.CUE || type === CUE_TYPE.LOOP
        ? (free.shift() ?? MEMORY)
        : MEMORY;
    return { ...c, type, num };
  });
}

// Edits on a cue list. Each returns a new list for `edit({cues})`. Indexes refer to `assignSlots(cues)`, which
// keeps the stored order. Times are used as given; quantizing is the caller's choice.
const byTime = (a, b) => a.time - b.time;

export function withHotCue(cues, num, time, fields = {}) {
  const list = assignSlots(cues).filter((c) => !(isHot(c) && c.num === num));
  return [...list, { name: "", time, type: CUE_TYPE.CUE, num, color: defaultColor(num), ...fields }].sort(byTime);
}

export function withMemoryCue(cues, time, fields = {}) {
  return [...assignSlots(cues), { name: "", time, type: CUE_TYPE.CUE, num: MEMORY, ...fields }].sort(byTime);
}

export function withoutCue(cues, index) {
  return assignSlots(cues).filter((_, i) => i !== index);
}

export function withCue(cues, index, patch) {
  return assignSlots(cues)
    .map((c, i) => (i === index ? { ...c, ...patch } : c))
    .sort(byTime);
}

// Move a cue; a loop keeps its length.
export function movedCue(cues, index, time) {
  const cue = assignSlots(cues)[index];
  if (!cue) return assignSlots(cues);
  const patch = { time };
  if (isLoop(cue)) patch.end = time + (cue.end - cue.time);
  return withCue(cues, index, patch);
}

// The position a track starts at when it loads: its Rekordbox Load mark, else 0.
export function loadPoint(cues = [], fallback = 0) {
  const load = cues.find((c) => c.type === CUE_TYPE.LOAD && Number.isFinite(c.time));
  return load ? load.time : fallback;
}

// Where a track dropped on the player waits: its Load mark, else its first memory cue (CDJ auto cue), else 0.
export function cueStart(cues = []) {
  const load = loadPoint(cues, null);
  if (load !== null) return load;
  const first = memoryCues(assignSlots(cues)).find((c) => c.type === CUE_TYPE.CUE || c.type === CUE_TYPE.LOOP);
  return first ? first.time : 0;
}

// Seconds for XML: a dot whatever the locale, no exponent, at least the three decimals that Rekordbox writes, and
// sub-millisecond positions kept to the nanosecond.
export function formatSeconds(value) {
  return Number(value).toFixed(9).replace(/(\.\d{3}\d*?)0+$/, "$1");
}
