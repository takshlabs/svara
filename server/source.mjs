import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative, basename, dirname, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { audioFile, parseLibrary, trackPathKey as pathKey } from "./formats.mjs";
import { camelot } from "../src/music.mjs";
import { calibrateCollection } from "./energy.mjs";
import { classify, available } from "../ml/tagger.mjs";
const digest = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
export async function inventory(root, xml) {
  const files = new Map(),
    issues = [],
    aliases = new Map(),
    identity = new Map();
  async function visit(dir) {
    for (const ent of await readdir(dir, { withFileTypes: true })) {
      if (ent.name.startsWith(".") || ent.isSymbolicLink()) continue;
      const path = join(dir, ent.name);
      if (ent.isDirectory()) await visit(path);
      else if (ent.isFile() && audioFile.test(path)) {
        const { size, mtimeMs } = await stat(path);
        if (files.has(pathKey(path)))
          throw Error(
            "Two file paths have the same Unicode spelling. Review " + path,
          );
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
    ? parseLibrary(xml, await readFile(xml))
    : { tracks: new Map(), lists: [] };
  let matched = 0,
    external = 0,
    aliasCueDifferences = 0;
  for (const [path, meta] of rb.tracks) {
    const row = files.get(pathKey(path));
    if (row) {
      row.meta = meta;
      matched++;
    } else if (pathKey(path).startsWith(pathKey(root) + sep)) {
      const candidates = identity.get(
        digest([
          pathKey(basename(path)),
          Number(meta.rekordbox?.attributes.Size),
        ]),
      );
      if (
        candidates?.length === 1 &&
        rb.tracks.has(pathKey(candidates[0].path))
      ) {
        const live = candidates[0].path;
        aliases.set(pathKey(path), pathKey(live));
        if (
          digest(meta.rekordbox.marks) !==
          digest(rb.tracks.get(pathKey(live)).rekordbox.marks)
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
export function decode(data) {
  return new Promise((ok, fail) => {
    const w = new Worker(new URL("./analyze.mjs", import.meta.url), {
      workerData: data,
    });
    w.once("message", ok)
      .once("error", fail)
      .once("exit", () => fail(Error("Audio worker stopped")));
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
export function saveSourceLists(lib, lists, known, snapshot) {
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
    if (!prior.get(record.id)?.localEdits) lib.saveList(record);
    saved.push(record.id);
  }
  return saved;
}
export async function sync(
  lib,
  config,
  job,
  concurrency = 3,
  progress = () => {},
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
      const key = pathKey(path),
        existing = prior.get(key),
        id = existing || randomUUID();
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
          analysis = await decode({ path, meta, cover: lib.cover(id) });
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
        lib.save({
          ...data,
          id,
          path,
          folder,
          stamp,
          sourceRoot: config.root,
          added: t?.added || Date.now(),
          seed: parseInt(id.slice(0, 6), 16),
        });
        known.set(key, id);
        if (!existing) {
          recent.push(id);
          job.added++;
        } else if (fresh) job.updated++;
      } catch (e) {
        job.errors.push(basename(path) + " — " + e.message.slice(0, 250));
      } finally {
        job.done++;
        if (job.done % 50 === 0 || job.done === job.total) progress(job);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, next));
  if (job.refresh && available()) {
    const toClassify = [...known.values()].filter((id) => !lib.get(id).ml);
    if (toClassify.length) {
      Object.assign(job, {
        stage: "Audio tags",
        done: 0,
        total: toClassify.length,
      });
      for (const id of toClassify) {
        const track = lib.get(id);
        job.name = basename(track.path);
        try {
          const ml = await classify(track.path, track.duration);
          lib.save({ ...lib.get(id), ml });
        } catch (e) {
          job.errors.push(
            job.name + " — audio tags: " + e.message.slice(0, 140),
          );
        }
        job.done++;
      }
    }
  }
  lib.atomic(() => {
    for (const [old, live] of aliases)
      if (known.has(live)) known.set(old, known.get(live));
    const lists = saveSourceLists(lib, rb.lists, known);
    for (const l of lib.lists())
      if (
        l.origin === "rekordbox" &&
        !l.snapshot &&
        !l.localEdits &&
        !lists.includes(l.id) &&
        config.xml &&
        !job.errors.length
      )
        lib.db.prepare("DELETE FROM lists WHERE id=?").run(l.id);
    calibrateCollection(lib, config.root);
    if (recent.length) lib.setting("recent", recent);
    if (known.size) lib.setting("samples", false);
    const missing = [...prior]
      .filter(
        ([p, id]) => p.startsWith(pathKey(config.root) + sep) && !files.has(p),
      )
      .map(([, id]) => id);
    lib.setting("collection", {
      ...summary,
      lists: lists.length,
      missing,
      errors: job.errors,
    });
  });
  return {
    ...summary,
    imported: [...files.keys()].filter((key) => known.has(key)).length,
  };
}
