import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { Library } from "../server/library.mjs";
import { learnInWorker, learnSettings, runLearn } from "../server/learning.mjs";
import {
  learnedStart,
  prepare,
  rules,
  scoreAll,
  suggest,
} from "../src/rules.mjs";
import {
  candidates,
  halves,
  learn,
  learnedFork,
  minMoves,
  parts,
  scoreParts,
} from "../src/learn.mjs";
import { readLibrary } from "../server/learning.mjs";
import { soundDj, track } from "./sound-fixture.mjs";
import { encodeVector, soundModel } from "../src/sound.mjs";

test("Scoring from worked-out parts equals scoreAll", () => {
  const { tracks } = soundDj({ gaps: true });
  tracks.push(track("nokey", 0, ""));
  const ctx = prepare(tracks);
  const grid = candidates(true);
  for (const i of [0, 3, 17, 200]) {
    const p = parts(ctx, i);
    for (const w of [...grid.filter((_, k) => k % 23 === 0), grid.at(-1)]) {
      const fast = scoreParts(p, w);
      const slow = scoreAll(ctx, i, { weights: w });
      for (let j = 0; j < slow.length; j++)
        assert.ok(Math.abs(fast[j] - slow[j]) < 1e-9, `${i}->${j}`);
    }
  }
});

test("The grid always includes Svara's own order", () => {
  const grid = candidates(false);
  assert.equal(grid.length, 3 * 4 * 2 * 3 + 1);
  assert.ok(grid.every((w) => w.sound === 0));
  assert.deepEqual(
    { ...grid.at(-1) },
    { ...learnedStart, classic: 1, sound: 0, key: 0, bpm: 0 },
  );
  assert.equal(candidates(true).length, 3 * 4 * 4 * 2 * 3 + 1);
});

test("Playlists split into halves of similar size", () => {
  const pls = [5, 40, 12, 30, 8].map((n, i) => ({
    name: "p" + i,
    moves: Array(n).fill([0, 1]),
  }));
  const [a, b] = halves(pls);
  assert.deepEqual(
    a.map((p) => p.name),
    ["p1", "p2", "p0"],
  );
  assert.deepEqual(
    b.map((p) => p.name),
    ["p3", "p4"],
  );
});

test("Learning keeps rules only when they beat Classic on held-out playlists", () => {
  const { tracks, lists } = soundDj();
  const ctx = prepare(tracks);
  const res = learn(ctx, lists, { skip: ["Everything"], now: 0 });
  assert.equal(res.moves, 110);
  assert.equal(res.folds.length, 2);
  assert.equal(res.sound, true);
  for (const f of res.folds) {
    assert.equal(f.tunedOn.length + f.checkedOn.length, 10);
    assert.ok(f.tunedOn.every((n) => !f.checkedOn.includes(n)));
  }
  // This DJ follows sound; Svara's own score can't hear it.
  assert.equal(res.accepted, true, res.reason);
  assert.ok(res.heldout.learned > res.heldout.classic);
  assert.ok(res.all.learned.top10 > res.all.classic.top10);
  assert.ok(res.weights.sound > 0);
  const fork = learnedFork(res);
  assert.equal(fork.name, "learned");
  assert.match(fork.source, /learned from 110 playlist moves on 1970-01-01/);
  // Suggestions use the learned weights: the top picks sound like t0.
  const top = suggest(ctx, "t0", fork, 10);
  assert.ok(top.every(({ track }) => Number(track.id.slice(1)) % 10 === 0));
});

test("Too few playlist moves: nothing is learned", () => {
  const { tracks, lists } = soundDj();
  const ctx = prepare(tracks);
  const res = learn(ctx, lists.slice(0, 3), { now: 0 });
  assert.equal(res.accepted, false);
  assert.match(res.reason, new RegExp(`each half needs ${minMoves}`));
  assert.equal(learnedFork(res), null);
  assert.deepEqual(
    learnSettings(res).map(([k]) => k),
    ["learnLast", "learnSkip"],
  );
});

function libraryWith({ tracks, lists }) {
  const dir = mkdtempSync(join(tmpdir(), "svara-learn-"));
  const lib = new Library(dir);
  lib.atomic(() => {
    // Vectors stored as Svara stores them, in the track's sound field.
    for (const { vector, ...t } of tracks)
      lib.save({
        ...t,
        path: join(dir, t.id + ".wav"),
        ...(vector
          ? { sound: { model: soundModel, v: encodeVector(vector) } }
          : {}),
      });
    for (const l of lists)
      lib.saveList({ id: "l-" + l.name, kind: "playlist", folders: [], ...l });
  });
  return { dir, lib };
}

test("The learn command saves settings only, and the check then uses them", () => {
  const { dir, lib } = libraryWith(soundDj());
  const rows = (table) =>
    createHash("sha256")
      .update(
        JSON.stringify(
          lib.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
        ),
      )
      .digest("hex");
  const before = { tracks: rows("tracks"), lists: rows("lists") };
  const out = execFileSync(
    process.execPath,
    ["server/learn.mjs", dir, "--skip", "Everything"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  assert.match(out, /Skipping: Everything/);
  assert.match(out, /Beat the Classic rules/);
  assert.match(out, /Saved\. Choose Learned/);
  assert.deepEqual({ tracks: rows("tracks"), lists: rows("lists") }, before);
  assert.equal(lib.setting("learnedRules").accepted, true);
  assert.deepEqual(lib.setting("learnSkip"), ["Everything"]);
  const state = lib.library().matchRules;
  assert.equal(state.fork, "classic");
  assert.equal(state.learned.accepted, true);
  lib.mutate({ action: "match-fork", value: "learned" });
  assert.equal(lib.library().matchRules.fork, "learned");
  assert.throws(() => lib.mutate({ action: "match-fork", value: "bogus" }));
  assert.equal(lib.library().matchRules.fork, "learned");
  // The check skips what learn skipped and labels Learned by where it came from.
  const check = execFileSync(
    process.execPath,
    ["server/playlist-check.mjs", dir],
    { encoding: "utf8" },
  );
  assert.match(check, /Skipping: Everything/);
  assert.match(check, /Learned: learned from 110 playlist moves/);
  // The check scores Learned with the stored sound vectors, as learn did.
  const saved = lib.setting("learnedRules").all.learned;
  const pct = (x) => Math.round(100 * x) + "%";
  assert.match(
    check,
    new RegExp(
      `ALL\\s+110 \\|.*\\|\\s+${pct(saved.top10)}\\s+${pct(saved.top100)}`,
    ),
  );
  assert.ok(saved.top10 > 0.3, String(saved.top10));
  lib.db.close();
  // A second run without --skip reuses the saved list.
  assert.deepEqual(runLearn(dir).skipped, ["Everything"]);
  assert.equal(readLibrary(dir).learned.moves, 110);
  assert.ok(readFileSync(join(dir, "library.sqlite")).length > 0);
});

test("Classic stays the default and does not change with learned rules", () => {
  const { tracks } = soundDj();
  const ctx = prepare(tracks);
  const before = suggest(ctx, "t5", rules.classic, 20).map((s) => s.track.id);
  const res = learn(ctx, soundDj().lists, { skip: ["Everything"] });
  assert.ok(res.accepted);
  assert.deepEqual(
    suggest(ctx, "t5", rules.classic, 20).map((s) => s.track.id),
    before,
  );
});

test("Svara learns in a worker thread and reports progress", async () => {
  const { dir, lib } = libraryWith(soundDj());
  lib.db.close();
  const seen = [];
  const res = await learnInWorker(dir, ["Everything"], (done, total) =>
    seen.push([done, total]),
  );
  assert.equal(res.accepted, true);
  assert.equal(res.moves, 110);
  assert.ok(seen.length > 0);
  assert.deepEqual(seen.at(-1), [seen.at(-1)[1], res.gridSize * 3]);
});
