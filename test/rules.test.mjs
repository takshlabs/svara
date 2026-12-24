import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { demo } from "../server/demo.mjs";
import { Library } from "../server/library.mjs";
import { match } from "../src/music.mjs";
import {
  keyRelation,
  keyScore,
  bpmBest,
  bpmScore,
  learnedStart,
  prepare,
  rules,
  scoreAll,
  songKey,
  suggest,
} from "../src/rules.mjs";
import {
  playlistCheck,
  playlistMoves,
  rankMoves,
  summarise,
} from "../src/playlist-check.mjs";
import { report } from "../server/playlist-check.mjs";
import { readLibrary } from "../server/learning.mjs";

const track = (id, bpm, key, extra = {}) => ({
  id,
  title: "T" + id,
  artist: "A",
  bpm,
  key,
  bpmSource: "Rekordbox",
  keySource: "Rekordbox",
  energy: 5,
  dance: 5,
  mood: "Dark",
  genre: "Bass",
  ...extra,
});

test("Camelot moves follow the wheel, both directions", () => {
  assert.equal(keyRelation("8A", "8A"), "same");
  assert.equal(keyRelation("8A", "9A"), "adjacent");
  assert.equal(keyRelation("1A", "12A"), "adjacent");
  assert.equal(keyRelation("8A", "8B"), "relative");
  assert.equal(keyRelation("8A", "10A"), "boost+2");
  assert.equal(keyRelation("8A", "3A"), "semitone");
  assert.equal(keyRelation("8A", "1A"), "semitone");
  assert.equal(keyRelation("8A", "2B"), "clash");
  assert.equal(keyRelation("8A", ""), "unknown");
  assert.equal(keyScore("8A", "2B"), 0);
  assert.equal(keyScore("8A", null), learnedStart.unknown);
});

test("Tempo: straight ratios in full, triplets capped, straight wins ties", () => {
  const w = { ...learnedStart, triplet: 0.5 };
  assert.equal(bpmScore(87, 174, w), 1);
  assert.equal(bpmBest(87, 174, w).factor, 2);
  assert.equal(bpmScore(90, 135, w), 0.5);
  assert.equal(bpmBest(90, 135, w).factor, 1.5);
  assert.equal(bpmScore(90, 135, { ...w, triplet: 0 }), 0);
  assert.equal(bpmScore(128, 131, w), 1); // 2.3%: within full
  assert.equal(bpmScore(100, 105.5, w), 0.5); // 5.5%: half way to 8%
  // Stay On Sight after FKTHAT: 7.7%, nearly at 8%.
  assert.ok(Math.abs(bpmScore(130, 140, w) - (8 - 100 / 13) / 5) < 1e-9);
  assert.equal(bpmScore(0, 140, w), w.unknown);
});

test("Classic is Svara's own match score, unchanged", () => {
  const { tracks } = demo();
  const ctx = prepare(tracks);
  const scores = scoreAll(ctx, 0, rules.classic);
  tracks.forEach((t, j) => assert.equal(scores[j], match(tracks[0], t).score));
});

test("Same-song groups follow chains and share Rekordbox values", () => {
  assert.equal(
    songKey("A feat. B", "Song (Original Mix)"),
    songKey("A", "Song"),
  );
  assert.equal(songKey("A", "Song [Label Release]"), songKey("A", "song"));
  assert.notEqual(songKey("A", "Song (VIP)"), songKey("A", "Song"));
  const tracks = [
    track("a", 139.99, "5A", { title: "Stay On Sight" }),
    track("b", 136, "4A", {
      title: "Stay On Sight (Original Mix)",
      bpmSource: "Analysis",
      keySource: "Analysis",
      fingerprint: "f1",
    }),
    track("c", 120, "1A", {
      title: "Other name",
      bpmSource: "Analysis",
      fingerprint: "f1",
    }),
    track("d", 136, "4A", { bpmSource: "Analysis", keySource: "Analysis" }),
  ];
  const ctx = prepare(tracks);
  assert.equal(ctx.group[0], ctx.group[1]);
  assert.equal(ctx.group[1], ctx.group[2]); // same file as b
  assert.notEqual(ctx.group[0], ctx.group[3]);
  assert.equal(ctx.groups, 2);
  assert.deepEqual([ctx.bpm[1], ctx.key[1]], [139.99, "5A"]);
  assert.equal(ctx.bpm[2], 139.99);
  assert.deepEqual([ctx.bpm[3], ctx.key[3]], [136, "4A"]); // no other copy
  // The stored records are untouched.
  assert.equal(tracks[1].bpm, 136);
});

test("Suggestions show each song once, as its best-scoring copy", () => {
  const tracks = [
    track("src", 130, "5A"),
    track("x1", 130, "5A", { title: "X" }),
    track("x2", 150, "11B", { title: "X", bpmSource: "Analysis" }),
    track("y", 131, "6A"),
    track("z", 170, "11B"),
  ];
  const ctx = prepare(tracks);
  const out = suggest(ctx, "src", rules.learned, 10);
  assert.deepEqual(
    out.map((s) => s.track.id),
    ["x1", "y", "z"],
  );
  assert.deepEqual(
    suggest(ctx, "src", rules.learned, 10, (t) => t.id !== "y").map(
      (s) => s.track.id,
    ),
    ["x1", "z"],
  );
});

test("Learned sound is a per-source z-score over the library", () => {
  const v = (x) => Float32Array.from([x, Math.sqrt(1 - x * x)]);
  const tracks = [
    track("s", 0, "", { vector: v(1) }),
    track("near", 0, "", { vector: v(0.99) }),
    track("mid", 0, "", { vector: v(0.9) }),
    track("far", 0, "", { vector: v(0.5) }),
    track("none", 0, ""),
  ];
  const ctx = prepare(tracks);
  const s = scoreAll(ctx, 0, rules.learned);
  assert.ok(s[1] > s[2] && s[2] > s[3]);
  assert.equal(s[4], learnedStart.key * 0.5 + learnedStart.bpm * 0.5);
});

// 40 songs at 4 tempos with clashing keys. The playlist always moves between tracks of
// the same tempo across a key clash: tempo-first rules find the next track, key-first
// rules don't.
function tempoLibrary() {
  const tracks = [];
  for (let i = 0; i < 40; i++)
    tracks.push(
      track("t" + i, [100, 128, 140, 174][i % 4], ["1A", "7B"][(i >> 2) % 2]),
    );
  const order = (tempo) =>
    tracks.filter((t) => t.bpm === tempo).map((t) => t.id);
  const lists = [
    { name: "Set one", chapters: [{ ids: order(128) }] },
    {
      name: "Set two",
      chapters: [{ ids: order(174).slice(0, 4) }, { ids: order(174).slice(4) }],
    },
    { name: "Everything", chapters: [{ ids: tracks.map((t) => t.id) }] },
  ];
  return { tracks, lists };
}

test("Playlist moves follow chapter order, skip lists and same-song moves", () => {
  const { tracks, lists } = tempoLibrary();
  tracks.push(track("dup", 128, "1A", { title: "Tt1" }));
  lists[0].chapters[0].ids.splice(1, 0, "dup");
  const ctx = prepare(tracks);
  const pls = playlistMoves(ctx, lists, ["everything"]);
  assert.deepEqual(
    pls.map((p) => p.name),
    ["Set one", "Set two"],
  );
  assert.equal(pls[0].moves.length, 9); // t1 -> dup is the same song
  assert.equal(pls[1].moves.length, 9); // across the chapter boundary too
});

test("Ranks count each song once and ties as half", () => {
  const tracks = [
    track("a", 128, "8A"),
    track("b", 128, "8A"),
    track("c", 128, "8A"),
    track("d", 90, "2B"),
  ];
  const ctx = prepare(tracks);
  // b ties with c: one better (none), one tie -> rank 1.5. d is below.
  assert.deepEqual(
    rankMoves(
      ctx,
      [
        [0, 1],
        [0, 3],
      ],
      rules.learned,
    ),
    [1.5, 3],
  );
  assert.deepEqual(summarise([1, 5, 50, 500]), {
    moves: 4,
    top10: 0.5,
    top100: 0.75,
    median: 27.5,
  });
});

test("Playlist check: tempo-first learned rules beat key-first classic here", () => {
  const { tracks, lists } = tempoLibrary();
  const ctx = prepare(tracks);
  const res = playlistCheck(
    ctx,
    lists,
    { classic: rules.classic, learned: rules.learned },
    ["Everything"],
  );
  assert.equal(res.all.learned.moves, 18);
  assert.equal(res.all.learned.top10, 1);
  assert.ok(res.all.classic.median > res.all.learned.median);
  const text = report(res, { classic: rules.classic, learned: rules.learned });
  assert.match(text, /^playlist\s+moves \|\s+Classic/);
  assert.match(text, /ALL\s+18/);
});

test("The command reads a Svara library read-only and prints both forks", () => {
  const dir = mkdtempSync(join(tmpdir(), "svara-check-"));
  const lib = new Library(dir);
  const { tracks, lists } = tempoLibrary();
  lib.atomic(() => {
    for (const t of tracks) lib.save({ ...t, path: join(dir, t.id + ".wav") });
    for (const l of lists)
      lib.saveList({ id: "l-" + l.name, kind: "playlist", folders: [], ...l });
  });
  lib.db.close();
  const file = join(dir, "library.sqlite");
  const digest = () =>
    createHash("sha256").update(readFileSync(file)).digest("hex");
  const before = digest();
  assert.equal(readLibrary(dir).tracks.length, 40);
  const out = execFileSync(
    process.execPath,
    ["server/playlist-check.mjs", dir, "--skip", "Everything"],
    { encoding: "utf8" },
  );
  assert.match(out, /Skipping: Everything/);
  assert.match(out, /Set one\s+9/);
  assert.match(out, /Learned: starting values/);
  assert.equal(digest(), before);
  // A reader may leave SQLite's shared-memory file and an empty log, never writes.
  for (const f of readdirSync(dir).filter((f) => f.endsWith("-wal")))
    assert.equal(readFileSync(join(dir, f)).length, 0);
});
