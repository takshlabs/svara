// Which tracks are copies of one song. A library often holds the same song several
// times: another download, a file named "Artist - Title (1)", a cut-off name. Names
// catch some of these; sound vectors catch the rest.

// Parts of a title that don't make it a different recording: featuring credits,
// "(Original Mix)" and friends, and bracketed release tags. A credit in the middle of
// "Artist feat. Guest - Title" stays, and so does a bracket naming a version, such as
// "[Someone Remix]".
const feat =
  /[([]\s*(feat\.?|featuring|ft\.?|with)\s[^)\]]*[)\]]|\s(feat\.?|featuring|ft\.?)\s(?!.*\s-\s).*$/g;
const tags =
  /\[(?![^\]]*\b(re-?mix|mix|edit|bootleg|flip|rework|vip|dub|instrumental|version|live)\b)[^\]]*\]|[([](original|extended|radio|clean|dirty|explicit)( mix| edit| version)?[)\]]|original mix/g;
// Letters and digits only. Two numbers stay apart: "Part 1 (2)" is not "Part 12".
const strip = (s) =>
  s.replace(/[^a-z0-9]+/g, " ").replace(/(?<!\d) | (?!\d)/g, "");

// The title without "Artist - " in front, when that is the track's own artist (or the
// artist is unknown): { artist, title }.
function splitArtist(artist, title) {
  let t = String(title ?? "").toLowerCase();
  let a = String(artist ?? "").toLowerCase();
  if (a === "unknown artist") a = "";
  const dash = t.indexOf(" - ");
  if (dash > 0 && (!a || strip(t.slice(0, dash)) === strip(a))) {
    a ||= t.slice(0, dash);
    t = t.slice(dash + 3);
  }
  return { artist: a, title: t };
}

export function songKey(artist, title) {
  const own = splitArtist(artist, title);
  const t = strip(own.title.replace(feat, "").replace(tags, ""));
  return t ? strip(own.artist.replace(feat, "")) + "|" + t : null;
}

// A looser title, for tracks of the same length: also without a track number in
// front ("06 "), a site after a bar, a master number, or a copy number at the end
// ("(1)", "-1").
function looseTitle(artist, title) {
  const own = splitArtist(artist, title);
  const t = own.title
    .replace(/^(0\d\s|\d{1,2}\.\s)/, "")
    .replace(/\s\|\s.*$/, "")
    .replace(/\s*\(master( \d+)?\)/, "")
    .replace(/(\s*\(\d{1,2}\)|-\d{1,2})+$/, "")
    .replace(feat, "")
    .replace(tags, "");
  return { title: strip(t), names: words(own.artist) };
}
const words = (s) =>
  new Set(
    s
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w && !["and", "x", "vs", "feat", "ft", "the"].includes(w)),
  );

// A different version is a different choice, however alike it sounds.
const versions =
  /\b(instrumental|acapella|a cappella|vip|dub|remix|edit|bootleg|flip|rework|live|clean|radio)\b/g;
const version = (title) =>
  [
    ...new Set(
      String(title ?? "")
        .toLowerCase()
        .match(versions),
    ),
  ]
    .sort()
    .join();

const closeInLength = 2; // seconds
const shortest = 30; // samples and tools can sound alike without being copies
const soundsAlike = 0.985;
const soundsSame = 0.9995; // the same audio, whatever the names say

// Track pairs whose sound vectors are close enough to be copies: [idA, idB, similarity].
// This is the slow part and depends only on vectors and durations, so callers can keep it
// across title edits. items: [{ id, duration, vector }].
export function alikeCandidates(items) {
  const list = items
    .filter((t) => t.vector && t.duration >= shortest)
    .sort((a, b) => a.duration - b.duration);
  const found = [];
  for (let i = 0; i < list.length; i++) {
    const v = list[i].vector;
    for (
      let j = i + 1;
      j < list.length && list[j].duration - list[i].duration <= closeInLength;
      j++
    ) {
      const u = list[j].vector;
      let s = 0;
      for (let k = 0; k < v.length; k++) s += v[k] * u[k];
      if (s >= soundsAlike) found.push([list[i].id, list[j].id, s]);
    }
  }
  return found;
}
// Identical audio is a copy whatever the names say. Close audio is a copy only when the
// titles name the same version (both remixes, both radio edits, or neither).
export function pairsFrom(candidates, titleOf) {
  return candidates
    .filter(([a, b, s]) => s >= soundsSame || version(titleOf(a)) === version(titleOf(b)))
    .map(([a, b]) => [a, b]);
}
// Pairs of tracks that are the same recording by ear: near-identical sound vectors
// and the same length. items: [{ id, title, duration, vector }].
export function alikePairs(items) {
  const titles = new Map(items.map((t) => [t.id, t.title]));
  return pairsFrom(alikeCandidates(items), (id) => titles.get(id));
}

// A song number for every track: { group, groups }. Links form chains: A has B's
// title and B sounds like C, so A, B and C are one song.
export function songGroups(tracks, alike = []) {
  const parent = Int32Array.from(tracks, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const join = (a, b) => (parent[find(a)] = find(b));
  const seen = new Map();
  const loose = new Map();
  tracks.forEach((t, i) => {
    const key = songKey(t.artist, t.title);
    for (const k of [t.fingerprint && "f:" + t.fingerprint, key && "t:" + key])
      if (k) seen.has(k) ? join(i, seen.get(k)) : seen.set(k, i);
    if (!(t.duration > 0)) return;
    const { title, names } = looseTitle(t.artist, t.title);
    if (title.length < 3) return;
    const kin = loose.get(title) ?? [];
    for (const other of kin)
      if (
        Math.abs(tracks[other.i].duration - t.duration) <= closeInLength &&
        (!names.size ||
          !other.names.size ||
          [...names].some((n) => other.names.has(n)))
      )
        join(i, other.i);
    kin.push({ i, names });
    loose.set(title, kin);
  });
  const index = new Map(tracks.map((t, i) => [t.id, i]));
  for (const [a, b] of alike)
    if (index.has(a) && index.has(b)) join(index.get(a), index.get(b));
  const numbers = new Map();
  const group = Int32Array.from(tracks, (_, i) => {
    const root = find(i);
    if (!numbers.has(root)) numbers.set(root, numbers.size);
    return numbers.get(root);
  });
  return { group, groups: numbers.size };
}

// Keep the first of each song in a ranked list, and none of the songs in `skip`
// (track ids). songOf maps a track id to its song number.
export function onePerSong(list, songOf, skip = [], idOf = (t) => t.id) {
  const seen = new Set(skip.map((id) => songOf.get(id) ?? id));
  return list.filter((item) => {
    const id = idOf(item);
    const song = songOf.get(id) ?? id;
    return !seen.has(song) && seen.add(song);
  });
}
