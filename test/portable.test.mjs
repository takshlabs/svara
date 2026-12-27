import test from "node:test";
import assert from "node:assert/strict";
import { computeSid, base32 } from "../server/sid.mjs";
import {
  TRACK_FIELDS,
  listRecord,
  trackRecord,
  merge3,
  stable,
  mixRecords,
  prefRecords,
} from "../src/portable.mjs";

test("Song IDs use the file name and size across platforms", () => {
  assert.equal(base32(Buffer.from("foobar")), "mzxw6ytboi");
  const id = computeSid({ path: "/a/Track.MP3" }, 123);
  assert.match(id, /^f[a-z2-7]{26}$/);
  assert.equal(id, computeSid({ path: "C:\\b\\track.mp3" }, 123));
  assert.notEqual(id, computeSid({ path: "/a/Track.MP3" }, 124));
  assert.equal(id, computeSid({ path: "track.mp3", stamp: { size: 123 } }));
  assert.equal(
    id,
    computeSid({
      path: "track.mp3",
      rekordbox: { attributes: { Size: "123" } },
    }),
  );
  assert.equal(computeSid({ id: "demo-1", demo: true }), "ddemo-1");
  assert.equal(computeSid({ id: "abc", path: null }), "uabc");
});
test("Track records omit paths and local analysis", () => {
  const fields = Object.fromEntries(TRACK_FIELDS.map((k) => [k, 1]));
  const record = trackRecord({
    ...fields,
    title: "Title",
    artist: "Artist",
    path: "/private/E\u0301.wav",
    stamp: { size: 12 },
    wave: [],
    sound: {},
    ml: {},
    art: true,
    rekordbox: {},
  });
  assert.deepEqual(Object.keys(record), [...TRACK_FIELDS, "hints"]);
  assert.deepEqual(record.hints, {
    name: "é.wav",
    size: 12,
    song: "artist|title",
  });
  assert.equal(
    stable({ b: [{ y: 1, x: 2 }], a: 0 }),
    '{"a":0,"b":[{"x":2,"y":1}]}',
  );
});
test("Lists keep positions and convert track IDs", () => {
  const sid = (id) => (id === "a" ? "sa" : undefined);
  const list = {
    name: "A",
    chapters: [{ ids: ["a", "b"], slots: [1, 2] }],
    flow: { nodes: [{ id: "a", x: 0 }], links: [] },
  };
  assert.equal(listRecord({ ...list, demo: true }, sid), null);
  assert.equal(listRecord({ ...list, origin: "rekordbox" }, sid), null);
  const r = listRecord(
    { ...list, origin: "rekordbox", localEdits: true, snapshot: "/private" },
    sid,
  );
  assert.deepEqual(r.chapters, [{ ids: ["sa", "?b"], slots: [1, 2] }]);
  assert.deepEqual(r.flow.nodes, [{ id: "sa", x: 0 }]);
  assert.equal(r.origin, undefined);
  assert.equal(r.snapshot, undefined);
  assert.ok(listRecord({ ...list, demo: true, folders: [] }, sid));
});
test("Only shared preferences and mixes use song IDs", () => {
  const sid = (id) => "s" + id;
  assert.deepEqual(mixRecords({ '["a","b"]': { fade: 10 } }, sid), [
    { id: "sa|sb", data: { fade: 10 } },
  ]);
  assert.deepEqual(
    prefRecords({ basket: ["b"], layout: "grid", matchFork: null }, sid),
    [{ id: "basket", data: { value: ["sb"] } }],
  );
});
test("A shared base preserves separate changes and resolves overlapping ones", () => {
  const merge = (a, b) =>
    merge3(
      "track",
      { title: "A", notes: "x" },
      { title: "A", notes: "x", ...a },
      { title: "A", notes: "x", ...b },
    ).data;
  assert.equal(merge({}, { title: "B" }).title, "B");
  assert.equal(merge({ title: "C" }, {}).title, "C");
  assert.equal(merge({ title: "C" }, { title: "B" }).title, "B");
  assert.deepEqual(merge({ notes: "y" }, { title: "B" }), {
    title: "B",
    notes: "y",
  });
});
test("First sync combines cues, tags and empty fields", () => {
  const local = {
    cues: [{ time: 1, num: 1 }],
    tags: ["a"],
    notes: "",
    rating: 3,
    fav: false,
  };
  const remote = {
    cues: [
      { time: 1.02, num: 2 },
      { time: 2, num: 1 },
      { time: 30, num: 3 },
    ],
    tags: ["b", "a"],
    notes: "n",
    rating: 5,
    fav: true,
  };
  assert.deepEqual(merge3("track", null, local, remote).data, {
    cues: [
      { time: 1, num: 1 },
      { time: 30, num: 3 },
    ],
    tags: ["a", "b"],
    notes: "n",
    rating: 3,
    fav: true,
  });
});
test("Different edits to list structure require a second copy", () => {
  const base = { name: "one", chapters: [{ ids: ["s1"] }] };
  const a = { ...base, chapters: [{ ids: ["s1", "s2"] }] };
  const b = { ...base, chapters: [{ ids: ["s1", "s3"] }] };
  assert.equal(merge3("list", base, a, b).conflict, true);
  assert.equal(
    merge3("list", base, a, { ...base, name: "two" }).conflict,
    false,
  );
  assert.equal(merge3("list", base, a, a).conflict, false);
});
