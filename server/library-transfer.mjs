import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { constants } from "node:fs";
import { copyFile, lstat, link, mkdtemp, open, rm, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, win32 } from "node:path";
import { audioFile, trackPathKey } from "./formats.mjs";

// Hard links keep restore fast. FAT and exFAT volumes and some network shares do not support them.
async function install(temp, dest) {
  try {
    await link(temp, dest);
  } catch (error) {
    if (!["EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS"].includes(error.code)) throw error;
    await copyFile(temp, dest, constants.COPYFILE_EXCL);
  }
}
// SQLite result codes about the live library, not the archive: busy, locked, read-only, I/O, full.
const liveDatabaseError = new Set([5, 6, 8, 10, 13]);
const applicationId = 0x53564152;
const formatVersion = 1;
const chunkSize = 1024 * 1024;
const trackId = /^[a-z0-9_-]{1,100}$/i;
const uploadName = /^[a-f0-9]{64}\.[a-z0-9]+$/i;
const coverName = /^[a-z0-9_-]{1,100}\.jpg$/i;
const invalid = () => Error("Select a valid Svara library backup.");

async function addFile(insert, kind, name, path, signal) {
  const info = await lstat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!info?.isFile()) return null;
  const hash = createHash("sha256");
  let part = 0;
  for await (const data of createReadStream(path, { highWaterMark: chunkSize, signal })) {
    hash.update(data);
    insert.run(kind, name, part++, data);
  }
  return part ? hash.digest("hex") : null;
}

export async function exportLibrary(library, transfer, signal) {
  const path = join(transfer, "Svara-Library.svara");
  library.db.prepare("VACUUM INTO ?").run(path);
  const archive = new DatabaseSync(path);
  try {
    archive.exec(`
      PRAGMA secure_delete=ON;
      PRAGMA application_id=${applicationId};
      CREATE TABLE svara_backup(version INTEGER NOT NULL, platform TEXT NOT NULL);
      CREATE TABLE svara_audio(id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE svara_assets(kind TEXT, name TEXT, part INTEGER, data BLOB,
        PRIMARY KEY(kind, name, part));
      CREATE TABLE svara_checksums(kind TEXT, name TEXT, digest TEXT NOT NULL,
        PRIMARY KEY(kind, name));
      BEGIN;
      DELETE FROM sync_state;
      DELETE FROM settings WHERE k IN ('importQueue','importProgress','syncAccount','syncCursor');
    `);
    archive.prepare("INSERT INTO svara_backup VALUES (?, ?)").run(formatVersion, process.platform);
    const insert = archive.prepare("INSERT INTO svara_assets VALUES (?, ?, ?, ?)");
    const checksum = archive.prepare("INSERT INTO svara_checksums VALUES (?, ?, ?)");
    const reference = archive.prepare("INSERT INTO svara_audio VALUES (?, ?)");
    const audioDir = join(library.dir, "audio");
    for (const row of archive.prepare("SELECT id, path FROM tracks").all()) {
      signal.throwIfAborted();
      if (!trackId.test(row.id)) throw invalid();
      const cover = await addFile(insert, "covers", row.id + ".jpg", library.cover(row.id), signal);
      if (cover) checksum.run("covers", row.id + ".jpg", cover);
      if (row.path && trackPathKey(dirname(row.path)) === trackPathKey(audioDir)) {
        const name = basename(row.path);
        if (uploadName.test(name) && audioFile.test(name)) {
          const digest = await addFile(insert, "audio", name, row.path, signal);
          if (!digest)
            throw Error("A copy of an imported audio file is missing. Restore the file and try again.");
          checksum.run("audio", name, digest);
          reference.run(row.id, name);
        }
      }
    }
    archive.exec("COMMIT");
    return path;
  } finally {
    archive.close();
  }
}

function objectData(data, id) {
  const record = JSON.parse(data);
  if (!record || record.id !== id || typeof record !== "object") throw invalid();
  return record;
}

export function canRestoreLibrary(library) {
  return library.setting("setupPending") === true && !library.job.busy && !library.job.paused &&
    !library.db.prepare("SELECT 1 FROM tracks WHERE path IS NOT NULL LIMIT 1").get() &&
    library.lists().every((list) => list.demo && !list.localEdits);
}

export async function restoreLibrary(library, path, signal) {
  if (!canRestoreLibrary(library))
    throw Error("Restore the backup during setup in a new Svara library.");
  const revision = library.revision();
  const staging = await mkdtemp(join(library.dir, ".restore-"));
  const installed = [];
  let archive;
  let committed = false;
  try {
    if (!(await stat(path)).isFile()) throw invalid();
    archive = new DatabaseSync(path, { readOnly: true });
    archive.exec("PRAGMA trusted_schema=OFF");
    if (archive.prepare("PRAGMA application_id").get().application_id !== applicationId)
      throw invalid();
    const saved = archive.prepare("SELECT version, platform FROM svara_backup").get();
    if (saved?.version !== formatVersion) throw Error("Update Svara to open this library backup.");

    const tracks = archive.prepare("SELECT id, path, data FROM tracks ORDER BY rowid").all();
    const lists = archive.prepare("SELECT id, data FROM lists ORDER BY rowid").all();
    const settings = archive.prepare("SELECT k, v FROM settings").all();
    const ids = new Set(tracks.map(({ id }) => id));
    const audioNames = new Map();
    for (const { id, name } of archive.prepare("SELECT id, name FROM svara_audio").iterate()) {
      if (!ids.has(id) || !uploadName.test(name) || !audioFile.test(name)) throw invalid();
      audioNames.set(id, name);
    }
    const audioFiles = new Set(audioNames.values());
    const files = archive.prepare("SELECT DISTINCT kind, name FROM svara_assets").all();
    const hasChecksums = archive.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='svara_checksums'").get();
    const checksum = hasChecksums && archive.prepare("SELECT digest FROM svara_checksums WHERE kind=? AND name=?");
    if (checksum && archive.prepare("SELECT count(*) AS total FROM svara_checksums").get().total !== files.length)
      throw invalid();
    const chunks = archive.prepare("SELECT part, data FROM svara_assets WHERE kind=? AND name=? ORDER BY part");
    for (const { kind, name } of files) {
      signal.throwIfAborted();
      if (!(kind === "audio" && audioFiles.delete(name)) &&
          !(kind === "covers" && coverName.test(name) && ids.has(name.slice(0, -4))))
        throw invalid();
      const temp = join(staging, name);
      const hash = checksum ? createHash("sha256") : null;
      const handle = await open(temp, "wx");
      try {
        let part = 0;
        for (const chunk of chunks.iterate(kind, name)) {
          signal.throwIfAborted();
          if (chunk.part !== part++ || !(chunk.data instanceof Uint8Array) ||
              !chunk.data.length || chunk.data.length > chunkSize) throw invalid();
          hash?.update(chunk.data);
          await handle.writeFile(chunk.data);
        }
      } finally {
        await handle.close();
      }
      if (hash && hash.digest("hex") !== checksum.get(kind, name)?.digest) throw invalid();
      const dest = join(library.dir, kind, name);
      try {
        await install(temp, dest);
        installed.push(dest);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        // A previous interrupted restore may have left this file. Verify before reuse.
        const source = await open(temp, "r");
        try {
          const target = await open(dest, "r");
          try {
            const left = Buffer.alloc(chunkSize), right = Buffer.alloc(chunkSize);
            for (;;) {
              signal.throwIfAborted();
              const [a, b] = await Promise.all([source.read(left), target.read(right)]);
              if (a.bytesRead !== b.bytesRead ||
                  !left.subarray(0, a.bytesRead).equals(right.subarray(0, b.bytesRead)))
                throw Error("A local file conflicts with the backup. Use a new Svara library.");
              if (!a.bytesRead) break;
            }
          } finally {
            await target.close();
          }
        } finally {
          await source.close();
        }
      }
    }
    if (audioFiles.size) throw invalid();

    let missing = 0;
    for (const row of tracks) {
      const record = objectData(row.data, row.id);
      if (!trackId.test(row.id) || typeof record.title !== "string") throw invalid();
      if (audioNames.has(row.id)) {
        row.path = join(library.dir, "audio", audioNames.get(row.id));
      } else if (row.path) {
        if (typeof row.path !== "string" || (!isAbsolute(row.path) && !win32.isAbsolute(row.path)))
          throw invalid();
        if (saved.platform !== process.platform || !isAbsolute(row.path) ||
            !(await stat(row.path).catch(() => null))?.isFile()) missing++;
      }
    }
    for (const { id, data } of lists) {
      const list = objectData(data, id);
      if (!Array.isArray(list.chapters) || list.chapters.some((chapter) => !Array.isArray(chapter?.ids)))
        throw invalid();
    }
    for (const { v } of settings) JSON.parse(v);
    signal.throwIfAborted();
    if (library.revision() !== revision || !canRestoreLibrary(library))
      throw Error("Your library changed during restore. Open a new Svara library and try again.");

    library.atomic(() => {
      library.db.exec("DELETE FROM tracks; DELETE FROM lists; DELETE FROM settings");
      const track = library.db.prepare("INSERT INTO tracks VALUES (?, ?, ?)");
      const list = library.db.prepare("INSERT INTO lists VALUES (?, ?)");
      const setting = library.db.prepare("INSERT INTO settings VALUES (?, ?)");
      for (const { id, path, data } of tracks) track.run(id, path, data);
      for (const { id, data } of lists) list.run(id, data);
      for (const { k, v } of settings)
        if (k !== "importQueue" && k !== "importProgress") setting.run(k, v);
      library.clearSyncState();
      library.setting("initialized", true);
      library.setting("setupPending", false);
    });
    committed = true;
    library.pending.clear();
    return { restored: true, missing };
  } catch (error) {
    if (error.code === "ERR_SQLITE_ERROR" && liveDatabaseError.has(error.errcode & 0xff)) throw error;
    if (error.code === "ERR_SQLITE_ERROR" || error instanceof SyntaxError) throw invalid();
    throw error;
  } finally {
    archive?.close();
    if (!committed)
      await Promise.all(installed.map((path) => rm(path, { force: true })));
    await rm(staging, { recursive: true, force: true });
  }
}
