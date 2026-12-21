import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { trackPathKey } from "./formats.mjs";

// Rekordbox only writes a collection XML on request (File → Export Collection in xml format).
// Look where people usually save it and where Rekordbox remembers XML paths, read-only.
const MAX_BYTES = 128 * 1024 * 1024;
const HEAD_BYTES = 4096;
const MAX_ENTRIES = 5000;
const MAX_CHECKS = 200;
const MAX_RESULTS = 10;

export function rekordboxFolders({
  home = homedir(),
  platform = process.platform,
  env = process.env,
} = {}) {
  // [folder, levels of subfolders to visit]
  const folders = [];
  for (const name of ["Documents", "Desktop", "Music", "Downloads"])
    folders.push([join(home, name), 1]);
  // OneDrive often redirects Documents and Desktop on Windows.
  for (const root of new Set(
    [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].filter(Boolean),
  ))
    for (const name of ["Documents", "Desktop"])
      folders.push([join(root, name), 1]);
  folders.push([join(home, "Documents", "Pioneer"), 2]);
  folders.push([join(home, "Music", "PioneerDJ"), 1]);
  const app = rekordboxAppFolder({ home, platform, env });
  if (app) folders.push([app, 1]);
  return folders;
}

function rekordboxAppFolder({ home, platform, env }) {
  if (platform === "win32")
    return env.APPDATA ? join(env.APPDATA, "Pioneer", "rekordbox") : null;
  if (platform === "darwin") return join(home, "Library", "Pioneer", "rekordbox");
  return null;
}

const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
const unescape = (text) =>
  text.replace(/&(amp|quot|apos|lt|gt);/g, (_, name) => entities[name]);

// Rekordbox keeps preferences, including the imported library XML path, in rekordbox3.settings.
export async function settingsPaths(options = {}) {
  const app = rekordboxAppFolder({
    home: options.home ?? homedir(),
    platform: options.platform ?? process.platform,
    env: options.env ?? process.env,
  });
  if (!app) return [];
  let text;
  try {
    const file = join(app, "rekordbox3.settings");
    if ((await stat(file)).size > 4 * 1024 * 1024) return [];
    text = unescape(await readFile(file, "utf8"));
  } catch {
    return [];
  }
  const paths = new Set();
  for (const [path] of text.matchAll(/[a-z]:\\[^"<>|\r\n]*?\.xml\b/gi))
    paths.add(path);
  for (const [path] of text.matchAll(/\/(?:Users|Volumes|home)\/[^"<>\r\n]*?\.xml\b/g))
    paths.add(path);
  return [...paths];
}

// Reads only the start of the file. Svara's own playlist exports are skipped.
export async function inspectXml(path) {
  let file;
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_BYTES) return null;
    file = await open(path, "r");
    const { buffer, bytesRead } = await file.read(
      Buffer.alloc(HEAD_BYTES),
      0,
      HEAD_BYTES,
      0,
    );
    const head = buffer.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, "");
    if (!/<DJ_PLAYLISTS[\s>]/.test(head)) return null;
    const product = /<PRODUCT\b[^>]*\bName="([^"]*)"/.exec(head)?.[1] || "";
    if (product.toLowerCase() === "svara") return null;
    const entries = /<COLLECTION\b[^>]*\bEntries="(\d+)"/.exec(head)?.[1];
    return {
      path,
      name: basename(path),
      modified: info.mtimeMs,
      size: info.size,
      tracks: entries === undefined ? null : Number(entries),
      product,
    };
  } catch {
    return null;
  } finally {
    await file?.close();
  }
}

async function xmlFiles(folder, levels, found, budget) {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries.slice(0, MAX_ENTRIES)) {
    if (budget.left <= 0) return;
    // Junctions such as Documents\My Music report as symbolic links.
    if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
    const path = join(folder, entry.name);
    if (entry.isFile() && /\.xml$/i.test(entry.name)) {
      budget.left--;
      found.push(path);
    } else if (entry.isDirectory() && levels > 0 && !/^(\$|node_modules$)/i.test(entry.name))
      await xmlFiles(path, levels - 1, found, budget);
  }
}

export async function discoverRekordboxXml(options = {}) {
  // TAAL_REKORDBOX_DISCOVERY=0 turns discovery off, for example in UI tests.
  if ((options.env ?? process.env).TAAL_REKORDBOX_DISCOVERY === "0") return [];
  const budget = { left: MAX_CHECKS };
  const candidates = await settingsPaths(options);
  for (const [folder, levels] of rekordboxFolders(options))
    await xmlFiles(folder, levels, candidates, budget);
  const seen = new Set(),
    results = [];
  for (const path of candidates) {
    const key = trackPathKey(path);
    if (seen.has(key)) continue;
    seen.add(key);
    const xml = await inspectXml(path);
    if (xml) results.push(xml);
  }
  return results
    .sort((a, b) => b.modified - a.modified)
    .slice(0, MAX_RESULTS);
}
