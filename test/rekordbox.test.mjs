import test from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "@xmldom/xmldom";
import {
  parseLibrary,
  rootKeyPrefix,
  serialize,
  trackPathKey,
} from "../server/formats.mjs";

const pathA = "/tmp/Björk #1 & 50%.flac";
const pathB = "/tmp/धुन ✨.aiff";
const fixture =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<DJ_PLAYLISTS Version="1.0.0"><PRODUCT Name="rekordbox" Version="7" Company="AlphaTheta"/>' +
  '<COLLECTION Entries="2">' +
  '<TRACK TrackID="824" Name="Signal &#38; Echo" Artist="Duo" Album="Live" Year="2026" AverageBpm="172.98" ' +
  'Tonality="G#m" Label="Label" Colour="0xFF007F" Composer="Piano" Genre="DnB" Rating="204" Comments="Line 1&#10;Line 2" ' +
  'Size="12556478" Remixer="R" Mix="Instrumental" Kind="FLAC File" Grouping="Red" DiscNumber="2" TrackNumber="6" ' +
  'BitRate="1411" SampleRate="44100" PlayCount="25" LastPlayed="2025-07-17" DateAdded="2025-07-11" DateModified="2025-07-17" ' +
  'TotalTime="311" Location="file://localhost/tmp/Bj%C3%B6rk%20%231%20&amp;%2050%25.flac">' +
  '<TEMPO Inizio="0.0915" Bpm="173.0" Metro="4/4" Battito="2"/>' +
  '<TEMPO Inizio="99.00027" Bpm="172.19" Metro="7/8" Battito="7"/>' +
  '<POSITION_MARK Name="A &amp; B" Start="0.0915" Type="0" Num="6" Red="0" Green="128" Blue="255"/>' +
  '<POSITION_MARK Name="" Start="0.0915" Type="0" Num="-1"/>' +
  '<POSITION_MARK Name="Load" Start="1.285" Type="3" Num="-1"/>' +
  '<POSITION_MARK Name="Loop" Start="46.2001" End="48.9746" Type="4" Num="0" Red="255" Green="0" Blue="0"/>' +
  '<POSITION_MARK Name="In" Start="72" Type="1" Num="-1"/>' +
  '<POSITION_MARK Name="Out" Start="299" Type="2" Num="-1"/>' +
  '</TRACK><TRACK TrackID="48" TotalTime="202" Name="धुन ✨" Rating="0" Location="file://localhost/tmp/धुन%20✨.aiff"/></COLLECTION>' +
  '<PLAYLISTS><NODE Type="0" Name="ROOT" Count="2"><NODE Type="0" Name="Archive" Count="1">' +
  '<NODE Type="0" Name="Balcony / Sunset" Count="1"><NODE Type="1" Name="Opening" KeyType="0" Entries="3">' +
  '<TRACK Key="824"/><TRACK Key="48"/><TRACK Key="824"/></NODE></NODE></NODE>' +
  '<NODE Type="1" Name="Opening" Entries="1" KeyType="1"><TRACK Key="file://localhost/tmp/धुन%20✨.aiff"/></NODE>' +
  "</NODE></PLAYLISTS></DJ_PLAYLISTS>";
const parse = (xml) => parseLibrary("/tmp/collection.xml", Buffer.from(xml));
const fromXML = (xml) => new DOMParser().parseFromString(xml, "text/xml");
const toTracks = (result) =>
  Array.from(result.tracks, ([path, meta]) => ({ path, ...meta }));

test("Rekordbox retains tempos, time signatures, memory and hot cues, loops, RGB and metadata", () => {
  const imported = parse(fixture);
  assert.deepEqual(imported.warnings, []);
  assert.deepEqual(imported.lists, [
    {
      name: "Opening",
      folders: ["Archive", "Balcony / Sunset"],
      paths: [pathA, pathB, pathA],
    },
    { name: "Opening", folders: [], paths: [pathB] },
  ]);
  const track = imported.tracks.get(pathA);
  assert.equal(track.rating, 4);
  assert.equal(track.notes, "Line 1\nLine 2");
  assert.equal(track.title, "Signal & Echo");
  assert.deepEqual(track.rekordbox.tempos, [
    { time: 0.0915, bpm: 173, meter: "4/4", beat: 2 },
    { time: 99.00027, bpm: 172.19, meter: "7/8", beat: 7 },
  ]);
  const marks = track.rekordbox.marks;
  assert.deepEqual(
    marks.map((c) => c.type),
    [0, 0, 3, 4, 1, 2],
  );
  assert.deepEqual(
    marks.map((c) => c.num),
    [6, -1, -1, 0, -1, -1],
  );
  assert.deepEqual(marks[0].color, [0, 128, 255]);
  assert.equal(marks[3].end, 48.9746);
  const xml = serialize("Archive", toTracks(imported), "xml", imported.lists);
  const parsed = parse(xml);
  assert.deepEqual(parsed, imported);
  const doc = fromXML(xml);
  const nodes = Array.from(doc.getElementsByTagName("NODE"));
  assert.deepEqual(
    nodes.map((n) => n.getAttribute("Count") || n.getAttribute("Entries")),
    ["2", "1", "1", "3", "1"],
  );
});

test("Edits retain imported slot identity and allocate vacant slots first", () => {
  const [track] = toTracks(parse(fixture));
  track.key = "1A";
  track.notes = "Start here";
  track.rating = 5;
  track.cues = track.rekordbox.marks.map((c) => ({ ...c }));
  track.cues[0].name = "Renamed";
  track.cues.splice(2, 1);
  track.cues.unshift({ name: "New", time: 2 });
  const xml = serialize("DJ", [track], "xml");
  const parsed = parse(xml).tracks.get(pathA);
  assert.equal(parsed.key, "G#m");
  assert.equal(parsed.notes, "Start here");
  assert.equal(parsed.rekordbox.attributes.Rating, "255");
  const marks = parsed.rekordbox.marks;
  assert.deepEqual(
    marks.map((c) => c.num),
    [1, 6, -1, 0, -1, -1],
  );
  assert.equal(marks[1].name, "Renamed");
  assert.equal(marks[3].type, 4);
  assert.equal(marks[3].end, 48.9746);
  track.cues = [];
  assert.deepEqual(
    parse(serialize("DJ", [track], "xml")).tracks.get(pathA).rekordbox.marks,
    [],
  );
});

test("Playlists keep repeated positions, stable IDs, and empty chapters", () => {
  const [a, b] = toTracks(parse(fixture));
  const c = {
    path: "/tmp/Local.wav",
    title: "Local",
    key: "8B",
    duration: 30,
    cues: Array.from({ length: 10 }, (_, i) => ({ name: "Hit", time: i })),
  };
  const doc = fromXML(serialize("Journey", [a, b, a, c], "xml"));
  assert.equal(
    doc.getElementsByTagName("COLLECTION")[0].getAttribute("Entries"),
    "3",
  );
  const rows = Array.from(doc.getElementsByTagName("TRACK"));
  const id = rows[2].getAttribute("TrackID");
  assert.ok(+id > 0 && +id <= 2147483647);
  assert.deepEqual(
    rows.slice(3).map((t) => t.getAttribute("Key")),
    ["824", "48", "824", id],
  );
  const lists = [
    { name: "Part A", folders: ["Journey"], paths: [a.path, b.path] },
    { name: "Part B", folders: ["Journey"], paths: [] },
  ];
  const parsed = parse(serialize("Journey", [c, b, a], "xml", lists));
  assert.equal(parsed.tracks.get(c.path).rekordbox.attributes.TrackID, id);
  assert.deepEqual(
    parsed.tracks.get(c.path).rekordbox.marks.map((c) => c.num),
    [0, 1, 2, 3, 4, 5, 6, 7, -1, -1],
  );
  assert.deepEqual(parsed.lists, lists);
  // A second source can reuse a local ID. Never merge different files.
  b.rekordbox.attributes.TrackID = "824";
  const merged = parse(serialize("Combined", [a, b], "xml"));
  assert.notEqual(
    merged.tracks.get(a.path).rekordbox.attributes.TrackID,
    merged.tracks.get(b.path).rekordbox.attributes.TrackID,
  );
});

test("Untrusted text remains literal in names, comments, and cue labels", () => {
  const name = "🎛️ \"&<> '\n\tLine 2",
    path = "/tmp/A + B # 90% & O'Neil.wav";
  const xml = serialize(
    name,
    [
      {
        title: name,
        artist: "Invalid\u0000char",
        path,
        notes: name,
        cues: [{ name, time: 0 }],
        duration: 42,
      },
    ],
    "xml",
  );
  assert.match(xml, /file:\/\/localhost\/tmp\/A%20\+%20B%20%23%2090%25/);
  const track = parse(xml).tracks.get(path);
  assert.equal(track.notes, name);
  assert.equal(track.artist, "Invalid char");
  assert.equal(track.title, name);
  assert.equal(track.cues[0].name, name);
  assert.equal(parse(xml).lists[0].name, name);
});

test("Literal hashes, question marks and percent signs survive Rekordbox file URLs", () => {
  const raw = "file://localhost/tmp/50%25%20#1%20-%20Who%20knows?.flac";
  const path = "/tmp/50% #1 - Who knows?.flac";
  const source = fixture
    .replace("file://localhost/tmp/Bj%C3%B6rk%20%231%20&amp;%2050%25.flac", raw)
    .replace('Key="file://localhost/tmp/धुन%20✨.aiff"', 'Key="' + raw + '"');
  const result = parse(source);
  assert.deepEqual(result.warnings, []);
  assert.ok(result.tracks.has(path));
  assert.equal(result.lists[1].paths[0], path);
  const exported = serialize("Test", toTracks(result), "xml", result.lists);
  assert.match(exported, /50%25%20%231%20-%20Who%20knows%3F\.flac/);
  assert.deepEqual(parse(exported), result);
  assert.ok(parse(source.replaceAll("50%25%20", "50%%20")).tracks.has(path));
});

test("Rekordbox reads Windows drives and UNC shares and matches case-only playlist paths", () => {
  const xml = fixture
    .replace(/file:\/\/localhost\/tmp\/Bj[^"]+/, "file://localhost/d%3A/Music/Bj%C3%B6rk%20%231%20&amp;%2050%25.flac")
    .replace('Location="file://localhost/tmp/धुन%20✨.aiff"', 'Location="file://NAS/Shared/धुन%20✨.aiff"')
    .replace('Key="file://localhost/tmp/धुन%20✨.aiff"', 'Key="file://nas/shared/धुन%20✨.AIFF"');
  const result = parse(xml);
  const drive = "d:\\Music\\Björk #1 & 50%.flac";
  const share = "\\\\nas\\Shared\\धुन ✨.aiff";
  assert.deepEqual(result.warnings, []);
  assert.deepEqual([...result.tracks.keys()], [drive, share]);
  assert.deepEqual(result.lists[0].paths, [drive, share, drive]);
  assert.deepEqual(result.lists[1].paths, [share]);
});

test("Bad references, invalid timings, and missing files cannot create phantom tracks or cues", () => {
  const xml = fixture
    .replace('Start="0.0915"', 'Start="NaN"')
    .replace('End="48.9746"', 'End="45"')
    .replace('Battito="7"', 'Battito="9"')
    .replace('Key="824"', 'Key="999"');
  const parsed = parse(xml);
  const { tempos, marks } = parsed.tracks.get(pathA).rekordbox;
  assert.equal(tempos.length, 1);
  // The NaN cue is dropped. The loop that ends before it starts stays as a cue at its start.
  assert.equal(marks.length, 5);
  assert.deepEqual(
    marks.find((m) => m.name === "Loop"),
    { name: "Loop", time: 46.2001, type: 0, num: 0, color: [255, 0, 0] },
  );
  assert.equal(parsed.warnings.length, 3);
  assert.ok(parsed.warnings.some((w) => /Loop without an end kept as a cue/.test(w)));
  assert.deepEqual(parsed.lists[0].paths, [pathB, pathA]);
  assert.throws(
    () => parse(fixture.replace('TrackID="48"', 'TrackID="824"')),
    /Ambiguous/,
  );
  assert.throws(
    () => parse('<!DOCTYPE DJ_PLAYLISTS [<!ENTITY x "music">]>' + fixture),
    /entities/,
  );
  assert.throws(
    () => serialize("Bad", [], "xml", [{ name: "Bad", paths: [pathA] }]),
    /missing/,
  );
  assert.throws(
    () => serialize("Bad", [{ path: pathB, cues: [{ time: NaN }] }], "xml"),
    /cue/,
  );
});

test("Collection roots at a drive, a share, or with a trailing separator contain their files", () => {
  const inside = (path, root) =>
    trackPathKey(path).startsWith(rootKeyPrefix(root));
  assert.ok(inside("E:\\Tracks\\a.wav", "E:\\"));
  assert.ok(inside("e:\\tracks\\A.wav", "E:\\Tracks\\"));
  assert.ok(inside("E:\\Tracks\\a.wav", "E:\\Tracks"));
  assert.ok(!inside("E:\\Tracks2\\a.wav", "E:\\Tracks"));
  assert.ok(inside("\\\\nas\\share\\a.wav", "\\\\NAS\\Share"));
  assert.ok(inside("/Volumes/USB/a.wav", "/Volumes/USB/"));
  assert.ok(!inside("/Volumes/USB2/a.wav", "/Volumes/USB"));
});

test("Hot cues A–P, memory loops and edited grids round-trip with exact numbers", () => {
  const marks = [
    ...Array.from({ length: 16 }, (_, num) =>
      `<POSITION_MARK Name="Pad ${String.fromCharCode(65 + num)}" Start="${(num * 4.125).toFixed(3)}" Type="0" Num="${num}" ` +
      `Red="${10 + num}" Green="${200 - num}" Blue="${num * 15}"/>`),
    '<POSITION_MARK Name="Memory loop" Start="80.5" End="82.25" Type="4" Num="-1"/>',
    '<POSITION_MARK Name="Hot loop" Start="90.000125" End="92.000125" Type="4" Num="9" Red="224" Green="100" Blue="27"/>',
    '<POSITION_MARK Name="Load" Start="0.4" Type="3" Num="-1"/>',
  ].join("");
  const xml = fixture.replace(/<POSITION_MARK[^>]*\/>/g, "").replace("</TRACK><TRACK TrackID=\"48\"", marks + "</TRACK><TRACK TrackID=\"48\"");
  const imported = parse(xml);
  const track = imported.tracks.get(pathA);
  assert.deepEqual(imported.warnings, []);
  assert.equal(track.rekordbox.marks.length, 19);
  assert.deepEqual(track.rekordbox.marks.slice(0, 16).map((m) => m.num), Array.from({ length: 16 }, (_, i) => i));
  assert.deepEqual(track.rekordbox.marks[12].color, [22, 188, 180]);
  const tracks = toTracks(imported);
  tracks[0].cues = track.rekordbox.marks.map((m) => ({ ...m }));
  const out = serialize("Archive", tracks, "xml", imported.lists);
  for (const num of [8, 12, 15]) assert.match(out, new RegExp(`Num="${num}"`));
  assert.match(out, /Name="Hot loop" Type="4" Start="90\.000125" End="92\.000125" Num="9" Red="224" Green="100" Blue="27"/);
  assert.match(out, /Name="Memory loop" Type="4" Start="80\.500" End="82\.250" Num="-1"/);
  assert.doesNotMatch(out, /Start="[^"]*,/);
  assert.deepEqual(parse(out).tracks.get(pathA).rekordbox.marks, track.rekordbox.marks);
  // An edited grid replaces the imported <TEMPO> list on export.
  tracks[0].beatGrid = [{ time: 0.125, bpm: 172.5, meter: "4/4", beat: 1 }];
  const edited = parse(serialize("Archive", tracks, "xml", imported.lists)).tracks.get(pathA);
  assert.deepEqual(edited.rekordbox.tempos, [{ time: 0.125, bpm: 172.5, meter: "4/4", beat: 1 }]);
  // An invalid edited grid falls back to the import instead of failing the export.
  tracks[0].beatGrid = [{ time: 0.125, bpm: -5, meter: "4/4", beat: 1 }];
  assert.equal(parse(serialize("Archive", tracks, "xml", imported.lists)).tracks.get(pathA).rekordbox.tempos.length, 2);
});
