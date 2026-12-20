import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { join, basename, extname, isAbsolute, win32 } from "node:path";
import {
  mkdirSync,
  existsSync,
  renameSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { stat, readdir, readFile } from "node:fs/promises";
import { demo, render } from "./demo.mjs";
import { parseLibrary, audioFile, manifest, serialize, trackPathKey } from "./formats.mjs";
import { appearance } from "../src/appearance.mjs";
import { keys, clamp, camelot } from "../src/music.mjs";
import { applyXml, decode, saveSourceLists, sync } from "./source.mjs";
import { classify, available } from "../ml/tagger.mjs";
import { validateTransition } from "./transition.mjs";
import { audioProfileVersion } from "./spectrum.mjs";
const uid = () => randomUUID();
const needsProfile = (t) =>
  t.path && !t.demo && t.audioProfile?.version !== audioProfileVersion;
function catalogReference({ link, bpm, key, genre, length }) {
  const url = URL.parse(typeof link === "string" ? link.trim() : "");
  let id;
  if (
    url?.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password
  ) {
    if (
      ["www.chosic.com", "chosic.com"].includes(url.hostname) &&
      ["/music-genre-finder/", "/music-genre-finder"].includes(url.pathname)
    )
      id = url.searchParams.get("track");
    else if (url.hostname === "open.spotify.com")
      id = /^\/(?:intl-[a-z]{2}\/)?track\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  }
  if (!/^[A-Za-z0-9]{22}$/.test(id || ""))
    throw Error(
      "Paste the Chosic or Spotify link for the exact track release.",
    );
  const record = { id };
  if (bpm) {
    const value = Number(bpm);
    if (
      !/^\d+(?:\.\d+)?$/.test(String(bpm).trim()) ||
      value < 20 ||
      value > 350
    )
      throw Error("Enter a catalog tempo between 20 and 350 BPM.");
    record.bpm = value;
  }
  if (key) {
    record.key = camelot(key);
    if (!record.key)
      throw Error("Enter a musical key or Camelot code (e.g. 10B).");
  }
  if (typeof genre === "string" && genre.trim())
    record.genre = genre.trim().slice(0, 300);
  if (length) {
    const parts = /^(\d{1,3}):([0-5]\d)$/.exec(String(length).trim());
    if (!parts || (!Number(parts[1]) && !Number(parts[2])))
      throw Error("Enter catalog length as minutes:seconds (e.g. 5:20).");
    record.duration = 60 * Number(parts[1]) + Number(parts[2]);
  }
  return record;
}
// Compact overview for the browser. Keep the original waveform on disk.
function summary(t) {
  if (needsProfile(t)) t.audioProfilePending = true;
  if (t.wave?.length) {
    const bins = Buffer.alloc(96);
    for (let i = 0; i < bins.length; i++) {
      const start = Math.floor((i * t.wave.length) / bins.length);
      const stop = Math.floor(((i + 1) * t.wave.length) / bins.length);
      let amplitude = 0;
      for (let j = start; j < stop; j++) amplitude += t.wave[j] ** 2;
      bins[i] = Math.round(Math.sqrt(amplitude / Math.max(1, stop - start)));
    }
    t.overview = bins.toString("base64");
  }
  delete t.wave;
  return t;
}
export class Library {
  constructor(dir) {
    this.dir = dir;
    for (const sub of ["covers", "audio", "samples", "backups"])
      mkdirSync(join(dir, sub), { recursive: true });
    this.db = new DatabaseSync(join(dir, "library.sqlite"));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS tracks(id TEXT PRIMARY KEY,path TEXT UNIQUE, data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS lists(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT);
 PRAGMA user_version=1;`);
    if (!this.setting("initialized"))
      this.atomic(() => {
        const { tracks, lists } = demo();
        tracks.forEach((t) => this.save(t));
        lists.forEach((l) => this.saveList(l));
        this.setting("initialized", true);
        this.setting("setupPending", true);
      });
    this.pending = new Map();
    this.job = { busy: false };
  }
  atomic(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  setting(k, value) {
    if (value !== undefined)
      this.db
        .prepare("INSERT OR REPLACE INTO settings VALUES(?,?)")
        .run(k, JSON.stringify(value));
    return JSON.parse(
      this.db.prepare("SELECT v FROM settings WHERE k=?").get(k)?.v || "null",
    );
  }
  get(id) {
    const row = this.db.prepare("SELECT * FROM tracks WHERE id=?").get(id);
    if (!row) throw Error("Track is unavailable");
    return { ...JSON.parse(row.data), path: row.path };
  }
  save({ path, ...t }) {
    this.db
      .prepare(
        "INSERT INTO tracks VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      )
      .run(t.id, path ?? null, JSON.stringify(t));
  }
  saveList(list) {
    this.db
      .prepare(
        "INSERT INTO lists VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      )
      .run(list.id, JSON.stringify(list));
  }
  lists() {
    return this.db
      .prepare("SELECT data FROM lists ORDER BY rowid")
      .all()
      .map((row) => JSON.parse(row.data));
  }
  library() {
    const visible = this.setting("samples") ?? true;
    const lists = this.lists().filter((l) => visible || !l.demo);
    // Retain samples referenced by custom sets, even when the starter library is hidden.
    const retained = new Set(
      lists.flatMap((l) => l.chapters.flatMap((c) => c.ids)),
    );
    const tracks = [];
    let pendingProfiles = 0;
    for (const row of this.db
      .prepare("SELECT data,path FROM tracks ORDER BY rowid")
      .iterate()) {
      const t = { ...JSON.parse(row.data), path: row.path };
      if (needsProfile(t)) pendingProfiles++;
      if (visible || !t.demo || retained.has(t.id))
        tracks.push(summary(t));
    }
    return {
      tracks,
      pendingProfiles,
      lists,
      samples: visible,
      recent: this.setting("recent") || [],
      dir: this.dir,
      collection: this.setting("collection"),
      appearance: appearance(this.setting("appearance")),
      layout: this.setting("layout") || "list",
      setupPending: this.setting("setupPending") === true,
      mixes: this.setting("mixes") || {},
    };
  }
  edit({ ids, patch }) {
    return this.atomic(() =>
      ids.map((id) => {
        const t = this.get(id);
        const oldGenre = t.genre;
        const previousBpm = t.bpm;
        t.edits ||= [];
        const recordEdit = (key) => {
          if (
            JSON.stringify(t[key]) !== JSON.stringify(patch[key]) &&
            !t.edits.includes(key)
          )
            t.edits.push(key);
        };
        for (const key of [
          "title",
          "artist",
          "notes",
          "mood",
          "genre",
          "album",
          "energy",
          "dance",
          "bpm",
          "key",
          "rating",
          "cues",
        ]) {
          if (key in patch) recordEdit(key);
        }
        for (const k of ["title", "artist", "notes", "mood", "genre", "album"])
          if (typeof patch[k] === "string")
            t[k] = patch[k].trim().slice(0, 4000);
        if (!t.title) throw Error("Enter a title");
        if (patch.genre !== undefined && patch.genre !== oldGenre)
          t.estimatedGenre = false;
        for (const k of ["energy", "dance", "bpm", "rating"])
          if (Number.isFinite(patch[k]))
            t[k] = clamp(
              patch[k],
              k === "energy" || k === "dance" ? 1 : 0,
              k === "bpm" ? 320 : k === "rating" ? 5 : 10,
            );
        if (patch.key === "" || keys.includes(patch.key)) {
          if (t.key !== patch.key) t.keySource = "Manual";
          t.key = patch.key;
        }
        if (t.edits.includes("energy")) t.energySource = "Manual";
        if (patch.bpm !== undefined && t.bpm !== previousBpm)
          t.bpmSource = "Manual";
        if (typeof patch.fav === "boolean") t.fav = patch.fav;
        if (Array.isArray(patch.tags))
          t.tags = patch.tags.map(String).filter(Boolean);
        if (Array.isArray(patch.cues))
          t.cues = patch.cues
            .filter(
              (c) =>
                Number.isFinite(c.time) && c.time >= 0 && c.time < t.duration,
            )
            .map((c) => ({ ...c, name: String(c.name), time: c.time }))
            .sort((a, b) => a.time - b.time);
        if (patch.chosic === null) delete t.chosic;
        else if (patch.chosic && typeof patch.chosic === "object")
          t.chosic = catalogReference(patch.chosic);
        this.save(t);
        return summary(t);
      }),
    );
  }
  saveMix({ from, to, options }) {
    const key = JSON.stringify([from, to]);
    if (options !== null)
      validateTransition(this.get(from), this.get(to), options);
    const mixes = this.setting("mixes") || {};
    if (options === null) delete mixes[key];
    else mixes[key] = options;
    return this.setting("mixes", mixes);
  }
  mutate({ action, list, id, ids, value }) {
    this.atomic(() => {
      if (action === "samples") this.setting("samples", !!value);
      else if (action === "complete-setup") this.setting("setupPending", false);
      else if (action === "appearance")
        this.setting("appearance", appearance(value));
      else if (action === "layout" && ["list", "dense", "grid"].includes(value))
        this.setting("layout", value);
      else if (action === "save") {
        if (!list.name.trim() || !list.chapters.length)
          throw Error("Enter a name and at least one chapter");
        const valid = new Set(
          this.db
            .prepare("SELECT id FROM tracks")
            .all()
            .map((r) => r.id),
        );
        for (const c of list.chapters)
          c.ids = c.ids.filter((x) => valid.has(x));
        if (list.origin === "rekordbox") list.localEdits = true;
        this.saveList(list);
      } else if (action === "delete")
        this.db.prepare("DELETE FROM lists WHERE id=?").run(id);
      else if (action === "remove") {
        const removed = new Set(ids);
        const mixes = this.setting("mixes") || {};
        for (const key of Object.keys(mixes))
          if (JSON.parse(key).some((id) => removed.has(id))) delete mixes[key];
        this.setting("mixes", mixes);
        for (const id of removed)
          this.db.prepare("DELETE FROM tracks WHERE id=?").run(id);
        for (const l of this.lists()) {
          for (const c of l.chapters)
            c.ids = c.ids.filter((x) => !removed.has(x));
          this.saveList(l);
        }
      } else throw Error("Unknown operation");
    });
  }
  refreshCollection() {
    const collection = this.setting("collection");
    if (!collection?.root) throw Error("Set up the linked collection first.");
    if (this.job.busy) throw Error("Wait for the active import to finish.");
    const job = (this.job = {
      busy: true,
      refresh: true,
      name: "Scanning folder",
      added: 0,
      total: 0,
      done: 0,
      errors: [],
    });
    void sync(this, collection, job)
      .catch((error) => job.errors.push(error.message))
      .finally(() => (job.busy = false));
    return job;
  }
  backfillProfiles(id) {
    if (this.job.busy)
      throw Error("Wait for the active library job to finish.");
    const ids =
      id === undefined
        ? this.db
            .prepare(
              `SELECT id FROM tracks WHERE path IS NOT NULL
          AND json_extract(data, '$.demo') IS NOT 1
          AND json_extract(data, '$.audioProfile.version') IS NOT ? ORDER BY rowid`,
            )
            .all(audioProfileVersion)
        : [this.get(id)].filter(needsProfile);
    const job = (this.job = {
      busy: !!ids.length,
      kind: "profiles",
      stage: "Measuring audio",
      name: "",
      total: ids.length,
      done: 0,
      updated: 0,
      added: 0,
      errors: [],
    });
    void (async () => {
      for (const { id } of ids) {
        try {
          const track = this.get(id);
          job.name = track.title;
          if (!existsSync(track.path)) throw Error("Audio file unavailable");
          const { audioProfile } = await decode({ path: track.path });
          this.save({ ...this.get(id), audioProfile });
          job.updated++;
        } catch (error) {
          job.errors.push(job.name + " — " + error.message.slice(0, 200));
        } finally {
          job.done++;
        }
      }
      job.busy = false;
    })();
    return job;
  }
  snapshot() {
    const dest = join(
      this.dir,
      "backups",
      new Date().toISOString().replaceAll(":", "-") + ".sqlite",
    );
    this.db.prepare("VACUUM INTO ?").run(dest);
    return dest;
  }
  async prepare(files) {
    const tracks = new Map(),
      manifests = [],
      lists = [],
      errors = [];
    let relinked = 0;
    const visit = async ({ path, filename, role }) => {
      try {
        if (role === "xml" && extname(path).toLowerCase() !== ".xml")
          throw Error("Select a Rekordbox collection XML file.");
        const info = await stat(path);
        if (info.isDirectory()) {
          for (const entry of await readdir(path, { withFileTypes: true }))
            if (
              !entry.name.startsWith(".") &&
              !entry.isSymbolicLink() &&
              (entry.isDirectory() ||
                audioFile.test(entry.name) ||
                (!role && manifest.test(entry.name)))
            )
              await visit({ path: join(path, entry.name), role });
        } else if (audioFile.test(path)) {
          tracks.set(trackPathKey(path), {
            path, size: info.size, meta: { filename }, present: true,
          });
        } else if (role !== "music" && manifest.test(path)) {
          if (info.size > 128 * 1024 * 1024)
            throw Error("Library file exceeds 128 MB");
          manifests.push({ path, filename, role });
        }
      } catch (e) {
        errors.push(basename(path) + ": " + e.message);
      }
    };
    for (const file of files) await visit(file);
    const byIdentity = new Map();
    const identity = (name, size) =>
      JSON.stringify([name.normalize("NFC").toLowerCase(), size]);
    for (const entry of manifests.length ? tracks.values() : []) {
      const key = identity(entry.meta.filename || basename(entry.path), entry.size);
      // A null value means more than one file has this name and size.
      byIdentity.set(key, byIdentity.has(key) ? null : entry.path);
    }
    for (const { path, filename, role } of manifests) {
      try {
        const lib = parseLibrary(path, await readFile(path));
        const rekordbox = lib.format === "rekordbox";
        if (role === "xml" && !rekordbox)
          throw Error("Select a Rekordbox collection XML file.");
        errors.push(...(lib.warnings || []));
        const remapped = new Map(),
          found = new Set(),
          moved = [];
        for (const [p, meta] of lib.tracks) {
          const key = trackPathKey(p);
          const entry = tracks.get(key);
          const present = entry?.present ??
            (isAbsolute(p) && await stat(p).then((s) => s.isFile(), () => false));
          if (!present && rekordbox) {
            moved.push([p, meta]);
            continue;
          }
          if (present) found.add(key);
          tracks.set(key, {
            path: entry?.path || p,
            present,
            meta: { ...entry?.meta, ...meta },
          });
        }
        for (const [p, meta] of moved) {
          const key = trackPathKey(p);
          const local = byIdentity.get(identity(win32.basename(p), Number(meta.rekordbox.attributes.Size)));
          if (local) {
            const match = trackPathKey(local);
            remapped.set(key, match);
            relinked++;
            if (!found.has(match)) {
              const entry = tracks.get(match);
              entry.meta = { ...entry.meta, ...meta };
              found.add(match);
            }
          } else if (!tracks.has(key)) tracks.set(key, { path: p, meta, present: false });
        }
        const snapshot = rekordbox ? trackPathKey(filename || path) : undefined;
        const occurrences = new Map();
        for (const list of lib.lists) {
          const name = filename && list.name === basename(path, extname(path))
            ? basename(filename, extname(filename))
            : list.name;
          const key = JSON.stringify([list.folders, name]);
          const occurrence = occurrences.get(key) || 0;
          occurrences.set(key, occurrence + 1);
          lists.push({
            ...list,
            name,
            snapshot,
            occurrence,
            paths: list.paths.map((p) => remapped.get(trackPathKey(p)) || trackPathKey(p)),
          });
        }
      } catch (e) {
        errors.push((filename || basename(path)) + ": " + e.message);
      }
    }
    const entries = [];
    const known = new Map(
      this.db.prepare("SELECT path,id FROM tracks WHERE path IS NOT NULL").all()
        .map(({ path, id }) => [trackPathKey(path), id]),
    );
    for (const [key, { path, meta, present }] of tracks) {
      entries.push({ path, meta, old: known.get(key), missing: !present });
    }
    const token = uid();
    this.pending.set(token, { entries, lists });
    if (this.pending.size > 5)
      this.pending.delete(this.pending.keys().next().value);
    return {
      token,
      entries: entries.map(({ path, meta, old, missing }) => ({
        path,
        name: meta.title || meta.filename || basename(path),
        old,
        missing,
      })),
      lists: lists.map((l) => l.name),
      relinked,
      errors,
    };
  }
  start({ token, selection, playlists, setup }) {
    const batch = this.pending.get(token);
    if (!batch || this.job.busy)
      throw Error("Import unavailable. Check the active import.");
    const entries = selection
      .map((i) => batch.entries[i])
      .filter((t) => t && !t.missing);
    if (!entries.length) throw Error("Select tracks to import.");
    this.pending.delete(token);
    const job = (this.job = {
      busy: true,
      total: entries.length,
      done: 0,
      added: 0,
      errors: [],
      name: "",
      setup: setup === true && this.setting("setupPending") === true,
    });
    this.run(
      job,
      entries,
      playlists.map((i) => batch.lists[i]).filter(Boolean),
    )
      .catch((e) => job.errors.push(e.message))
      .finally(() => (job.busy = false));
  }
  async run(job, entries, lists) {
    const known = new Map(),
      recent = [];
    const prior = new Map(
      this.db.prepare("SELECT path,id FROM tracks WHERE path IS NOT NULL").all()
        .map(({ path, id }) => [trackPathKey(path), id]),
    );
    for (const { path, meta } of entries) {
      const key = trackPathKey(path);
      const old = known.get(key) || prior.get(key);
      job.name = meta.filename || basename(path);
      try {
        if (old) {
          if (meta.rekordbox) this.save(applyXml(this.get(old), meta));
          known.set(key, old);
          continue;
        }
        const id = uid();
        const result = await decode({
          path,
          meta,
          filename: meta.filename,
          cover: this.cover(id),
        });
        if (available()) {
          try {
            result.ml = await classify(path, result.duration);
          } catch (e) {
            job.errors.push(
              job.name + " — audio tags: " + e.message.slice(0, 140),
            );
          }
        }
        this.atomic(() => {
          this.save({
            ...result,
            id,
            path,
            added: Date.now(),
            seed: parseInt(id.slice(0, 6), 16),
          });
          if (this.setting("samples") === null) this.setting("samples", false);
        });
        known.set(key, id);
        recent.push(id);
        job.added++;
      } catch (e) {
        job.errors.push(job.name + " — " + e.message.slice(0, 200));
      } finally {
        job.done++;
      }
    }
    this.atomic(() => {
      if (recent.length) this.setting("recent", recent);
      const importedSnapshots = new Map();
      for (const l of lists) {
        const { snapshot } = l;
        if (snapshot) {
          const group = importedSnapshots.get(snapshot) || [];
          group.push(l);
          importedSnapshots.set(snapshot, group);
          continue;
        }
        const ids = l.paths.map((p) => known.get(p)).filter(Boolean);
        if (ids.length)
          this.saveList({
            id: uid(),
            name: l.name,
            folders: l.folders,
            kind: "playlist",
            chapters: [{ name: "Tracks", ids, target: 0 }],
          });
      }
      for (const [snapshot, group] of importedSnapshots)
        saveSourceLists(this, group, known, snapshot);
      if (job.setup && known.size && !job.errors.length)
        this.setting("setupPending", false);
    });
  }
  cover(id) {
    return join(this.dir, "covers", id + ".jpg");
  }
  source(t) {
    if (!t.demo) return t.path;
    const path = join(this.dir, "samples", t.id + ".wav");
    if (!existsSync(path)) writeFileSync(path, render(t));
    return path;
  }
  export({ ids, name, type, listId }) {
    const tracks = ids.map((id) => this.get(id));
    if (type !== "csv")
      for (const t of tracks) {
        t.path = this.source(t);
        if (!existsSync(t.path)) throw Error("Missing audio for " + t.title);
      }
    const list = type === "xml" && this.lists().find((l) => l.id === listId);
    if (list?.kind === "set") {
      const paths = new Map(tracks.map((t) => [t.id, t.path]));
      const lists = list.chapters.map((ch) => ({
        name: ch.name,
        folders: [name],
        paths: ch.ids.map((id) => paths.get(id)).filter(Boolean),
      }));
      return serialize(name, tracks, type, lists);
    }
    return serialize(name, tracks, type);
  }
  async upload(stream, filename) {
    if (!audioFile.test(filename) && !manifest.test(filename))
      throw Error("Unsupported file");
    const ext = extname(filename).toLowerCase(),
      temp = join(this.dir, "audio", uid() + ".part");
    const hash = createHash("sha256");
    const { pipeline } = await import("node:stream/promises");
    const { createWriteStream } = await import("node:fs");
    stream.on("data", (chunk) => hash.update(chunk));
    try {
      await pipeline(stream, createWriteStream(temp));
      const path = join(this.dir, "audio", hash.digest("hex") + ext);
      if (existsSync(path)) unlinkSync(temp);
      else renameSync(temp, path);
      return { path, filename };
    } catch (e) {
      if (existsSync(temp)) unlinkSync(temp);
      throw e;
    }
  }
}
