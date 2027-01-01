import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { setImmediate, setTimeout as delay } from "node:timers/promises";
import { join, basename, extname, win32 } from "node:path";
import {
  mkdirSync,
  existsSync,
  renameSync,
  writeFileSync,
  unlinkSync,
  statSync,
  readdirSync,
  copyFileSync,
  rmSync,
  createWriteStream,
} from "node:fs";
import { stat, readdir, readFile } from "node:fs/promises";
import { render } from "./demo.mjs";
import { DETAIL_RATE, detailCache, measureFile, measureSamples, readWav } from "./detail-wave.mjs";
import {
  audioFile,
  manifest,
  serialize,
  trackPathKey,
  rootKeyPrefix,
  nativePath,
} from "./formats.mjs";
import { readLibrary } from "./parse-library.mjs";
import { formats, run as runProcess } from "./processes.mjs";
import { appearance } from "../src/appearance.mjs";
import { keys, clamp, camelot } from "../src/music.mjs";
import { applyXml, decode, saveSourceLists, sync } from "./source.mjs";
import { classify, available } from "../ml/tagger.mjs";
import {
  available as soundAvailable,
  soundVector,
} from "../ml/clap.mjs";
import { fileSize, TRACK_FIELDS } from "../src/portable.mjs";
import { normalizeCues } from "../src/cue-standards.mjs";
import { normalizeGrid } from "../src/beatgrid.mjs";
import { computeSid } from "./sid.mjs";
import { alikeCandidates, pairsFrom, songKey } from "../src/copies.mjs";
import { encodeVector, soundModel, trackVector } from "../src/sound.mjs";
import { cleanFlow, remove as removePlaces, withFlow } from "../src/flow.mjs";
import { validateTransition } from "./transition.mjs";
import { audioProfileVersion } from "./spectrum.mjs";
const uid = () => randomUUID();
const sourceId = (path) => createHash("sha256").update(trackPathKey(path)).digest("hex");
const audioStamp = (info) => info?.isFile() && info.size > 0 ? JSON.stringify([info.size, info.mtimeMs, info.ctimeMs]) : null;
const needsProfile = (t) =>
  t.path && !t.demo && t.audioProfile?.version !== audioProfileVersion;
const hasSound = (t) => t.sound?.model === soundModel;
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
function estimatedBitrate(bytes, duration) {
  if (Number.isFinite(bytes) && bytes > 0 && Number.isFinite(duration) && duration > 0) {
    const bitrate = Math.round(bytes * 8 / (duration * 1000));
    if (bitrate > 0) return { bitrate, bitrateEstimated: true };
  }
  return {};
}
// Compact overview for the browser. Keep the original waveform on disk.
function summary(t) {
  if (t.away) {
    t.tags ??= [];
    t.cues ??= [];
    t.artist ??= "";
    t.genre ??= "";
    t.duration ??= 0;
  }
  if (!(t.bitrate > 0)) {
    const imported = Number(t.rekordbox?.attributes?.BitRate);
    if (Number.isFinite(imported) && imported > 0) t.bitrate = Math.round(imported);
    else Object.assign(t, estimatedBitrate(fileSize(t), t.duration));
  }
  if (needsProfile(t)) t.audioProfilePending = true;
  // Sound vectors load separately (soundVectors()), only when Learned needs them.
  delete t.sound;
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
  t.rgbOverview = t.waveColors?.overview;
  delete t.waveColors;
  delete t.wave;
  return t;
}
const manualSource = {
  bpm: "bpmSource", bpmSource: "bpmSource",
  key: "keySource", keySource: "keySource",
  energy: "energySource", energySource: "energySource", dance: "energySource",
};

function applyFields(track, fields, previous = {}) {
  for (const key of TRACK_FIELDS) {
    const source = manualSource[key];
    if (track.path && source && fields[source] !== "Manual") continue;
    if (Object.hasOwn(fields, key)) track[key] = fields[key];
    else if (Object.hasOwn(previous, key)) delete track[key];
  }
  // A peer's grid passes the same checks as a local edit.
  if (Object.hasOwn(track, "beatGrid")) {
    const grid = normalizeGrid(track.beatGrid);
    if (grid) track.beatGrid = grid;
    else delete track.beatGrid;
  }
  if (track.away && fields.hints)
    track.hints = { name: fields.hints.name, size: fields.hints.size };
  return track;
}

// Each entry upgrades the schema by one version. Never edit a shipped migration; append a new one.
const migrations = [
  `CREATE TABLE IF NOT EXISTS tracks(id TEXT PRIMARY KEY,path TEXT UNIQUE, data TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS lists(id TEXT PRIMARY KEY,data TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT);`,
  `CREATE TABLE IF NOT EXISTS sync_state(
    kind TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, hash TEXT NOT NULL,
    base TEXT, PRIMARY KEY(kind,id));`,
];
export const schemaVersion = migrations.length;
const keptBackups = 10;
const managedCopy = /^[a-f0-9]{64}\.[a-z0-9]+$/i;
const snapshotName = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\.sqlite$/;
const damaged = (error) =>
  /SQLITE_(CORRUPT|NOTADB)|malformed|not a database/i.test(
    `${error?.code} ${error?.errcode} ${error?.message}`,
  );

function migrate(db) {
  // WAL keeps readers working during writes. NORMAL sync is durable across app crashes in WAL mode.
  db.exec(
    "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY;",
  );
  const { user_version: version } = db.prepare("PRAGMA user_version").get();
  if (version > schemaVersion) {
    db.close();
    throw Error(
      `This library was saved by a newer version of Svara (schema ${version}). Update Svara to open it.`,
    );
  }
  for (let v = version; v < schemaVersion; v++) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migrations[v]);
      db.exec(`PRAGMA user_version=${v + 1}`);
      db.exec("COMMIT");
    } catch (error) {
      // isTransaction needs Node 22.16. SQLite may already have rolled back after an I/O error.
      try {
        db.exec("ROLLBACK");
      } catch {}
      throw error;
    }
  }
  return db;
}

// Windows keeps a file locked while any handle is open, so close a database that failed to open.
function openFile(file) {
  const db = new DatabaseSync(file);
  try {
    return migrate(db);
  } catch (error) {
    try {
      db.close();
    } catch {}
    throw error;
  }
}

function usableSnapshot(path) {
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    db.exec("PRAGMA trusted_schema=OFF");
    if (db.prepare("PRAGMA quick_check(1)").get().quick_check !== "ok") return false;
    db.prepare("SELECT id,path,data FROM tracks LIMIT 0").get();
    db.prepare("SELECT id,data FROM lists LIMIT 0").get();
    return db.prepare("SELECT v FROM settings WHERE k='initialized'").get()?.v === "true";
  } catch (error) {
    if (!damaged(error) && !/no such (table|column)/i.test(error.message)) throw error;
    return false;
  } finally {
    db?.close();
  }
}

// Keep the damaged file and recover from the newest usable snapshot.
function openDatabase(dir) {
  const file = join(dir, "library.sqlite");
  try {
    return openFile(file);
  } catch (error) {
    if (!damaged(error)) throw error;
    const stamp = new Date().toISOString().replaceAll(":", "-");
    for (const suffix of ["", "-wal", "-shm"])
      if (existsSync(file + suffix))
        renameSync(file + suffix, join(dir, `library.damaged-${stamp}.sqlite${suffix}`));
    const backups = join(dir, "backups");
    const latest = readdirSync(backups).filter((name) => snapshotName.test(name)).sort().reverse()
      .find((name) => usableSnapshot(join(backups, name)));
    if (latest) copyFileSync(join(backups, latest), file);
    console.error(
      `The library database was damaged and was moved aside. ${latest ? "Restored backup " + latest : "Started a new library"}.`,
    );
    const db = openFile(file);
    db.prepare("INSERT OR REPLACE INTO settings VALUES('recovery',?)")
      .run(JSON.stringify({ backup: latest || null }));
    return db;
  }
}

// One unreadable row must not hide the rest of the library.
function parseRow(text, what) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object") return value;
  } catch {}
  console.error("Skipped an unreadable " + what);
  return null;
}

const text = (value, limit = 300) =>
  typeof value === "string" ? value.trim().slice(0, limit) : "";
// Lists come from the page. Validate the shape, drop unknown tracks, and keep server-owned fields.
function cleanList(list, stored, valid) {
  if (!list || typeof list !== "object" || Array.isArray(list))
    throw Error("Invalid playlist");
  if (typeof list.id !== "string" || !list.id || list.id.length > 100)
    throw Error("Invalid playlist");
  const name = text(list.name);
  if (!name || !Array.isArray(list.chapters) || !list.chapters.length)
    throw Error("Enter a name and at least one chapter");
  if (list.chapters.length > 500) throw Error("A list can have up to 500 chapters");
  const record = {
    ...list,
    name,
    kind: list.kind === "set" ? "set" : "playlist",
    folders: Array.isArray(list.folders)
      ? list.folders.slice(0, 50).map((f) => text(f)).filter(Boolean)
      : [],
    chapters: list.chapters.map((c) => {
      if (!c || typeof c !== "object") throw Error("Invalid chapter");
      return {
        ...c,
        name: text(c.name) || "Tracks",
        ids: Array.isArray(c.ids)
          ? c.ids.filter((x) => typeof x === "string" && valid.has(x))
          : [],
        target: Number.isFinite(c.target) ? c.target : 0,
      };
    }),
  };
  for (const key of ["origin", "snapshot", "occurrence", "demo", "localEdits"]) {
    if (stored && key in stored) record[key] = stored[key];
    else delete record[key];
  }
  if (list.flow == null) {
    delete record.flow;
    return record;
  }
  return withFlow(record, cleanFlow(list.flow, valid));
}

function selectedItems(items, indexes) {
  if (!Array.isArray(indexes) || indexes.length > items.length ||
      indexes.some((index) => !Number.isInteger(index) || index < 0 || index >= items.length) ||
      new Set(indexes).size !== indexes.length)
    throw Error("Invalid import selection. Review the files again.");
  return indexes.map((index) => items[index]);
}

export async function writeUpload(path, streams, signal) {
  const output = createWriteStream(path, { flags: "wx" });
  const closed = new Promise((resolve) => output.once("close", resolve));
  try {
    await pipeline([...streams, output], { signal });
  } finally {
    output.destroy();
    await closed;
  }
}

export class Library {
  constructor(dir) {
    this.dir = dir;
    for (const sub of ["covers", "audio", "samples", "backups"])
      mkdirSync(join(dir, sub), { recursive: true });
    this.details = detailCache(dir);
    this.db = openDatabase(dir);
    if (!this.setting("initialized"))
      this.atomic(() => {
        this.setting("initialized", true);
        this.setting("setupPending", true);
      });
    this.pending = new Map();
    const progress = this.setting("importProgress");
    this.job = progress
      ? { ...progress, kind: "import", busy: false, paused: true }
      : { busy: false };
    try {
      this.sweep();
    } catch (error) {
      console.error("Cleanup skipped: " + error.message);
    }
    this.autoSnapshot();
  }
  // Damage recovery in openDatabase restores from these snapshots, so keep a recent one without user action.
  autoSnapshot(maxAge = 24 * 3600e3) {
    try {
      const newest = readdirSync(join(this.dir, "backups"))
        .filter((name) => snapshotName.test(name))
        .sort()
        .at(-1);
      const taken = newest
        ? Date.parse(newest.slice(0, -".sqlite".length).replace(/T(\d\d)-(\d\d)-(\d\d)/, "T$1:$2:$3"))
        : NaN;
      if (Date.now() - taken < maxAge) return;
      if (!this.db.prepare("SELECT 1 FROM tracks LIMIT 1").get()) return;
      this.snapshot();
    } catch (error) {
      console.error("Backup skipped: " + error.message);
    }
  }
  atomic(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      // SQLite can roll back by itself after I/O errors. Keep the original error.
      // isTransaction needs Node 22.16, and the shells accept 22.13.
      try {
        this.db.exec("ROLLBACK");
      } catch {}
      throw e;
    }
  }
  setting(k, value) {
    if (value !== undefined)
      this.db
        .prepare("INSERT OR REPLACE INTO settings VALUES(?,?)")
        .run(k, JSON.stringify(value));
    const raw = this.db.prepare("SELECT v FROM settings WHERE k=?").get(k)?.v;
    if (raw == null) return null;
    try {
      return JSON.parse(raw);
    } catch {
      console.error("Skipped an unreadable setting: " + k);
      return null;
    }
  }
  syncState(kind, id) {
    const row = this.db.prepare("SELECT seq,hash,base FROM sync_state WHERE kind=? AND id=?").get(kind, id);
    return row ? { ...row, base: JSON.parse(row.base) } : null;
  }
  setSyncState(kind, id, { seq, hash, base }) {
    this.db.prepare("INSERT OR REPLACE INTO sync_state VALUES(?,?,?,?,?)")
      .run(kind, id, seq, hash, JSON.stringify(base ?? null));
  }
  allSyncState() {
    return new Map(this.db.prepare("SELECT kind,id,seq,hash FROM sync_state").all()
      .map(({ kind, id, seq, hash }) => [kind + "\0" + id, { seq, hash }]));
  }
  clearSyncState() {
    this.db.exec("DELETE FROM sync_state; DELETE FROM settings WHERE k IN ('syncCursor','syncAccount')");
  }
  async ensureSids(check = () => {}) {
    const rows = this.db.prepare("SELECT id,path,json_extract(data,'$.sid') AS sid FROM tracks ORDER BY rowid").all();
    const used = new Set(rows.map((row) => row.sid));
    const pending = rows.filter((row) => !row.sid);
    let assigned = 0;
    for (let i = 0; i < pending.length; i += 64) {
      const batch = pending.slice(i, i + 64);
      const sizes = await Promise.all(batch.map(({ path }) =>
        path ? stat(path).then((s) => s.size, () => undefined) : undefined));
      check();
      this.atomic(() => {
        for (const [index, row] of batch.entries()) {
          // Read again after stat in case the user edited or removed this track.
          if (!this.db.prepare("SELECT 1 FROM tracks WHERE id=?").get(row.id)) continue;
          const track = this.get(row.id);
          if (track.sid || track.path !== row.path) continue;
          const sid = computeSid(track, sizes[index]);
          track.sid = sid;
          for (let n = 2; used.has(track.sid); n++) track.sid = sid + "." + n;
          used.add(track.sid);
          if (sizes[index] != null) track.sidSize = sizes[index];
          this.save(track);
          assigned++;
        }
      });
    }
    return assigned;
  }
  trackBySid() {
    const result = new Map();
    for (const row of this.db.prepare("SELECT path,data FROM tracks ORDER BY rowid").iterate()) {
      const track = JSON.parse(row.data);
      if (track.sid) result.set(track.sid, { ...track, path: row.path });
    }
    return result;
  }
  createPlaceholder(sid, fields, unresolved = false) {
    const id = uid();
    this.save(applyFields({ id, sid, away: true, ...(unresolved && { unresolved }), added: Date.now(), seed: parseInt(id.slice(0, 6), 16) }, fields));
    return id;
  }
  applyRemoteTrack(id, fields, previous) {
    const track = applyFields(this.get(id), fields, previous);
    delete track.unresolved;
    this.save(track);
    return track;
  }
  claimPlaceholder({ path, size, title, artist, duration }) {
    const sid = path && Number.isFinite(size) ? computeSid({ path }, size) : null;
    const song = songKey(artist, title);
    let match = null;
    for (const row of this.db.prepare("SELECT data FROM tracks WHERE path IS NULL").iterate()) {
      const t = JSON.parse(row.data);
      if (!t.away) continue;
      if (sid && t.sid === sid) return t.id;
      if (song && Number.isFinite(duration) && Number.isFinite(t.duration) &&
          Math.abs(duration - t.duration) <= 1.5 && songKey(t.artist, t.title) === song)
        match = match === null ? t.id : false;
    }
    return match || null;
  }
  // A matching file takes the place of the synced row. Keep local measurements.
  importedTrack(track, size, claim) {
    if (!(track.bitrate > 0))
      track = { ...track, ...estimatedBitrate(size, track.duration) };
    const id = claim || this.claimPlaceholder({ ...track, size });
    if (!id) return track;
    const placeholder = this.get(id);
    if (!placeholder.away) return track;
    const { year, duration, ...fields } = placeholder;
    const result = applyFields({ ...track, id, sid: placeholder.sid, seed: placeholder.seed }, fields);
    if (track.id !== id && existsSync(this.cover(track.id)))
      renameSync(this.cover(track.id), this.cover(id));
    return result;
  }
  // Remove caches and copies that no track refers to, and files left by an interrupted write.
  sweep() {
    const stale = Date.now() - 3600e3;
    for (const item of readdirSync(this.dir, { withFileTypes: true })) {
      if (!item.isDirectory() || !/^\.(backup|restore|upload)-[A-Za-z0-9]{6}$/.test(item.name)) continue;
      const path = join(this.dir, item.name);
      if (statSync(path).mtimeMs < stale) rmSync(path, { recursive: true, force: true });
    }
    if (this.job.paused || readdirSync(this.dir).some((name) => /^library\.damaged-.*\.sqlite$/.test(name))) return;
    const rows = this.db.prepare("SELECT id,path FROM tracks").all();
    const ids = new Set(rows.map((r) => r.id));
    const paths = new Set(rows.map((r) => r.path && trackPathKey(r.path)));
    // Leave recent files alone: another process may be creating them right now.
    const remove = (path) => {
      try {
        if (statSync(path).mtimeMs < stale) rmSync(path, { force: true });
      } catch {}
    };
    for (const name of readdirSync(join(this.dir, "covers")))
      if (/^[a-f0-9-]{36}\.jpg$/i.test(name) && !ids.has(name.slice(0, -4)))
        remove(join(this.dir, "covers", name));
    for (const name of readdirSync(join(this.dir, "audio"))) {
      const path = join(this.dir, "audio", name);
      const transcode = /^([0-9a-f-]{36})(?:\.alac)?\.m4a$/i.exec(name);
      if (name.endsWith(".part") || name.endsWith(".part.m4a")) remove(path);
      else if (transcode) {
        if (!ids.has(transcode[1])) remove(path);
      } else if (managedCopy.test(name) && !paths.has(trackPathKey(path))) remove(path);
    }
  }
  // Delete files that belong only to removed tracks: covers, transcodes and uploaded copies.
  discard(tracks) {
    const own = rootKeyPrefix(join(this.dir, "audio"));
    // The tracks are already deleted. A file held open (EBUSY on Windows) is left for the next sweep.
    const remove = (file) => {
      try {
        rmSync(file, { force: true });
      } catch (error) {
        console.error("Cleanup skipped: " + error.message);
      }
    };
    for (const { id, path } of tracks) {
      remove(this.cover(id));
      remove(join(this.dir, "audio", id + ".m4a"));
      remove(join(this.dir, "audio", id + ".alac.m4a"));
      void this.details.clear(id);
      if (path && managedCopy.test(basename(path)) && trackPathKey(path) === own + basename(path))
        remove(path);
    }
  }
  get(id) {
    const row = this.db.prepare("SELECT * FROM tracks WHERE id=?").get(id);
    if (!row) throw Error("Track is unavailable");
    return { ...JSON.parse(row.data), path: row.path };
  }
  save({ path, ...t }) {
    if (path && t.sid) {
      const hidden = this.setting("syncHidden");
      if (hidden?.includes(t.sid)) this.setting("syncHidden", hidden.filter((sid) => sid !== t.sid));
    }
    this.db
      .prepare(
        "INSERT INTO tracks VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, path=COALESCE(excluded.path, tracks.path)",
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
  saveRemoteList(list, stored, valid) {
    const record = cleanList(list, stored, valid);
    // The edit may have come from a computer that has the same XML export.
    if (record.origin === "rekordbox") record.localEdits = true;
    this.saveList(record);
  }
  lists() {
    return this.db
      .prepare("SELECT data FROM lists ORDER BY rowid")
      .all()
      .map((row) => parseRow(row.data, "playlist"))
      .filter((l) => l && Array.isArray(l.chapters));
  }
  // Any write on this connection or another one changes this key.
  revision() {
    const changes = this.db.prepare("SELECT total_changes() AS n").get().n;
    const { data_version } = this.db.prepare("PRAGMA data_version").get();
    return changes + ":" + data_version;
  }
  library() {
    // A saved edit to a starter list included folders. Treat it as user work.
    const lists = this.lists().filter((l) => !l.demo || Array.isArray(l.folders));
    // Parsing every track is the expensive part. Reuse it until the database changes.
    const revision = this.revision();
    if (this.cache?.revision !== revision) {
      // Retain samples referenced by custom sets, even when the starter library is hidden.
      const retained = new Set(
        lists.flatMap((l) => [
          ...l.chapters.flatMap((c) => c?.ids || []),
          ...(l.flow?.nodes?.map((n) => n.id) || []),
        ]),
      );
      const tracks = [],
        heard = [];
      let pendingProfiles = 0,
        soundCount = 0,
        soundPending = 0;
      for (const row of this.db
        .prepare("SELECT data,path FROM tracks ORDER BY rowid")
        .iterate()) {
        const data = parseRow(row.data, "track");
        if (!data) continue;
        const t = { ...data, path: row.path };
        if (needsProfile(t)) pendingProfiles++;
        if (hasSound(t)) {
          soundCount++;
          heard.push({ id: t.id, title: t.title, duration: t.duration, sound: t.sound });
        }
        else if (t.path && !t.demo) soundPending++;
        if ((!t.demo && !t.hidden) || retained.has(t.id))
          tracks.push(summary(t));
      }
      // Comparing sounds takes seconds on a large library. It depends only on vectors and lengths,
      // so title edits reuse it. While sound vectors are being found, each reload would start it
      // over, so the previous comparison stands until that job ends.
      const key = heard
        .map((t) => [t.id, t.duration, t.sound.v.slice(0, 24)].join("\t"))
        .join("\n");
      const finding = this.job.busy && this.job.kind === "sound" && this.alike;
      if (this.alike?.key !== key && !finding)
        this.alike = {
          key,
          candidates: alikeCandidates(heard.map((t) => ({ ...t, vector: trackVector(t) }))),
        };
      const titles = new Map(heard.map((t) => [t.id, t.title]));
      this.alike.pairs = pairsFrom(this.alike.candidates, (id) => titles.get(id));
      this.cache = { revision, tracks, pendingProfiles, soundCount, soundPending };
    }
    const { tracks, pendingProfiles, soundCount, soundPending } = this.cache;
    const sourceSync = this.sourceSync();
    const offline = new Set(sourceSync.offline);
    return {
      tracks: offline.size ? tracks.map((track) => offline.has(track.id) ? { ...track, offline: true } : track) : tracks,
      pendingProfiles,
      lists,
      recent: this.setting("recent") || [],
      basket: this.setting("basket") || [],
      dir: this.dir,
      collection: this.setting("collection"),
      sourceSync,
      appearance: appearance(this.setting("appearance")),
      layout: this.setting("layout") || "list",
      hiddenTrackColumns: this.setting("hiddenTrackColumns") || [],
      localOnly: this.setting("localOnly") === true,
      setupPending: this.setting("setupPending") === true,
      recovery: this.setting("recovery"),
      mixes: this.setting("mixes") || {},
      alike: this.alike.pairs,
      sound: { available: soundAvailable(), count: soundCount, pending: soundPending },
      matchRules: {
        fork: this.setting("matchFork") === "learned" ? "learned" : "classic",
        learned: this.setting("learnedRules"),
        last: this.setting("learnLast"),
        skip: this.setting("learnSkip") || [],
      },
    };
  }
  async backfillBitrates() {
    // Older imports do not always have a file size. Read file stats outside the library load.
    const pending = this.library().tracks.filter((track) =>
      track.path && nativePath(track.path) && !track.demo && !track.offline &&
      !(track.bitrate > 0) && track.duration > 0);
    const updated = [];
    const exists = this.db.prepare("SELECT 1 FROM tracks WHERE id=?");
    for (let i = 0; i < pending.length; i += 32) {
      const files = await Promise.all(pending.slice(i, i + 32).map(async ({ id, path }) => ({
        id, path, info: await stat(path).catch(() => null),
      })));
      if (!files.some(({ info }) => info?.isFile())) continue;
      this.atomic(() => {
        for (const { id, path, info } of files) {
          if (!info?.isFile() || !exists.get(id)) continue;
          const track = this.get(id);
          if (track.path !== path || track.bitrate > 0) continue;
          const metadata = estimatedBitrate(info.size, track.duration);
          if (!metadata.bitrate) continue;
          this.save({ ...track, ...metadata });
          updated.push({ id, path, ...metadata });
        }
      });
    }
    return updated;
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
          "beatGrid",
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
        if (t.edits.includes("energy") || t.edits.includes("dance")) t.energySource = "Manual";
        if (patch.bpm !== undefined && t.bpm !== previousBpm)
          t.bpmSource = "Manual";
        if (typeof patch.fav === "boolean") t.fav = patch.fav;
        if (typeof patch.addTag === "string" && patch.addTag.trim()) {
          const tag = patch.addTag.trim().slice(0, 200);
          t.tags ??= [];
          if (!t.tags.includes(tag)) {
            if (t.tags.length >= 200) throw Error("Track tag limit reached.");
            t.tags.push(tag);
          }
        }
        if (Array.isArray(patch.tags))
          t.tags = patch.tags
            .slice(0, 200)
            .map((tag) => String(tag).slice(0, 200))
            .filter(Boolean);
        if (Array.isArray(patch.cues))
          t.cues = normalizeCues(patch.cues.slice(0, 1000), t.duration).sort((a, b) => a.time - b.time);
        // An edited beat grid wins over the imported one and is exported as <TEMPO>. null restores the import.
        if (patch.beatGrid === null) {
          delete t.beatGrid;
          t.edits = t.edits.filter((k) => k !== "beatGrid");
        } else if (Array.isArray(patch.beatGrid)) {
          const grid = normalizeGrid(patch.beatGrid);
          if (!grid) throw Error("Check the beat grid.");
          t.beatGrid = grid;
        }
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
  mutate({ action, list, id, ids, value }, remote = false) {
    if (action === "remove" && (this.job.busy || this.job.paused))
      throw Error("Finish the current library job before removing tracks.");
    if (action === "remove") this.autoSnapshot(3600e3);
    let removedFiles = [];
    this.atomic(() => {
      if (action === "complete-setup") this.setting("setupPending", false);
      else if (action === "dismiss-rekordbox") {
        // Treat the current export as seen until Rekordbox writes it again.
        const linked = this.setting("rekordboxXml");
        if (!linked) return;
        try {
          const { mtimeMs, size } = statSync(linked.path);
          this.setting("rekordboxXml", { ...linked, modified: mtimeMs, size, needsReview: false });
        } catch {}
      }
      else if (action === "appearance")
        this.setting("appearance", appearance(value));
      else if (action === "layout" && ["list", "dense", "grid"].includes(value))
        this.setting("layout", value);
      else if (action === "track-columns") {
        const optional = ["genre", "energy", "rating", "bitrate"];
        if (!Array.isArray(value) || value.some((field) => !optional.includes(field)))
          throw Error("Invalid track columns");
        this.setting("hiddenTrackColumns", [...new Set(value)]);
      }
      else if (action === "local-only" && typeof value === "boolean")
        this.setting("localOnly", value);
      else if (action === "match-fork" && ["classic", "learned"].includes(value))
        this.setting("matchFork", value);
      else if (action === "basket" && ["add", "remove"].includes(value)) {
        if (!Array.isArray(ids)) throw Error("Invalid basket");
        const known = this.db.prepare("SELECT 1 FROM tracks WHERE id=?");
        const basket = new Set(this.setting("basket") || []);
        for (const id of ids)
          if (value === "remove") basket.delete(id);
          else if (typeof id === "string" && known.get(id)) basket.add(id);
        this.setting("basket", [...basket]);
      } else if (action === "save") {
        const valid = new Set(
          this.db
            .prepare("SELECT id FROM tracks")
            .all()
            .map((r) => r.id),
        );
        const stored = this.lists().find((l) => l.id === list?.id);
        const record = cleanList(list, stored, valid);
        if (record.origin === "rekordbox") record.localEdits = true;
        this.saveList(record);
      } else if (action === "delete") {
        const record = this.db.prepare("SELECT rowid,data FROM lists WHERE id=?").get(id);
        if (record) {
          const deleted = this.setting("deletedLists") || [];
          this.setting("deletedLists", [...deleted.slice(-19), { id, ...record }]);
          this.db.prepare("DELETE FROM lists WHERE id=?").run(id);
        }
      } else if (action === "restore-deleted-list") {
        const deleted = this.setting("deletedLists") || [];
        const index = deleted.findLastIndex((record) => record.id === id);
        if (index < 0 || this.db.prepare("SELECT 1 FROM lists WHERE id=?").get(id))
          throw Error("This list can no longer be restored.");
        const { data, rowid } = deleted[index];
        const before = JSON.parse(data);
        const valid = new Set(this.db.prepare("SELECT id FROM tracks").all().map((track) => track.id));
        const restored = cleanList(before, before, valid);
        const slot = this.db.prepare("SELECT 1 FROM lists WHERE rowid=?").get(rowid) ? null : rowid;
        this.db.prepare("INSERT INTO lists(rowid,id,data) VALUES(?,?,?)").run(slot, id, JSON.stringify(restored));
        this.setting("deletedLists", deleted.filter((_, position) => position !== index));
      } else if (action === "remove") {
        const removed = new Set(ids);
        const hidden = new Set(this.setting("syncHidden") || []);
        if (!remote) for (const row of this.db.prepare("SELECT id,data FROM tracks WHERE path IS NULL").all()) {
          if (!removed.has(row.id)) continue;
          const t = JSON.parse(row.data);
          if (!t.away) continue;
          removed.delete(row.id);
          hidden.add(t.sid);
          this.save({ ...t, hidden: true });
        }
        if (hidden.size) this.setting("syncHidden", [...hidden]);
        if (!removed.size) return;
        removedFiles = this.db
          .prepare("SELECT id,path FROM tracks")
          .all()
          .filter((r) => removed.has(r.id));
        const mixes = this.setting("mixes") || {};
        for (const key of Object.keys(mixes))
          if (JSON.parse(key).some((id) => removed.has(id))) delete mixes[key];
        this.setting("mixes", mixes);
        this.setting(
          "basket",
          (this.setting("basket") || []).filter((id) => !removed.has(id)),
        );
        for (const id of removed)
          this.db.prepare("DELETE FROM tracks WHERE id=?").run(id);
        for (const l of this.lists()) {
          for (const c of l.chapters)
            c.ids = c.ids.filter((x) => !removed.has(x));
          const lost = l.flow?.nodes
            .filter((n) => removed.has(n.id))
            .map((n) => n.key);
          this.saveList(
            lost?.length ? withFlow(l, removePlaces(l.flow, lost)) : l,
          );
        }
      } else throw Error("Unknown operation");
    });
    // Files go only after the rows are gone for good.
    this.discard(removedFiles);
  }
  refreshCollection() {
    const collection = this.setting("collection");
    if (!collection?.root) throw Error("Set up the linked collection first.");
    if (this.job.busy || this.job.paused) throw Error("Finish the current import first.");
    const job = (this.job = {
      busy: true,
      refresh: true,
      name: "Scanning folder",
      added: 0,
      total: 0,
      done: 0,
      errors: [],
    });
    const { signal } = this.jobController = new AbortController();
    void sync(this, collection, job, undefined, undefined, signal)
      .catch((error) => job.errors.push(error.message))
      .finally(() => (job.busy = false));
    return job;
  }
  async measureWaveform(id, signal) {
    const t = this.get(id);
    if (t.waveColors?.full) return t.waveColors;
    if (t.away || !t.path || this.job.busy) return null;
    const before = await stat(t.path);
    const { waveColors } = await decode({ path: t.path, waveformOnly: true }, signal);
    signal?.throwIfAborted();
    const after = await stat(t.path);
    const current = this.get(id);
    if (!waveColors.full || current.path !== t.path ||
      after.size !== before.size || after.mtimeMs !== before.mtimeMs) return null;
    if (current.waveColors?.full) return current.waveColors;
    this.save({ ...current, waveColors });
    return waveColors;
  }
  // The moving player waveform: four bytes per column at DETAIL_RATE columns per second. Measured on first use and
  // cached on disk by file size and change time. Returns null when the file is away or changes during the read.
  async detailWave(id, signal) {
    const t = this.get(id);
    if (t.away || (!t.path && !t.demo)) return null;
    const path = this.source(t);
    const before = await stat(path).catch(() => null);
    if (!before) return null;
    let bytes = await this.details.read(id, before.size, before.mtimeMs);
    if (!bytes) {
      if (t.demo) {
        const wav = readWav(await readFile(path));
        if (!wav) return null;
        bytes = measureSamples(wav.samples, wav.rate);
      } else bytes = await measureFile(path, signal);
      signal?.throwIfAborted();
      const after = await stat(path);
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) return null;
      await this.details.write(id, before.size, before.mtimeMs, bytes).catch((error) =>
        console.error("Detail waveform cache skipped: " + error.message));
    }
    return { rate: DETAIL_RATE, columns: bytes.length / 4, data: Buffer.from(bytes).toString("base64") };
  }
  backfillProfiles(id, force = false) {
    if (this.job.busy || this.job.paused)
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
        : [this.get(id)].filter(t => needsProfile(t) || (force && t.path && !t.demo && !t.away));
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
    const { signal } = this.jobController = new AbortController();
    void (async () => {
      for (const { id } of ids) {
        if (signal.aborted) break;
        try {
          const track = this.get(id);
          job.name = track.title;
          if (!existsSync(track.path)) throw Error("Audio file unavailable");
          const { audioProfile, waveColors } = await decode({ path: track.path }, signal);
          signal.throwIfAborted();
          this.save({ ...this.get(id), audioProfile, waveColors });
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
  // Every stored sound vector, for the Learned rules in the browser.
  soundVectors() {
    const ids = [],
      vectors = [];
    for (const row of this.db
      .prepare(
        "SELECT json_extract(data,'$.id') AS id, json_extract(data,'$.sound.v') AS v FROM tracks WHERE json_extract(data,'$.sound.model') = ?",
      )
      .iterate(soundModel)) {
      ids.push(row.id);
      vectors.push(row.v);
    }
    return { model: soundModel, ids, vectors };
  }
  // Work out sound vectors for tracks without one (ml/clap.mjs). Two tracks at a time,
  // so one decodes while the other runs through the model.
  backfillSound() {
    // A paused import keeps its job so it can resume. Starting another job would replace it.
    if (this.job.busy || this.job.paused)
      throw Error("Wait for the active library job to finish.");
    if (!soundAvailable())
      throw Error("The sound model is not installed. See ml/README.md.");
    const ids = this.db
      .prepare(
        `SELECT id FROM tracks WHERE path IS NOT NULL
          AND json_extract(data, '$.demo') IS NOT 1
          AND json_extract(data, '$.sound.model') IS NOT ? ORDER BY rowid`,
      )
      .all(soundModel);
    const job = (this.job = {
      busy: !!ids.length,
      kind: "sound",
      stage: "Finding sound vectors",
      name: "",
      total: ids.length,
      done: 0,
      updated: 0,
      added: 0,
      errors: [],
    });
    const { signal } = (this.jobController = new AbortController());
    let next = 0;
    const work = async () => {
      while (next < ids.length && !signal.aborted) {
        const { id } = ids[next++];
        let name = id;
        try {
          const track = this.get(id);
          name = job.name = track.title || basename(track.path);
          if (!existsSync(track.path)) throw Error("Audio file unavailable");
          const result = await soundVector(track.path, track.duration);
          signal.throwIfAborted();
          if (!result?.vector) {
            // The model went away during the run. Every later track would fail the same way.
            job.errors.push("The sound model is no longer available. See ml/README.md.");
            this.jobController.abort();
            break;
          }
          const { vector } = result;
          this.save({
            ...this.get(id),
            sound: { model: soundModel, v: encodeVector(vector) },
          });
          job.updated++;
        } catch (error) {
          if (!signal.aborted)
            job.errors.push(name + " — " + error.message.slice(0, 200));
        } finally {
          job.done++;
        }
      }
    };
    void Promise.all([work(), work()]).finally(() => (job.busy = false));
    return job;
  }
  snapshot() {
    const dest = join(
      this.dir,
      "backups",
      new Date().toISOString().replaceAll(":", "-") + ".sqlite",
    );
    this.db.prepare("VACUUM INTO ?").run(dest);
    // Keep the newest backups. ISO timestamps sort by date.
    const backups = readdirSync(join(this.dir, "backups"))
      .filter((name) => name.endsWith(".sqlite"))
      .sort();
    for (const name of backups.slice(0, -keptBackups))
      rmSync(join(this.dir, "backups", name), { force: true });
    return dest;
  }
  async prepare(files, { automatic = false } = {}) {
    const tracks = new Map(),
      manifests = [],
      lists = [],
      errors = [],
      xml = [];
    let relinked = 0;
    const folders = [];
    const visit = async ({ path, filename, role }, top = false) => {
      try {
        if (role === "xml" && extname(path).toLowerCase() !== ".xml")
          throw Error("Select a Rekordbox collection XML file.");
        const info = await stat(path);
        if (info.isDirectory()) {
          if (top && !filename) folders.push(path);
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
            path, size: info.size, stamp: audioStamp(info), meta: { filename }, present: info.isFile(),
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
    for (const file of files) await visit(file, true);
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
        const info = await stat(path);
        const lib = await readLibrary(path);
        if (automatic && audioStamp(info) !== audioStamp(await stat(path)))
          throw Error("Export is still changing. Srāva will check again.");
        const rekordbox = lib.format === "rekordbox";
        if (role === "xml" && !rekordbox)
          throw Error("Select a Rekordbox collection XML file.");
        // Uploaded copies have a filename and cannot change, so only linked files are watched.
        if (rekordbox && !filename)
          xml.push({ path, modified: info.mtimeMs, size: info.size });
        errors.push(...(lib.warnings || []));
        const remapped = new Map(),
          found = new Set(),
          moved = [];
        for (const [p, meta] of lib.tracks) {
          const key = trackPathKey(p);
          const entry = tracks.get(key);
          const present = entry?.present ??
            (nativePath(p) && await stat(p).then((s) => s.isFile(), () => false));
          if (!present && rekordbox) {
            moved.push([p, meta]);
            continue;
          }
          if (present) found.add(key);
          tracks.set(key, {
            path: entry?.path || p,
            present,
            stamp: entry?.stamp,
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
              // Remember the old location so a track already in the library moves instead of duplicating.
              entry.from = key;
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
    for (const [key, { path, meta, present, from, stamp }] of tracks) {
      const old = known.get(key) ?? (from ? known.get(from) : undefined);
      entries.push({ path, meta, old, stamp, missing: !present, ...(from && { from }) });
    }
    const rootKeys = files.filter(({ role }) => role === "music").map(({ path }) => rootKeyPrefix(path));
    const movedKeys = new Set(entries.map(({ from }) => from).filter(Boolean));
    for (const [key, old] of known) {
      if (!tracks.has(key) && !movedKeys.has(key) && rootKeys.some((root) => key.startsWith(root))) {
        const track = this.get(old);
        entries.push({ path: track.path, meta: { title: track.title }, old, missing: true });
      }
    }
    if (automatic) {
      const incoming = entries.filter((track) => !track.old && !track.missing);
      await Promise.all(incoming.map(async (track) => {
        track.stamp ??= audioStamp(await stat(track.path).catch(() => null));
      }));
      if (incoming.length) await delay(750);
      await Promise.all(incoming.map(async (track) => {
        track.unstable = !track.stamp || track.stamp !== audioStamp(await stat(track.path).catch(() => null));
      }));
    }
    const token = uid();
    this.pending.set(token, { entries, lists, xml, folders, incomplete: errors.length > 0, created: Date.now() });
    if (this.pending.size > 5)
      this.pending.delete(this.pending.keys().next().value);
    return {
      token,
      entries: entries.map(({ path, meta, old, missing, from, unstable }) => ({
        path,
        name: meta.title || meta.filename || basename(path),
        old,
        missing,
        moved: !!from && !!old,
        unstable,
      })),
      lists: lists.map((l) => l.name),
      relinked,
      errors,
    };
  }
  start({ token, selection, playlists = [], setup }, { automatic = false } = {}) {
    // A retry of the last accepted review must not start another job.
    if (token && token === this.lastImportToken) return;
    const batch = this.pending.get(token);
    if (!batch) throw Error("Cancel this review and select the import files again.");
    if (this.job.paused) throw Error("Resume or clear the interrupted import first.");
    if (this.job.busy) throw Error("Wait for the current library job to finish, then try again.");
    const paths = this.committedPaths();
    const entries = selectedItems(batch.entries, selection).filter((track) => !track.missing && !track.unstable)
      .map((track) => ({
        ...track,
        old: paths.get(trackPathKey(track.path)) ?? (track.from ? paths.get(track.from) : undefined),
      }));
    if (!entries.length) throw Error("Select tracks to import.");
    // Validate everything before changing state so a bad request cannot leave the job busy.
    const lists = selectedItems(batch.lists, playlists);
    const progress = {
      total: entries.length,
      done: 0,
      added: 0,
      updated: 0,
      errors: [],
      setup: setup === true && this.setting("setupPending") === true,
      ...(automatic && { automatic }),
    };
    // Keep the files skipped in a manual review out of later automatic imports.
    const reviewed = new Set(entries.map(({ path }) => trackPathKey(path)));
    const folders = (batch.folders || []).map((path) => {
      if (automatic) return { path };
      const prefix = rootKeyPrefix(path);
      const excluded = batch.entries
        .filter((entry) => !entry.old && !entry.missing &&
          trackPathKey(entry.path).startsWith(prefix) && !reviewed.has(trackPathKey(entry.path)))
        .map((entry) => trackPathKey(entry.path));
      return { path, excluded };
    });
    const queue = {
      entries, lists, xml: batch.xml, folders,
      incomplete: batch.incomplete || batch.entries.some((track) => track.missing),
    };
    this.atomic(() => {
      this.db.prepare("INSERT OR REPLACE INTO settings VALUES ('importQueue', ?)").run(JSON.stringify(queue));
      this.setting("importProgress", progress);
    });
    this.lastImportToken = token;
    this.pending.delete(token);
    this.launchImport(queue, progress);
  }
  controlImport(action) {
    if (!this.job.paused) throw Error("There is no interrupted import.");
    const queue = this.setting("importQueue");
    if (action === "resume") {
      if (!queue?.entries?.length) throw Error("Select the import files again.");
      this.launchImport(queue, this.setting("importProgress"));
    } else if (action === "discard") {
      const recent = this.importedIds(queue?.entries.slice(0, this.job.done) ?? []);
      this.atomic(() => {
        this.clearImport();
        if (recent.length) this.setting("recent", recent);
      });
      this.job = { busy: false };
    } else throw Error("Select a valid import action.");
    return this.job;
  }
  clearImport() {
    this.db.exec("DELETE FROM settings WHERE k IN ('importQueue','importProgress')");
  }
  committedPaths() {
    return new Map(this.db.prepare("SELECT path,id FROM tracks WHERE path IS NOT NULL").all()
      .map(({ path, id }) => [trackPathKey(path), id]));
  }
  importedIds(entries, prior = this.committedPaths()) {
    return entries.filter(({ old }) => !old).map(({ path }) => prior.get(trackPathKey(path))).filter(Boolean);
  }
  launchImport(queue, progress) {
    const job = (this.job = { ...progress, kind: "import", busy: true, name: "" });
    const { signal } = this.jobController = new AbortController();
    this.run(job, queue, signal)
      .catch((error) => {
        if (!signal.aborted) job.errors = [...job.errors, error.message];
        job.paused = true;
      })
      .finally(() => (job.busy = false));
  }
  async run(job, { entries, lists, xml, folders = [], incomplete }, signal) {
    const prior = this.committedPaths();
    const completed = entries.slice(0, job.done);
    const recent = this.importedIds(completed, prior);
    const known = new Map();
    for (const { path } of completed) {
      const key = trackPathKey(path);
      if (prior.has(key)) known.set(key, prior.get(key));
    }
    for (const { path, meta, from, stamp } of entries.slice(job.done)) {
      // Give status and close requests time to run when the tracks already exist.
      if (job.done && job.done % 64 === 0) await setImmediate();
      signal.throwIfAborted();
      const key = trackPathKey(path);
      // A relinked file keeps the id, cues and edits of the track at its old location.
      const moved = !prior.has(key) && from ? prior.get(from) : undefined;
      const old = prior.get(key) ?? moved;
      let id = old;
      job.name = meta.filename || basename(path);
      const next = {
        total: job.total, done: job.done + 1, setup: job.setup,
        added: job.added, updated: job.updated, errors: job.errors,
        ...(job.automatic && { automatic: true }),
      };
      let track;
      let valid = false;
      function report(error) {
        if (next.errors.length < 200)
          next.errors = [...next.errors, job.name + " — " + error.message.slice(0, 200)];
      }
      try {
        if (old) {
          if (!(await stat(path)).isFile()) throw Error("Audio file unavailable.");
          const before = this.get(old);
          const after = meta.rekordbox ? applyXml(before, meta) : before;
          if (moved) after.path = path;
          if (moved || JSON.stringify(after) !== JSON.stringify(before)) {
            track = after;
            next.updated++;
          }
        } else {
          const before = await stat(path);
          const { size } = before;
          if (job.automatic && (!stamp || stamp !== audioStamp(before)))
            throw Error("File changed. Srāva will check again.");
          const claim = this.claimPlaceholder({ ...meta, path, size });
          id = claim || uid();
          const result = await decode({
            path, meta, filename: meta.filename, cover: this.cover(id),
          }, signal);
          if (available()) {
            try {
              result.ml = await classify(path, result.duration);
            } catch (error) {
              report(error);
            }
          }
          if (job.automatic && stamp !== audioStamp(await stat(path)))
            throw Error("File changed. Srāva will check again.");
          track = this.importedTrack({
            ...result, id, path, added: Date.now(), seed: parseInt(id.slice(0, 6), 16),
          }, size, claim);
          id = track.id;
          next.added++;
        }
        valid = true;
      } catch (error) {
        if (!old && id) rmSync(this.cover(id), { force: true });
        report(error);
      }
      if (signal.aborted && !old && id) rmSync(this.cover(id), { force: true });
      signal.throwIfAborted();
      // Save the track and advance the restart position in the same transaction.
      this.atomic(() => {
        if (track) this.save(track);
        this.setting("importProgress", next);
      });
      Object.assign(job, next);
      if (valid || old) {
        known.set(key, id);
        if (!old) recent.push(id);
      }
    }
    signal.throwIfAborted();
    const partial = incomplete || job.errors.length > 0;
    this.atomic(() => {
      this.clearImport();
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
        saveSourceLists(this, group, known, snapshot, partial);
      const completedFolders = folders.filter(({ path }) => {
        const prefix = rootKeyPrefix(path);
        return [...known.keys()].some((key) => key.startsWith(prefix));
      });
      if (completedFolders.length) {
        const { folders: current } = this.sourceSync();
        const saved = new Map(current.map((folder) => [folder.id, folder]));
        for (const { path, excluded } of completedFolders) {
          const id = sourceId(path);
          saved.set(id, {
            id, path, auto: false, ...saved.get(id), checked: Date.now(),
            ...(excluded && { excluded }),
          });
        }
        this.setting("sourceFolders", [...saved.values()]);
      }
      if (job.setup && known.size && !job.errors.length)
        this.setting("setupPending", false);
      // Remember the imported export so Svara can offer an update when Rekordbox writes it again.
      if (xml.length) this.setting("rekordboxXml", { ...xml.at(-1), needsReview: partial });
    });
  }
  sourceSync() {
    const saved = this.setting("sourceFolders") || [];
    const root = this.setting("collection")?.root;
    const legacy = root && !saved.some((folder) => folder.id === sourceId(root))
      ? [{ id: sourceId(root), path: root, auto: false }] : [];
    return {
      folders: [...saved, ...legacy],
      autoXml: this.setting("autoRekordbox") === true,
      offline: this.setting("sourceOffline") || [],
      ...this.setting("sourceScanStatus"),
    };
  }
  setSourceSync({ id, enabled }) {
    if (typeof enabled !== "boolean") throw Error("Select a valid sync setting.");
    if (id === "rekordbox") {
      if (enabled && !this.setting("rekordboxXml")) throw Error("Link a Rekordbox export first.");
      this.setting("autoRekordbox", enabled);
      this.lastAutomaticXml = null;
    } else {
      const { folders } = this.sourceSync();
      if (!folders.some((folder) => folder.id === id)) throw Error("Import this folder first.");
      this.setting("sourceFolders", folders.map((folder) => folder.id === id ? { ...folder, auto: enabled } : folder));
    }
    this.nextSourceScan = 0;
    return this.sourceSync();
  }
  reviewSource(id) {
    const folder = this.sourceSync().folders.find((entry) => entry.id === id);
    if (!folder) throw Error("Import this folder first.");
    return this.prepare([{ path: folder.path, role: "music" }]);
  }
  async scanSources() {
    if (this.scanningSources || this.job.busy || this.job.paused || Date.now() < (this.nextSourceScan || 0))
      return null;
    const settings = this.sourceSync();
    const folders = settings.folders.filter((folder) => folder.auto);
    if (!folders.length && !settings.autoXml) return null;

    this.scanningSources = true;
    this.nextSourceScan = Date.now() + 55_000;
    let review;
    try {
      const linked = settings.autoXml ? await this.rekordboxStatus() : null;
      const version = linked && JSON.stringify([linked.path, linked.modified, linked.size]);
      const updateXml = linked?.changed && version !== this.lastAutomaticXml;
      const files = folders.map(({ path }) => ({ path, role: "music" }));
      if (updateXml) files.push({ path: linked.path, role: "xml" });
      if (!files.length) return null;
      review = await this.prepare(files, { automatic: true });
      const current = this.sourceSync();
      if (this.job.busy || this.job.paused ||
        folders.some(({ id }) => !current.folders.some((folder) => folder.id === id && folder.auto)) ||
        (updateXml && (!current.autoXml || linked.path !== this.setting("rekordboxXml")?.path)))
        return null;

      const selection = [];
      const batch = this.pending.get(review.token);
      const excluded = new Set(current.folders.flatMap((folder) => folder.excluded || []));
      const offline = new Set(current.offline);
      for (const { old, missing } of batch.entries) {
        if (!old) continue;
        if (missing) offline.add(old);
        else offline.delete(old);
      }
      if (JSON.stringify([...offline]) !== JSON.stringify(current.offline)) this.setting("sourceOffline", [...offline]);
      batch.entries.forEach((track, index) => {
        if (!track.missing && !track.unstable && (track.meta.rekordbox || !track.old && !excluded.has(trackPathKey(track.path))))
          selection.push(index);
      });
      const lastError = review.errors[0];
      this.setting("sourceScanStatus", { checked: Date.now(), error: lastError, waiting: batch.entries.filter((track) => track.unstable).length });
      if (updateXml && !review.errors.length && !batch.entries.some((track) => track.unstable)) this.lastAutomaticXml = version;
      if (!selection.length) return null;
      this.start({
        token: review.token,
        selection,
        playlists: batch.lists.map((_, index) => index),
      }, { automatic: true });
      return this.job;
    } finally {
      if (review) this.pending.delete(review.token);
      this.scanningSources = false;
    }
  }
  async rekordboxStatus() {
    const linked = this.setting("rekordboxXml");
    if (!linked) return null;
    const status = { name: basename(linked.path), path: linked.path };
    try {
      const { mtimeMs, size } = await stat(linked.path);
      return {
        ...status,
        modified: mtimeMs,
        size,
        changed: !!linked.needsReview || Math.abs(mtimeMs - linked.modified) > 1 || size !== linked.size,
      };
    } catch {
      return { ...status, missing: true, changed: false };
    }
  }
  rekordboxUpdate() {
    const linked = this.setting("rekordboxXml");
    if (!linked) throw Error("Import a Rekordbox XML file first.");
    return this.prepare([{ path: linked.path, role: "xml" }]);
  }
  async relocate({ id, token }) {
    const track = this.get(id);
    if (!track.path || track.demo || existsSync(track.path)) throw Error("Select a track with an offline file.");
    const batch = this.pending.get(token);
    const [candidate] = batch?.entries || [];
    if (!candidate || batch.entries.length !== 1 || batch.folders?.length || batch.xml?.length ||
        candidate.missing || candidate.old || !audioFile.test(candidate.path))
      throw Error("Select one audio file that is not already in the library.");
    const { path } = candidate;
    const before = await stat(path);
    const { stdout } = await runProcess("ffprobe", [
      "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", formats,
      "-select_streams", "a:0", "-show_entries", "stream=codec_name,sample_rate,bit_rate:format=duration,bit_rate",
      "-of", "json", path,
    ], { timeout: 12_000 });
    const { format, streams } = JSON.parse(stdout);
    if (!streams?.[0]?.codec_name || !Number.isFinite(Number(format?.duration)) ||
        Math.abs(Number(format.duration) - track.duration) > 2)
      throw Error("The selected file has a different duration or no audio. Select the same recording.");
    if (audioStamp(before) !== audioStamp(await stat(path))) throw Error("The file changed. Select it again.");
    return this.atomic(() => {
      if (this.get(id).path !== track.path || existsSync(track.path) || this.committedPaths().has(trackPathKey(path)))
        throw Error("The file locations changed. Refresh the library and try again.");
      const moved = this.get(id);
      const bitsPerSecond = [Number(streams[0].bit_rate), Number(format.bit_rate)]
        .find((rate) => Number.isFinite(rate) && rate > 0);
      const metadata = bitsPerSecond ? { bitrate: Math.max(1, Math.round(bitsPerSecond / 1000)) }
        : estimatedBitrate(before.size, Number(format.duration));
      this.save({ ...moved, path, codec: streams[0].codec_name, sampleRate: streams[0].sample_rate,
        bitrate: undefined, bitrateEstimated: undefined, ...metadata });
      this.setting("sourceOffline", this.sourceSync().offline.filter((old) => old !== id));
      this.pending.delete(token);
      return { relocated: true };
    });
  }
  cover(id) {
    return join(this.dir, "covers", id + ".jpg");
  }
  source(t) {
    if (t.away) throw Error("Track is unavailable");
    if (!t.demo) return t.path;
    const path = join(this.dir, "samples", t.id + ".wav");
    if (!existsSync(path)) writeFileSync(path, render(t));
    return path;
  }
  export({ ids, name, type, listId }) {
    const tracks = ids.map((id) => this.get(id)).filter((t) => t.path || t.demo);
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
  async upload(stream, filename, limit = Infinity) {
    if (!audioFile.test(filename) && !manifest.test(filename))
      throw Error("Unsupported file");
    const ext = extname(filename).toLowerCase(),
      temp = join(this.dir, "audio", uid() + ".part");
    const hash = createHash("sha256");
    let received = 0;
    // Hash and count in the pipeline so an oversized or aborted upload stops the write.
    async function* measure(source) {
      for await (const chunk of source) {
        received += chunk.length;
        if (received > limit) throw Error("This file is too large to import.");
        hash.update(chunk);
        yield chunk;
      }
    }
    try {
      await writeUpload(temp, [stream, measure]);
      if (!received) throw Error("The file is empty.");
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
