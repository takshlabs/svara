import { DOMParser } from "@xmldom/xmldom";
import { createHash } from "node:crypto";
import {
  resolve,
  dirname,
  basename,
  extname,
  parse,
  relative,
  win32,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { camelot, note } from "../src/music.mjs";
import { CUE_TYPE, MEMORY, assignSlots, formatSeconds } from "../src/cue-standards.mjs";
import { normalizeGrid } from "../src/beatgrid.mjs";
export const audioFile =
  /\.(mp[23]|m4a|aac|flac|wav|wave|ogg|opus|aif[f]?|alac|wma|caf|ape|wv)$/i;
export const manifest = /\.(xml|nml|m3u8?|crate)$/i;
function escapeFileUrl(raw) {
  // Preserve filename characters that some exports leave unescaped.
  return raw.replace(/%(?![\da-f]{2})/gi, "%25")
    .replaceAll("#", "%23")
    .replaceAll("?", "%3F");
}
function location(raw, base) {
  if (!raw) return "";
  try {
    if (/^file:/i.test(raw)) return fileURLToPath(escapeFileUrl(raw));
    if (/^\w+:\/\//.test(raw)) return "";
    return resolve(base, raw);
  } catch {
    return "";
  }
}
const windowsDrive = /^[a-z]:[\\/]/i;
const uncPath = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/;
const windowsAbsolute = (path) => windowsDrive.test(path) || uncPath.test(path);
// A library path this system can open directly. On Windows, a Mac path such as /Users/me/x.mp3
// counts as absolute but resolves against the current drive, so it must go through relinking.
export const nativePath = (path, platform = process.platform) =>
  typeof path === "string" &&
  (platform === "win32" ? windowsAbsolute(path) : path.startsWith("/") && !windowsAbsolute(path));
export function trackPathKey(path) {
  return (windowsAbsolute(path) ? win32.normalize(path).toLowerCase() : path)
    .normalize("NFC");
}
// Key prefix for paths inside root. A drive root such as E:\ already ends with a separator.
export function rootKeyPrefix(root) {
  const key = trackPathKey(root);
  return /[\\/]$/.test(key) ? key : key + (windowsAbsolute(root) ? "\\" : "/");
}
function rekordboxLocation(raw, base) {
  if (windowsAbsolute(raw)) return win32.normalize(raw);
  if (!/^file:/i.test(raw)) return location(raw, base);
  try {
    const url = new URL(escapeFileUrl(raw));
    // Older exports can encode the drive colon. A host name denotes a UNC share.
    url.pathname = url.pathname.replace(/^\/([a-z])%3a\//i, "/$1:/");
    const windows = !!url.hostname || /^\/[a-z]:\//i.test(url.pathname);
    const path = fileURLToPath(url, { windows });
    return windowsAbsolute(path) ? win32.normalize(path) : path;
  } catch {
    return "";
  }
}
const all = (e, tag) => Array.from(e?.getElementsByTagName(tag) || []);
const attr = (e, k) => e?.getAttribute(k) || "";
const children = (e, tag) =>
  Array.from(e?.childNodes || []).filter((n) => n.nodeName === tag);

// See https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf
// Only known attributes may become XML names on export. Values are escaped separately.
const trackFields = [
  "TrackID",
  "Name",
  "Artist",
  "Composer",
  "Album",
  "Grouping",
  "Genre",
  "Kind",
  "Size",
  "TotalTime",
  "DiscNumber",
  "TrackNumber",
  "Year",
  "AverageBpm",
  "DateModified",
  "DateAdded",
  "BitRate",
  "SampleRate",
  "Comments",
  "PlayCount",
  "LastPlayed",
  "Rating",
  "Remixer",
  "Tonality",
  "Label",
  "Mix",
  "Colour",
];
function numeric(raw) {
  if (raw == null || String(raw).trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}
function validColor(rgb) {
  return (
    Array.isArray(rgb) &&
    rgb.length === 3 &&
    rgb.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
  );
}
function validMark({ time, type, num, end }) {
  return (
    Number.isFinite(time) &&
    time >= 0 &&
    Number.isInteger(type) &&
    type >= 0 &&
    type <= 4 &&
    Number.isInteger(num) &&
    num >= -1 &&
    num <= 2147483647 &&
    (type !== 4 || (Number.isFinite(end) && end > time))
  );
}
function readMark(node) {
  const mark = {
    name: attr(node, "Name"),
    time: numeric(attr(node, "Start")),
    type: numeric(attr(node, "Type") || 0),
    num: numeric(attr(node, "Num") || -1),
  };
  const end = numeric(attr(node, "End"));
  if (end !== undefined) mark.end = end;
  const rgb = ["Red", "Green", "Blue"].map((k) => numeric(attr(node, k)));
  if (validColor(rgb)) mark.color = rgb;
  // A loop needs an End after its Start. Keep the position as a cue rather than lose it.
  if (mark.type === CUE_TYPE.LOOP && !(Number.isFinite(mark.end) && mark.end > mark.time)) {
    mark.type = CUE_TYPE.CUE;
    delete mark.end;
    mark.repaired = true;
  }
  return mark;
}
function validTempo({ time, bpm, meter, beat }) {
  return (
    Number.isFinite(time) &&
    Number.isFinite(bpm) &&
    bpm > 0 &&
    /^[1-9]\d*\/[1-9]\d*$/.test(meter) &&
    Number.isInteger(beat) &&
    beat >= 1 &&
    beat <= parseInt(meter, 10)
  );
}
function readTempo(node) {
  return {
    time: numeric(attr(node, "Inizio")),
    bpm: numeric(attr(node, "Bpm")),
    meter: attr(node, "Metro") || "4/4",
    beat: numeric(attr(node, "Battito") || 1),
  };
}
function xmlTrack(node, warnings) {
  const attributes = Object.fromEntries(
    trackFields
      .filter((k) => node.hasAttribute(k))
      .map((k) => [k, attr(node, k)]),
  );
  const tempos = children(node, "TEMPO").map(readTempo);
  const marks = children(node, "POSITION_MARK").map(readMark);
  const rekordbox = {
    attributes,
    tempos: tempos.filter(validTempo),
    marks: marks.filter(validMark),
  };
  if (
    rekordbox.tempos.length !== tempos.length ||
    rekordbox.marks.length !== marks.length
  )
    warnings.push(
      "Invalid grid or cue skipped on track " +
        (attributes.Name || attributes.TrackID),
    );
  if (rekordbox.marks.some((m) => m.repaired))
    warnings.push(
      "Loop without an end kept as a cue on track " +
        (attributes.Name || attributes.TrackID),
    );
  for (const mark of rekordbox.marks) delete mark.repaired;
  const rating = numeric(attributes.Rating);
  return {
    title: attributes.Name,
    artist: attributes.Artist,
    album: attributes.Album,
    genre: attributes.Genre,
    key: attributes.Tonality,
    bpm: numeric(attributes.AverageBpm) || rekordbox.tempos[0]?.bpm,
    rating:
      rating === undefined
        ? undefined
        : Math.max(0, Math.min(5, Math.round(rating / 51))),
    year: attributes.Year,
    duration: numeric(attributes.TotalTime),
    notes: attributes.Comments,
    // Keep the original simple cue API. Native importers should prefer the full mark list.
    cues: rekordbox.marks.map(({ name, time }) => ({ name, time })),
    rekordbox,
  };
}

function parseRekordbox(root, base) {
  const tracks = new Map(),
    locations = new Map(),
    ids = new Map(),
    lists = [],
    warnings = [];
  const collection = children(root, "COLLECTION")[0];
  if (!collection) throw Error("Rekordbox XML has no collection");
  for (const node of children(collection, "TRACK")) {
    const id = attr(node, "TrackID");
    const path = rekordboxLocation(attr(node, "Location"), base);
    if (!path || !audioFile.test(path)) {
      warnings.push(
        "Unsupported or missing local location for track " +
          (attr(node, "Name") || id),
      );
      continue;
    }
    const key = trackPathKey(path);
    const previous = locations.get(key);
    if (id && ids.has(id) && ids.get(id) !== (previous || path))
      throw Error("Ambiguous Rekordbox track ID " + id);
    if (id) ids.set(id, previous || path);
    if (!previous) {
      locations.set(key, path);
      tracks.set(path, xmlTrack(node, warnings));
    }
    else warnings.push("Duplicate collection entry for " + basename(path));
  }
  function readFolder(parent, folders) {
    if (folders.length > 64) throw Error("Too many nested Rekordbox folders");
    for (const node of children(parent, "NODE")) {
      const name = attr(node, "Name");
      if (attr(node, "Type") === "0") {
        const rootFolder = parent.nodeName === "PLAYLISTS" && name === "ROOT";
        readFolder(node, rootFolder ? folders : [...folders, name]);
        continue;
      }
      if (attr(node, "Type") !== "1") continue;
      const byPath = attr(node, "KeyType") === "1";
      const paths = [];
      let missing = 0;
      for (const entry of children(node, "TRACK")) {
        const key = attr(entry, "Key");
        const path = byPath
          ? locations.get(trackPathKey(rekordboxLocation(key, base)))
          : ids.get(key);
        if (tracks.has(path)) paths.push(path);
        else missing++;
      }
      if (missing)
        warnings.push(
          name + " has " + missing + " unresolved playlist references",
        );
      lists.push({ name, folders, paths });
    }
  }
  readFolder(children(root, "PLAYLISTS")[0], []);
  return { tracks, lists, warnings, format: "rekordbox" };
}
function plist(el) {
  const children = Array.from(el?.childNodes || []).filter(
    (n) => n.nodeType === 1,
  );
  if (el.nodeName === "dict") {
    const obj = Object.create(null);
    for (let i = 0; i < children.length - 1; i += 2)
      obj[children[i].textContent] = plist(children[i + 1]);
    return obj;
  }
  if (el.nodeName === "array") return children.map(plist);
  return el.textContent;
}
function drive(path) {
  const volume = path.match(/^\/Volumes\/[^/]+\//);
  return volume ? volume[0] : parse(path).root;
}
function cratePaths(buffer, file) {
  const result = [];
  function read(bytes, depth) {
    for (let i = 0; i + 8 <= bytes.length;) {
      const name = bytes.toString("ascii", i, i + 4),
        size = bytes.readUInt32BE(i + 4);
      const data = bytes.subarray(i + 8, i + 8 + size);
      if (name === "otrk" && depth === 0) read(data, 1);
      if (name === "ptrk" && size % 2 === 0 && size === data.length) {
        const raw = Buffer.from(data).swap16().toString("utf16le");
        result.push(resolve(drive(resolve(file)), raw.replace(/^\//, "")));
      }
      i += size + 8;
    }
  }
  read(buffer, 0);
  return result;
}
export function parseLibrary(file, buffer) {
  const base = dirname(file),
    ext = extname(file).toLowerCase(),
    name = basename(file, ext);
  const tracks = new Map(),
    ids = new Map(),
    lists = [];
  function add(raw, id, meta = {}) {
    const path = location(raw, base);
    if (!path || !audioFile.test(path)) return;
    tracks.set(path, meta);
    ids.set(String(id), path);
  }
  function list(name, paths) {
    paths = paths.filter(Boolean);
    if (paths.length) lists.push({ name, paths });
  }
  if (ext === ".crate" || ext.startsWith(".m3u")) {
    const paths =
      ext === ".crate"
        ? cratePaths(buffer, file)
        : buffer
            .toString()
            .replace(/^\uFEFF/, "")
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l && !l.startsWith("#"));
    paths.forEach((p, i) => add(p, i));
    list(name, Array.from(ids.values()));
  } else {
    const xml =
      typeof buffer === "string"
        ? buffer
        : new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    if (/<!ENTITY/i.test(xml)) throw Error("XML entities are not supported");
    const root = new DOMParser({
      onError(level, message) {
        if (level !== "warning") throw Error("Invalid XML. " + message);
      },
    }).parseFromString(xml, "text/xml").documentElement;
    if (root.nodeName === "DJ_PLAYLISTS") return parseRekordbox(root, base);
    if (root.nodeName === "NML") {
      for (const t of all(all(root, "COLLECTION")[0], "ENTRY")) {
        const l = all(t, "LOCATION")[0],
          volume = attr(l, "VOLUME"),
          dir = attr(l, "DIR"),
          file = attr(l, "FILE");
        const path =
          (process.platform === "win32" ? volume : "") +
          dir.replaceAll("/:", "/") +
          file;
        add(path, volume + dir + file, {
          title: attr(t, "TITLE"),
          artist: attr(t, "ARTIST"),
          bpm: attr(all(t, "TEMPO")[0], "BPM"),
          genre: attr(all(t, "INFO")[0], "GENRE"),
          cues: all(t, "CUE_V2").map((c) => ({
            name: attr(c, "NAME") || "Cue",
            time: +attr(c, "START") / 1000,
          })),
        });
      }
      for (const n of all(root, "NODE").filter(
        (n) => attr(n, "TYPE") === "PLAYLIST",
      ))
        list(
          attr(n, "NAME"),
          all(n, "PRIMARYKEY").map((t) => ids.get(attr(t, "KEY"))),
        );
    } else if (root.nodeName === "plist") {
      const lib = plist(all(root, "dict")[0]);
      for (const [id, t] of Object.entries(lib.Tracks || {}))
        add(t.Location, id, {
          artist: t.Artist,
          title: t.Name,
          bpm: t.BPM,
          genre: t.Genre,
        });
      for (const p of lib.Playlists || [])
        list(
          p.Name,
          (p["Playlist Items"] || []).map((t) => ids.get(t["Track ID"])),
        );
    } else if (root.nodeName === "VirtualDJ_Database") {
      for (const s of all(root, "Song")) {
        const t = all(s, "Tags")[0];
        add(attr(s, "FilePath"), tracks.size, {
          title: attr(t, "Title"),
          artist: attr(t, "Author"),
          genre: attr(t, "Genre"),
          cues: all(s, "Poi")
            .filter((c) => attr(c, "Type") === "cue")
            .map((c) => ({
              name: attr(c, "Name") || "Cue",
              time: +attr(c, "Pos"),
            })),
        });
      }
    } else throw Error("Unknown XML library");
  }
  return { tracks, lists };
}
// Preserve XML attribute whitespace without letting invalid characters corrupt the document.
const esc = (s) =>
  String(s ?? "")
    .toWellFormed()
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, " ")
    .replace(
      /[&<>"'\t\r\n]/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;",
          "\t": "&#9;",
          "\n": "&#10;",
          "\r": "&#13;",
        })[c],
    );
function attributes(fields) {
  return Object.entries(fields)
    .filter(([, v]) => v != null)
    .map(([k, v]) => " " + k + '="' + esc(v) + '"')
    .join("");
}
// Keep sub-millisecond positions when present. Limit floating point noise. Never locale formatted.
const seconds = formatSeconds;
function xmlMarkers(t) {
  const originals = t.rekordbox?.marks || [];
  // The generic read API exposes plain cues as well as rich marks. Pair the two
  // one-to-one so a memory cue and a hot loop at one beat remain distinct.
  const available = new Set(originals);
  const marks = (t.cues ?? originals).map((c) => {
    const source = originals.find(
      (m) =>
        available.has(m) &&
        m.time === c.time &&
        (c.type == null || m.type === c.type) &&
        (c.num == null || m.num === c.num) &&
        m.name === c.name,
    );
    if (source) available.delete(source);
    return { ...source, ...c };
  });
  // Plain cues from other apps take the free pads A–H, as the player shows them.
  return assignSlots(marks).map((c) => {
    const type = c.type ?? CUE_TYPE.CUE;
    const num = c.num ?? MEMORY;
    if (!validMark({ ...c, type, num }))
      throw Error("Check the cue or loop on " + t.title);
    const [Red, Green, Blue] = validColor(c.color) ? c.color : [];
    const row = {
      Name: c.name ?? "",
      Type: type,
      Start: seconds(c.time),
      End: Number.isFinite(c.end) ? seconds(c.end) : undefined,
      Num: num,
      Red,
      Green,
      Blue,
    };
    return "      <POSITION_MARK" + attributes(row) + "/>";
  });
}
function xmlTempos(t) {
  const tempos = normalizeGrid(t.beatGrid) ?? t.rekordbox?.tempos ?? [];
  return tempos.map((segment) => {
    if (!validTempo(segment)) throw Error("Check the beat grid on " + t.title);
    const row = {
      Inizio: seconds(segment.time),
      Bpm: segment.bpm,
      Metro: segment.meter,
      Battito: segment.beat,
    };
    return "      <TEMPO" + attributes(row) + "/>";
  });
}
function writeTrack(t, id) {
  const source = t.rekordbox?.attributes || {};
  const row = Object.fromEntries(
    trackFields.filter((k) => source[k] != null).map((k) => [k, source[k]]),
  );
  const key = camelot(t.key);
  const keyName = key
    ? camelot(source.Tonality) === key
      ? source.Tonality
      : note(key)
    : t.key;
  const duration = numeric(t.duration) ?? numeric(row.TotalTime);
  const rating = numeric(t.rating);
  Object.assign(row, {
    TrackID: id,
    Name: t.title ?? row.Name,
    Artist: t.artist ?? row.Artist,
    Album: t.album ?? row.Album,
    Genre: t.genre ?? row.Genre,
    TotalTime: duration == null ? undefined : Math.round(duration),
    Year: numeric(t.year) ?? row.Year,
    AverageBpm:
      (numeric(t.bpm) ?? numeric(row.AverageBpm)) === numeric(row.AverageBpm)
        ? row.AverageBpm
        : numeric(t.bpm),
    SampleRate: numeric(t.sampleRate) ?? numeric(row.SampleRate),
    Comments: t.notes ?? row.Comments,
    Rating:
      rating == null
        ? row.Rating
        : 51 * Math.round(Math.max(0, Math.min(5, rating))),
    Tonality: keyName ?? row.Tonality,
    // Encode by the path's own style so the URL round-trips through rekordboxLocation on any host.
    Location: pathToFileURL(t.path, {
      windows: windowsAbsolute(t.path),
    }).href.replace(
      "file:///",
      "file://localhost/",
    ),
  });
  const content = [...xmlTempos(t), ...xmlMarkers(t)];
  return [
    "    <TRACK" + attributes(row) + ">",
    ...content,
    "    </TRACK>",
  ].join("\n");
}

// IDs in the app are UUIDs, but Rekordbox expects signed 32-bit integers.
// Reserve source IDs first. A path digest makes new IDs independent of set order.
function collectionIds(paths) {
  const byPath = new Map(),
    taken = new Set();
  for (const path of [...paths.keys()].sort()) {
    const id = numeric(paths.get(path).rekordbox?.attributes?.TrackID);
    if (Number.isInteger(id) && id > 0 && id <= 2147483647 && !taken.has(id)) {
      byPath.set(path, id);
      taken.add(id);
    }
  }
  for (const path of [...paths.keys()].sort()) {
    if (byPath.has(path)) continue;
    let id =
      createHash("sha256").update(path).digest().readUInt32BE() & 0x7fffffff;
    while (!id || taken.has(id)) id = id === 2147483647 ? 1 : id + 1;
    byPath.set(path, id);
    taken.add(id);
  }
  return byPath;
}
function writePlaylists(playlists, ids) {
  const folder = (name) => ({ name, subfolders: new Map(), nodes: [] });
  const root = folder("ROOT");
  for (const { name, folders = [], paths } of playlists) {
    if (!Array.isArray(folders) || folders.length > 64)
      throw Error("Invalid Rekordbox folder path");
    let parent = root;
    for (const label of folders) {
      if (!parent.subfolders.has(label)) {
        const node = folder(label);
        parent.subfolders.set(label, node);
        parent.nodes.push(node);
      }
      parent = parent.subfolders.get(label);
    }
    parent.nodes.push({ name, paths });
  }
  function render(node, indent) {
    const { name, nodes, paths } = node;
    const fields = nodes
      ? { Type: 0, Name: name, Count: nodes.length }
      : { Type: 1, Name: name, KeyType: 0, Entries: paths.length };
    const content = nodes
      ? nodes.map((n) => render(n, indent + "  "))
      : paths.map((path) => {
          const id = ids.get(path);
          if (!id) throw Error("Track missing from the collection for " + name);
          return indent + '  <TRACK Key="' + id + '"/>';
        });
    return [
      indent + "<NODE" + attributes(fields) + ">",
      ...content,
      indent + "</NODE>",
    ].join("\n");
  }
  return render(root, "    ");
}
function writeRekordbox(name, tracks, playlists) {
  const collection = new Map(tracks.map((t) => [t.path, t]));
  const ids = collectionIds(collection);
  const lists = playlists ?? [{ name, paths: tracks.map((t) => t.path) }];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<DJ_PLAYLISTS Version="1.0.0">',
    '  <PRODUCT Name="Svara" Version="0.5" Company="TakshLabs"/>',
    '  <COLLECTION Entries="' + collection.size + '">',
    ...Array.from(collection, ([path, t]) => writeTrack(t, ids.get(path))),
    "  </COLLECTION>",
    "  <PLAYLISTS>",
    writePlaylists(lists, ids),
    "  </PLAYLISTS>",
    "</DJ_PLAYLISTS>",
    "",
  ].join("\n");
}
export function serialize(name, tracks, type, playlists) {
  if (type === "crate") {
    const roots = new Set(tracks.map((t) => drive(t.path)));
    if (roots.size !== 1)
      throw Error("Use tracks from one drive per Serato crate.");
    function record(tag, data) {
      const header = Buffer.alloc(8);
      header.write(tag);
      header.writeUInt32BE(data.length, 4);
      return Buffer.concat([header, data]);
    }
    const utf = (s) => Buffer.from(s, "utf16le").swap16();
    return Buffer.concat([
      record("vrsn", utf("1.0/Serato ScratchLive Crate")),
      ...tracks.map((t) =>
        record(
          "otrk",
          record(
            "ptrk",
            utf(relative(drive(t.path), t.path).replaceAll("\\", "/")),
          ),
        ),
      ),
    ]);
  }
  if (type === "csv") {
    const row = (xs) =>
      xs
        .map(
          (v) =>
            '"' +
            String(v ?? "")
              .replace(/^[=+@-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(",");
    return [
      row([
        "Title",
        "Artist",
        "BPM",
        "Key",
        "Energy",
        "Dance",
        "Mood",
        "Genre",
        "Duration (s)",
        "Tags",
        "Rating",
        "Notes",
        "Cues",
        "Path",
      ]),
      ...tracks.map((t) =>
        row([
          t.title,
          t.artist,
          t.bpm,
          t.key,
          t.energy,
          t.dance,
          t.mood,
          t.genre,
          t.duration,
          t.tags.join(", "),
          t.rating,
          t.notes,
          JSON.stringify(t.cues),
          t.path,
        ]),
      ),
    ].join("\r\n");
  }
  if (type === "xml") return writeRekordbox(name, tracks, playlists);
  const line = (s) => s.replace(/[\r\n]/g, " ");
  return (
    "#EXTM3U\n" +
    tracks
      .map(
        (t) =>
          "#EXTINF:" +
          Math.round(t.duration) +
          "," +
          line(t.artist + " - " + t.title) +
          "\n" +
          line(t.path),
      )
      .join("\n") +
    "\n"
  );
}
