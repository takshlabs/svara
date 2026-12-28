import { rmSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, relative, basename, dirname } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { forgetWorkerChildren, trackWorkerChild } from "./processes.mjs";
import { readLibrary } from "./parse-library.mjs";
import {
  audioFile,
  rootKeyPrefix,
  trackPathKey as pathKey,
} from "./formats.mjs";
import { camelot } from "../src/music.mjs";
import { calibrateCollection } from "./energy.mjs";
import { classify, available } from "../ml/tagger.mjs";
const digest = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
// Windows keeps these on every drive root and denies access to them.
const systemFolder = /^(\$RECYCLE\.BIN|System Volume Information)$/i;
// Stored summaries are sent on every status poll, so long lists keep a count instead.
const capped = (list, limit = 200) =>
  list.length > limit
    ? [...list.slice(0, limit), `…and ${list.length - limit} more`]
    : list;
// Terminate a decode worker that neither answers nor fails.
const decodeTimeout = 30 * 60e3;
export async function inventory(root, xml) {
  const files = new Map(),
    issues = [],
    aliases = new Map(),
    identity = new Map();
  // One unreadable folder or file is reported, not fatal. Only the root must be readable.
  async function visit(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (dir === root) throw error;
      issues.push(dir);
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") || ent.isSymbolicLink() || systemFolder.test(ent.name))
        continue;
      const path = join(dir, ent.name);
      if (ent.isDirectory()) await visit(path);
      else if (ent.isFile() && audioFile.test(path)) {
        let size, mtimeMs;
        try {
          ({ size, mtimeMs } = await stat(path));
        } catch {
          issues.push(path);
          continue;
        }
        // Two spellings of one name (for example NFC and NFD). Keep the first, report the other.
        if (files.has(pathKey(path))) {
          issues.push(path);
          continue;
        }
        const row = {
          path,
          stamp: { size, mtimeMs },
          folder: dirname(relative(root, path)),
          meta: {},
        };
        files.set(pathKey(path), row);
        const key = digest([pathKey(basename(path)), size]);
        const candidates = identity.get(key) || [];
        candidates.push(row);
        identity.set(key, candidates);
      }
    }
  }
  await visit(root);
  const rb = xml
    ? await readLibrary(xml)
    : { tracks: new Map(), lists: [] };
  let matched = 0,
    external = 0,
    aliasCueDifferences = 0;
  // rb.tracks keeps the exported spelling. Compare by key, which folds case on Windows and Unicode form everywhere.
  const exported = new Map(
    Array.from(rb.tracks, ([path, meta]) => [pathKey(path), meta]),
  );
  for (const [path, meta] of rb.tracks) {
    const row = files.get(pathKey(path));
    if (row) {
      row.meta = meta;
      matched++;
    } else if (pathKey(path).startsWith(rootKeyPrefix(root))) {
      const candidates = identity.get(
        digest([
          pathKey(basename(path)),
          Number(meta.rekordbox?.attributes.Size),
        ]),
      );
      if (
        candidates?.length === 1 &&
        exported.has(pathKey(candidates[0].path))
      ) {
        const live = candidates[0].path;
        aliases.set(pathKey(path), pathKey(live));
        if (
          digest(meta.rekordbox.marks) !==
          digest(exported.get(pathKey(live)).rekordbox.marks)
        )
          aliasCueDifferences++;
      } else issues.push(path);
    } else external++;
  }
  return {
    files,
    rb,
    aliases,
    summary: {
      root,
      xml,
      total: files.size,
      matched,
      external,
      issues,
      aliasCueDifferences,
      relinked: aliases.size,
      warnings: rb.warnings || [],
      date: Date.now(),
    },
  };
}
// Live analysis workers. Their FFmpeg processes are invisible to killChildren in the main thread.
const decoders = new Set();
export function stopDecoders() {
  for (const stop of decoders) stop();
}
export function decode(data, signal) {
  return new Promise((ok, fail) => {
    signal?.throwIfAborted();
    const w = new Worker(new URL("./analyze.mjs", import.meta.url), {
      workerData: data,
    });
    let killer;
    // The worker aborts its FFmpeg on "stop". A worker that does not exit soon after is terminated.
    const cancel = () => {
      w.postMessage("stop");
      killer ??= setTimeout(() => void w.terminate(), 5000);
      killer.unref?.();
    };
    decoders.add(cancel);
    const pids = new Set();
    w.once("exit", () => {
      decoders.delete(cancel);
      clearTimeout(killer);
      forgetWorkerChildren(pids);
    });
    signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => {
      fail(Error("Audio analysis timed out"));
      cancel();
    }, decodeTimeout);
    const settle = (done) => (value) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      done(value);
    };
    const finish = settle(({ track, error }) => {
      if (signal?.aborted) fail(signal.reason);
      else if (error) fail(Error(error));
      else ok(track);
    });
    w.on("message", (message) => {
      // The worker reports its FFmpeg processes so shutdown can end them.
      if (message?.child || message?.childExit) {
        trackWorkerChild(message);
        if (message.child) pids.add(message.child);
        else pids.delete(message.childExit);
        return;
      }
      finish(message);
    })
      .once("error", settle(fail))
      .once("exit", settle(() => fail(Error("Audio worker stopped"))));
  });
}
export function applyXml(t, meta) {
  if (!meta?.rekordbox) return t;
  const changed = new Set(t.edits || []);
  const out = { ...t, rekordbox: meta.rekordbox };
  for (const key of [
    "artist",
    "title",
    "album",
    "genre",
    "year",
    "notes",
    "rating",
  ])
    if (
      !changed.has(key) &&
      meta[key] !== undefined &&
      meta[key] !== "" &&
      !(key === "year" && meta[key] === "0")
    )
      out[key] = meta[key];
  if (meta.genre) out.estimatedGenre = false;
  if (!changed.has("bpm") && meta.bpm > 0 && meta.bpm <= 320) {
    out.bpm = meta.bpm;
    out.bpmSource = "Rekordbox";
  }
  if (!changed.has("key") && camelot(meta.key)) {
    out.key = camelot(meta.key);
    out.keySource = "Rekordbox";
  }
  if (!changed.has("cues")) out.cues = meta.rekordbox.marks;
  else if (digest(t.rekordbox?.marks ?? []) !== digest(meta.rekordbox.marks))
    out.cueConflict = true;
  return out;
}
export function saveSourceLists(lib, lists, known, snapshot, incomplete = false) {
  const prior = new Map(lib.lists().map((list) => [list.id, list]));
  const seen = new Map(),
    saved = [];
  for (const l of lists) {
    const name = [...(l.folders || []), l.name],
      number = l.occurrence ?? (seen.get(JSON.stringify(name)) || 0);
    seen.set(JSON.stringify(name), number + 1);
    const ids = l.paths.map((p) => known.get(pathKey(p))).filter(Boolean);
    if (!ids.length && l.paths.length) continue;
    const record = {
      id: "rb-" + digest(snapshot ? [snapshot, name, number] : [name, number]).slice(0, 24),
      name: l.name,
      folders: l.folders,
      kind: "playlist",
      origin: "rekordbox",
      snapshot,
      omitted: l.paths.length - ids.length,
      chapters: [{ name: "Tracks", ids, target: 0 }],
    };
    const previous = prior.get(record.id);
    if (!previous || (!previous.localEdits && !incomplete && !record.omitted)) lib.saveList(record);
    saved.push(record.id);
  }
  return saved;
}
export async function sync(
  lib,
  config,
  job,
  // Each job runs a worker and an FFmpeg with several filters. Leave a core for playback and the UI.
  concurrency = Math.max(1, Math.min(3, availableParallelism() - 1)),
  progress = () => {},
  signal,
) {
  const { files, summary, rb, aliases } = await inventory(
    config.root,
    config.xml,
  );
  const prior = new Map(
    lib.db
      .prepare("SELECT path,id FROM tracks WHERE path IS NOT NULL")
      .all()
      .map((t) => [pathKey(t.path), t.id]),
  );
  const known = new Map(),
    recent = [],
    entries = [...files.values()].sort((a, b) =>
      a.path.localeCompare(b.path, undefined, { numeric: true }),
    );
  Object.assign(job, {
    total: entries.length,
    done: 0,
    errors: [],
    added: 0,
    updated: 0,
  });
  const queue = entries.values();
  async function next() {
    for (const { path, meta, stamp, folder } of queue) {
      if (signal?.aborted) break;
      const key = pathKey(path),
        existing = prior.get(key);
      // Decode to a unique cover file. Concurrent imports can match the same placeholder.
      let id = existing || randomUUID();
      job.name = basename(path);
      try {
        const previous = existing ? lib.get(id) : null;
        const fresh =
          !previous ||
          previous.version !== 2 ||
          stamp.mtimeMs !== previous.stamp?.mtimeMs ||
          stamp.size !== previous.stamp?.size;
        let analysis;
        if (fresh)
          analysis = await decode({ path, meta, cover: lib.cover(id) }, signal);
        signal?.throwIfAborted();
        const t = existing ? lib.get(id) : null;
        let data = analysis || t;
        if (t && analysis) {
          for (const k of [
            "tags",
            "rating",
            "fav",
            "notes",
            "chosic",
            "edits",
            ...(t.edits || []),
          ])
            if (t[k] !== undefined) data[k] = t[k];
          for (const k of ["key", "bpm"])
            if (t.edits?.includes(k)) data[k + "Source"] = "Manual";
          if (t.rekordbox && !meta.rekordbox)
            data = applyXml(data, { ...t, rekordbox: t.rekordbox });
        }
        if (!analysis || t) data = applyXml(data, meta);
        let record = {
          ...data,
          ...(t?.sid && { sid: t.sid }),
          id,
          path,
          folder,
          stamp,
          sourceRoot: config.root,
          added: t?.added || Date.now(),
          seed: parseInt(id.slice(0, 6), 16),
        };
        if (!existing) {
          record = lib.importedTrack(record, stamp.size);
          id = record.id;
        }
        // A rescan of an unchanged collection should not rewrite every row.
        if (fresh || JSON.stringify(record) !== JSON.stringify(t)) lib.save(record);
        known.set(key, id);
        if (!existing) {
          recent.push(id);
          job.added++;
        } else if (fresh) job.updated++;
      } catch (e) {
        // The worker writes the cover before decoding. Drop it when a new track fails.
        if (!existing) rmSync(lib.cover(id), { force: true });
        job.errors.push(basename(path) + " — " + e.message.slice(0, 250));
      } finally {
        job.done++;
        if (job.done % 50 === 0 || job.done === job.total) progress(job);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, next));
  signal?.throwIfAborted();
  if (job.refresh && available()) {
    // Tracks can be removed while the scan runs. Skip them instead of failing the scan.
    const current = (id) => {
      try {
        return lib.get(id);
      } catch {
        return null;
      }
    };
    const toClassify = [...known.values()].filter((id) => {
      const t = current(id);
      return t && !t.ml;
    });
    if (toClassify.length) {
      Object.assign(job, {
        stage: "Audio tags",
        done: 0,
        total: toClassify.length,
      });
      for (const id of toClassify) {
        signal?.throwIfAborted();
        const track = current(id);
        if (!track) {
          job.done++;
          continue;
        }
        job.name = basename(track.path);
        try {
          const ml = await classify(track.path, track.duration);
          const latest = current(id);
          if (latest && !signal?.aborted) lib.save({ ...latest, ml });
        } catch (e) {
          job.errors.push(
            job.name + " — audio tags: " + e.message.slice(0, 140),
          );
        }
        job.done++;
      }
    }
  }
  signal?.throwIfAborted();
  lib.atomic(() => {
    for (const [old, live] of aliases)
      if (known.has(live)) known.set(old, known.get(live));
    const incomplete = !!(job.errors.length || summary.issues.length || summary.warnings.length);
    const lists = saveSourceLists(lib, rb.lists, known, undefined, incomplete);
    for (const l of lib.lists())
      if (
        l.origin === "rekordbox" &&
        !l.snapshot &&
        !l.localEdits &&
        !lists.includes(l.id) &&
        config.xml &&
        !incomplete
      )
        lib.db.prepare("DELETE FROM lists WHERE id=?").run(l.id);
    calibrateCollection(lib, config.root);
    if (recent.length) lib.setting("recent", recent);
    const missing = [...prior]
      .filter(
        ([p, id]) => p.startsWith(rootKeyPrefix(config.root)) && !files.has(p),
      )
      .map(([, id]) => id);
    lib.setting("collection", {
      ...summary,
      lists: lists.length,
      missing,
      errors: capped(job.errors),
      warnings: capped(summary.warnings),
    });
  });
  return {
    ...summary,
    imported: [...files.keys()].filter((key) => known.has(key)).length,
  };
}
