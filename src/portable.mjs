import { songKey } from "./copies.mjs";

export const TRACK_FIELDS = [
  "title",
  "artist",
  "album",
  "genre",
  "year",
  "duration",
  "bpm",
  "bpmSource",
  "key",
  "keySource",
  "energy",
  "energySource",
  "dance",
  "mood",
  "rating",
  "fav",
  "tags",
  "notes",
  "cues",
  "chosic",
  "edits",
  "beatGrid",
];
export const PREF_KEYS = ["matchFork", "basket", "learnedRules", "learnSkip"];
const pick = (object, keys) =>
  Object.fromEntries(
    keys.filter((k) => object[k] !== undefined).map((k) => [k, object[k]]),
  );

export const fileName = (path) =>
  path?.split(/[\\/]/).at(-1)?.toLowerCase().normalize("NFC") || null;
export function fileSize(track) {
  const size =
    track.stamp?.size ??
    track.sidSize ??
    Number(track.rekordbox?.attributes?.Size);
  return Number.isFinite(size) ? size : null;
}
export function trackRecord(track) {
  return {
    ...pick(track, TRACK_FIELDS),
    hints: {
      name: fileName(track.path) ?? track.hints?.name ?? null,
      size: fileSize(track) ?? track.hints?.size ?? null,
      song: songKey(track.artist, track.title),
    },
  };
}

const convert = (id, lookup) => lookup(id) ?? "?" + id;
export function listRecord(list, sidOf) {
  if (
    (list.demo && !Array.isArray(list.folders)) ||
    (list.origin === "rekordbox" && !list.localEdits)
  )
    return null;
  const result = pick(list, ["name", "kind", "folders", "canvas"]);
  result.chapters = list.chapters.map((ch) => ({
    ...pick(ch, ["name", "target", "slots"]),
    ids: ch.ids.map((id) => convert(id, sidOf)),
  }));
  if (list.flow)
    result.flow = {
      nodes: list.flow.nodes.map((n) => ({
        ...pick(n, ["key", "x", "y"]),
        id: convert(n.id, sidOf),
      })),
      links: list.flow.links,
    };
  return result;
}

export function mixRecords(mixes, sidOf) {
  return Object.entries(mixes).map(([key, data]) => ({
    id: JSON.parse(key)
      .map((id) => convert(id, sidOf))
      .join("|"),
    data,
  }));
}
export function prefRecords(settings, sidOf) {
  return PREF_KEYS.filter((id) => settings[id] != null).map((id) => ({
    id,
    data: {
      value:
        id === "basket"
          ? settings[id].map((x) => convert(x, sidOf))
          : settings[id],
    },
  }));
}

export function stable(value) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? pick(v, Object.keys(v).sort())
      : v,
  );
}

export const isEmpty = (key, value) =>
  value == null ||
  value === "" ||
  (Array.isArray(value) && !value.length) ||
  (key === "rating" && value === 0) ||
  (key === "fav" && value === false);

function firstValue(key, local, remote) {
  if (key === "tags" && Array.isArray(local) && Array.isArray(remote))
    return [...new Set([...local, ...remote])];
  if (key === "cues" && Array.isArray(local) && Array.isArray(remote)) {
    const combined = [...local];
    for (const cue of remote)
      if (
        !combined.some(
          (c) =>
            Math.abs(c.time - cue.time) <= 0.05 ||
            (cue.num >= 0 && cue.num != null && cue.num === c.num),
        )
      )
        combined.push(cue);
    return combined.sort((a, b) => a.time - b.time);
  }
  return isEmpty(key, local) && remote !== undefined ? remote : local;
}

export function merge3(kind, base, local, remote) {
  if (!local) return { data: remote, conflict: false };
  const entries = [];
  let localStructure = false,
    remoteStructure = false,
    different = false;
  for (const key of new Set([
    ...Object.keys(base ?? {}),
    ...Object.keys(local),
    ...Object.keys(remote),
  ])) {
    const a = local[key],
      b = remote[key];
    let value;
    if (!base) value = firstValue(key, a, b);
    else {
      const previous = stable(base[key]),
        here = stable(a),
        there = stable(b);
      if (kind === "list" && (key === "chapters" || key === "flow")) {
        localStructure ||= here !== previous;
        remoteStructure ||= there !== previous;
        different ||= here !== there;
      }
      value = there === previous ? a : b;
    }
    if (value !== undefined) entries.push([key, value]);
  }
  const conflict = localStructure && remoteStructure && different;
  return { data: conflict ? remote : Object.fromEntries(entries), conflict };
}
