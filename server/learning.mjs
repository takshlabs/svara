// Reading a Svara library and learning its Learned rules, shared by Svara (Settings →
// Library), `node server/learn.mjs` and `node server/playlist-check.mjs`.
// No command-line code here: Svara imports this file.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { totalmem } from "node:os";
import { alikePairs } from "../src/copies.mjs";
import { prepare } from "../src/rules.mjs";
import { learn } from "../src/learn.mjs";
import { trackVector } from "../src/sound.mjs";

// Tracks, lists and the learn settings of a Svara library, read-only.
export function readLibrary(dir) {
  const file = join(dir, "library.sqlite");
  if (!existsSync(file)) throw Error("No Svara library at " + dir);
  const db = new DatabaseSync(file, { readOnly: true });
  const rows = (table) =>
    db
      .prepare(
        `SELECT data${table === "tracks" ? ",path" : ""} FROM ${table} ORDER BY rowid`,
      )
      .all()
      .flatMap((r) => {
        try {
          const v = JSON.parse(r.data);
          return v && typeof v === "object"
            ? [r.path ? { ...v, path: r.path } : v]
            : [];
        } catch {
          return [];
        }
      });
  const tracks = rows("tracks")
    .filter((t) => !t.demo)
    .map((t) => {
      const vector = trackVector(t);
      delete t.sound;
      return vector ? { ...t, vector } : t;
    });
  const lists = rows("lists").filter(
    (l) => !l.demo && Array.isArray(l.chapters),
  );
  const setting = (k) => {
    try {
      return JSON.parse(
        db.prepare("SELECT v FROM settings WHERE k=?").get(k)?.v ?? "null",
      );
    } catch {
      return null;
    }
  };
  const learned = setting("learnedRules");
  const skip = setting("learnSkip");
  db.close();
  return { tracks, lists, learned, skip: Array.isArray(skip) ? skip : [] };
}

export const splitNames = (s) =>
  String(s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

export function runLearn(dir, skip, progress) {
  const library = readLibrary(dir);
  const names = skip ?? library.skip;
  return learn(
    prepare(library.tracks, alikePairs(library.tracks)),
    library.lists,
    {
      skip: names,
      progress,
    },
  );
}

// The settings a learn run writes, as [key, value] pairs.
export function learnSettings(result) {
  const out = [
    ["learnLast", result],
    ["learnSkip", result.skipped],
  ];
  if (result.accepted) out.push(["learnedRules", result]);
  return out;
}

// Learning caches scores per source track, so a large library can need gigabytes.
// Bound the worker so running out of memory ends learning, not the library service.
const learnHeap = Math.max(512, Math.min(4096, Math.floor(totalmem() / 2 ** 20 / 2)));

// Run learn off the main thread. onProgress(done, total); resolves to the result.
// Aborting the signal (trial expiry, the request closing) terminates the worker.
export function learnInWorker(dir, skip, onProgress, signal) {
  return new Promise((done, fail) => {
    signal?.throwIfAborted();
    // A separate entry point in the packaged app too (desktop/stage.mjs).
    const worker = new Worker(new URL("./learn.mjs", import.meta.url), {
      workerData: { dir, skip },
      resourceLimits: { maxOldGenerationSizeMb: learnHeap },
    });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", stop);
      fn(value);
    };
    const stop = () => {
      finish(fail, Error("Learning was stopped."));
      void worker.terminate();
    };
    signal?.addEventListener("abort", stop, { once: true });
    worker.on("message", (m) =>
      m.result ? finish(done, m.result) : onProgress?.(m.done, m.total),
    );
    worker.on("error", (error) =>
      finish(fail, error?.code === "ERR_WORKER_OUT_OF_MEMORY"
        ? Error("This library is too large to learn from in one pass.")
        : error));
    worker.on("exit", (code) => {
      if (code) finish(fail, Error("Learning stopped unexpectedly."));
    });
  });
}

const pct = (x) => Math.round(100 * (x ?? 0)) + "%";

export function describe(result) {
  const lines = [result.reason];
  if (result.all)
    lines.push(
      `All ${result.moves} moves: Learned ${pct(result.all.learned.top10)} in the top 10, ` +
        `${pct(result.all.learned.top100)} in the top 100; Classic ` +
        `${pct(result.all.classic.top10)} and ${pct(result.all.classic.top100)}.`,
    );
  if (result.weights) {
    const w = result.weights;
    lines.push(
      `Weights: Svara score ${w.classic}, sound ${w.sound}, key ${w.key}, tempo ${w.bpm}, ` +
        `tempo score 0 beyond ${w.bpmZeroPct}%, triplets ${w.triplet ? "up to " + w.triplet : "off"}.`,
    );
  }
  if (!result.sound)
    lines.push("No track has a sound vector yet, so sound was not used.");
  return lines.join("\n");
}
