import { Account } from "./account.mjs";
import { Sync } from "./sync.mjs";
import http from "node:http";
import { createReadStream } from "node:fs";
import { join, extname, basename, dirname, isAbsolute } from "node:path";
import { homedir, tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Library, writeUpload } from "./library.mjs";
import { existsSync, readFileSync, rmSync, appendFileSync, mkdtempSync } from "node:fs";
import { mkdtemp, rename, rm, stat, unlink } from "node:fs/promises";
import { transition } from "./transition.mjs";
import { analyzeTransitionDeck } from "./transition-analysis.mjs";
import { previewTrack } from "../src/grid.mjs";
import { discoverRekordboxXml } from "./rekordbox-discovery.mjs";
import { stopDecoders } from "./source.mjs";
import { manifest, trackPathKey } from "./formats.mjs";
import { killChildren, limiter, run } from "./processes.mjs";
import { canRestoreLibrary, exportLibrary, restoreLibrary } from "./library-transfer.mjs";
import { describe as describeLearn, learnInWorker, learnSettings } from "./learning.mjs";
import { decodeCanonicalPCM } from "./canonical-pcm.mjs";
import { measureCanonicalWave } from "./detail-wave.mjs";
const conversions = new Map();
const waveJobs = new Map();
const measureWave = limiter(1);
// The moving player waveform. One decode at a time; repeated requests for one track share it.
const detailJobs = new Map();
const measureDetail = limiter(1);
// Replaced after each stop so work can resume if the pilot is activated again.
let pilotWork = new AbortController();
// Each conversion runs its own FFmpeg. Two at a time keeps the machine responsive.
const conversionSlot = limiter(2);
const nativeDecodeSlot = limiter(1);
const nativeBufferLimit = 256 * 1024 * 1024;
let nativeLoad;
let nativeWave;
async function transcode(t, codec) {
  if (t.away) throw Error("Track is unavailable");
  if (t.demo) return library.source(t);
  const lossless = codec === "alac";
  const dest = join(root, "audio", t.id + (lossless ? ".alac.m4a" : ".m4a"));
  // Reuse a transcode only while it is at least as new as its source.
  const [cached, source] = await Promise.all([
    stat(dest).catch(() => null),
    stat(t.path).catch(() => null),
  ]);
  if (cached && (!source || cached.mtimeMs >= source.mtimeMs)) return dest;
  if (!conversions.has(dest)) {
    const temp = dest + ".part.m4a";
    const encoding = lossless
      ? ["-c:a", "alac", "-movflags", "+faststart"]
      : ["-ac", "2", "-c:a", "aac", "-b:a", "192k"];
    const task = conversionSlot(() =>
      run(
        "ffmpeg",
        [
          "-v",
          "error",
          "-nostdin",
          "-protocol_whitelist",
          "file",
          "-format_whitelist",
          "aac,aiff,flac,mov,mp3,ogg,wav,wv,asf,ape,caf",
          "-i",
          t.path,
          "-map",
          "0:a:0",
          "-vn",
          ...encoding,
          "-y",
          temp,
        ],
        // Conversion is faster than real time. A stalled source drive hits this limit.
        { timeout: Math.max(120e3, Math.ceil((Number(t.duration) || 600) * 1000)), signal: pilotWork.signal },
      ),
    )
      .then(() => rename(temp, dest))
      .then(() => dest)
      .catch(async (e) => {
        await unlink(temp).catch(() => {});
        throw e;
      })
      .finally(() => conversions.delete(dest));
    conversions.set(dest, task);
  }
  return conversions.get(dest);
}
const mac = process.platform === "darwin",
  win = process.platform === "win32";
const desktopPipe = process.env.TAAL_DESKTOP_PIPE;
const desktopToken = process.env.TAAL_DESKTOP_TOKEN;
const macPickerToken = mac ? process.env.TAAL_MAC_PICKER_TOKEN : undefined;
const nativeStaging = macPickerToken && process.env.TAAL_MAC_NATIVE_AUDIO === "1"
  ? mkdtempSync(join(tmpdir(), "srava-pcm-")) : null;
if (nativeStaging) process.on("exit", () => rmSync(nativeStaging, { recursive: true, force: true }));
const desktopHost = "svara.invalid";
if (Boolean(desktopPipe) !== Boolean(desktopToken)) {
  throw new Error("The desktop pipe and token must be set together");
}
const dataDir = mac
  ? join(homedir(), "Library/Application Support")
  : process.env.LOCALAPPDATA || join(homedir(), ".local/share");
const previousLibrary = join(dataDir, "Taalsamhit");
const dataRoot = process.env.TAAL_HOME || (existsSync(join(previousLibrary, "library.sqlite"))
  ? previousLibrary
  : join(dataDir, "Svara"));
const publicConfigFile = new URL("./release-config.json", import.meta.url);
const publicConfig = existsSync(publicConfigFile)
  ? JSON.parse(readFileSync(publicConfigFile, "utf8")) : {};
// A local preview must never connect the pilot library to a test account.
const root = process.env.TAAL_PARENT && process.env.SVARA_CLOUD_URL?.startsWith("http://127.0.0.1:")
  ? join(dataRoot, "Preview-0.8.0") : dataRoot;
const library = new Library(root),
  uploads = new Map(),
  sources = new Map(),
  sourceTokens = new Map();
function detailFor(id) {
  if (typeof id !== "string") throw Error("Select a track.");
  if (detailJobs.has(id)) return detailJobs.get(id);
  if (detailJobs.size >= 4 || restoring) return Promise.resolve(null);
  const signal = pilotWork.signal;
  const job = measureDetail(() => library.detailWave(id, signal)).finally(() => detailJobs.delete(id));
  detailJobs.set(id, job);
  return job;
}

async function transitionDeck(id) {
  const track = library.get(id);
  const detail = await detailFor(id).catch(() => null);
  return { detail, analysis: analyzeTransitionDeck(track, detail) };
}

let accountExport;
let backup, preparingBackup = false, restoring = false, reviewing = 0, learning = false;
const account = new Account({ dir: root, cloud: publicConfig.cloud ?? process.env.SVARA_CLOUD_URL,
  site: publicConfig.site ?? process.env.SVARA_SITE_URL,
  passKey: publicConfig.passKey ?? process.env.SVARA_PASS_KEY,
  googleClientId: publicConfig.googleClientId ?? process.env.SVARA_GOOGLE_CLIENT_ID,
  terms: publicConfig.terms ?? process.env.SVARA_TERMS_URL,
  privacy: publicConfig.privacy ?? process.env.SVARA_PRIVACY_URL,
  releaseSessions: true,
  libraryFile: join(root, "library.sqlite"),
  ...(macPickerToken && process.env.SVARA_NATIVE_GOOGLE === "1" && !process.env.TAAL_LAUNCH_LOG && {
    nativeGoogleLaunch: url => process.stdout.write("oauth-start " + url + "\n"),
    nativeGoogleCancel: () => process.stdout.write("oauth-cancel\n"),
  }),
  // The installed Windows app owns srava: links. After Google sign-in, the browser opens one to show the app again.
  ...(win && desktopPipe && process.env.SVARA_WINDOWS_RETURN === "1" && { googleReturnUrl: "srava://auth/return" }),
  // UI tests record browser launches (Google sign-in) instead of opening a browser.
  launch: process.env.TAAL_LAUNCH_LOG ? (u) => appendFileSync(process.env.TAAL_LAUNCH_LOG, u + "\n") : undefined });
const sync = account.enabled ? new Sync({ library, account }) : null;
account.startTimers(() => {});
startSync();
// Pulling lists during initial setup would prevent the user from restoring a backup.
function startSync() {
  if (!library.setting("setupPending")) sync?.start();
}
function accountInfo() {
  if (!account.enabled) return { enabled: false };
  return { enabled: true, signedIn: account.signedIn, email: account.user?.email,
    profile: account.user, autoOpen: library.setting("startupAutoOpen") === true,
    tracksReady: library.db.prepare("SELECT count(*) AS n FROM tracks WHERE path IS NOT NULL AND json_extract(data,'$.hidden') IS NOT 1").get().n,
    entitlement: account.status(), offline: account.offline, site: account.site, sync: sync.status(),
    persistent: account.persistent, vault: Boolean(account.vault?.available) };
}
function releaseBackup(item) {
  if (!item) return;
  item.expired = true;
  clearTimeout(item.timer);
  if (backup === item) backup = undefined;
  if (!item.readers) void rm(item.dir, { recursive: true, force: true }).catch(console.error);
}
function stopPilotWork() {
  stopDecoders();
  pilotWork.abort();
  nativeLoad?.abort();
  nativeWave = undefined;
  pilotWork = new AbortController();
  library.jobController?.abort();
  killChildren();
}
// The page refers to local files only through tokens the service issued for a picked or discovered path.
// One token per path, so repeated discovery does not push out a source the user picked.
function issueSource(path, role) {
  const key = role + "\0" + trackPathKey(path);
  let token = sourceTokens.get(key);
  if (token && sources.has(token)) sources.delete(token);
  else token = randomUUID();
  sources.set(token, { path, role, key });
  sourceTokens.set(key, token);
  while (sources.size > 64) {
    const [oldest, { key: stale }] = sources.entries().next().value;
    sources.delete(oldest);
    sourceTokens.delete(stale);
  }
  return token;
}
// Audio files can be long WAV or AIFF recordings. Playlists and collections stay small.
const uploadLimit = (name) =>
  manifest.test(name) ? 128 * 1024 * 1024 : 4 * 1024 * 1024 * 1024;
const uploadLifetime = 3600e3;
// Uploads that were never reviewed expire, and their copies go unless a track uses them.
// Expired copies wait here while a job runs, so they are removed on a later pass.
const expiredUploads = new Set();
function expireUploads() {
  const cutoff = Date.now() - uploadLifetime;
  for (const [token, file] of uploads) {
    if (file.created > cutoff) continue;
    uploads.delete(token);
    expiredUploads.add(file.path);
  }
  // A review the user abandoned must not block cleanup until the next launch.
  for (const [token, batch] of library.pending)
    if (batch.created && batch.created <= cutoff) library.pending.delete(token);
  if (!expiredUploads.size) return;
  if (library.job.busy || library.job.paused || library.pending.size || reviewing || restoring) return;
  for (const file of uploads.values()) expiredUploads.delete(file.path);
  // Stored paths can differ in case or Unicode form, so compare normalized keys.
  const used = new Set(
    library.db.prepare("SELECT path FROM tracks").all().map((row) => trackPathKey(row.path)),
  );
  for (const path of expiredUploads) {
    expiredUploads.delete(path);
    if (used.has(trackPathKey(path))) continue;
    try {
      rmSync(path, { force: true });
    } catch (error) {
      console.error("Cleanup skipped: " + error.message);
    }
  }
}
const mime = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".aac": "audio/aac",
  ".aiff": "audio/aiff",
  ".aif": "audio/aiff",
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
  ".otf": "font/otf",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
};
async function pick(mode) {
  const folder = mode === "folder" || mode === "music-folder";
  const xml = mode === "rekordbox-xml";
  const backup = mode === "library-backup";
  const prompt = xml ? "Select a Rekordbox XML file" : backup ? "Select a Svara library backup" : "Select music for Svara";
  const command = mac
    ? [
        "/usr/bin/osascript",
        [
          "-e",
          `set myFiles to choose ${folder ? "folder" : "file"}${xml ? ' of type {"public.xml"}' : ""} with prompt "${prompt}"${["folder", "files"].includes(mode) ? " with multiple selections allowed" : ""}
if class of myFiles is not list then set myFiles to {myFiles}
set output to ""
repeat with f in myFiles
 set output to output & POSIX path of f & linefeed
end repeat
return output`,
        ],
      ]
    : [
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.${folder ? "FolderBrowserDialog" : "OpenFileDialog"}; ${xml ? "$d.Filter='Rekordbox XML (*.xml)|*.xml';" : backup ? "$d.Filter='Svara library (*.svara)|*.svara';" : folder ? "" : "$d.Multiselect=$true;"} if ($d.ShowDialog() -eq 'OK') { $d.${folder ? "SelectedPath" : "FileNames"} }`,
        ],
      ];
  try {
    const { stdout } = await run(...command, {
      maxBuffer: 32e6,
    });
    return stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((path) => ({ path }));
  } catch (e) {
    if (e.stderr?.includes("-128")) return [];
    console.error("File chooser failed:", e.message);
    throw Error("Svara could not open the file chooser. Try again.");
  }
}
async function body(req) {
  let json = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    json += chunk;
    if (json.length > 16e6) throw Error("Request too large");
  }
  return JSON.parse(json || "{}");
}
async function stream(req, res, path) {
  // Async stat: a disconnected drive must not block every other request.
  let size;
  try {
    const info = await stat(path);
    if (!info.isFile()) throw Error();
    size = info.size;
  } catch {
    res.writeHead(404);
    return res.end();
  }
  // The player may have moved on while a preview was converting.
  if (res.destroyed) return;
  res.setHeader(
    "Content-Type",
    mime[extname(path.pathname || path).toLowerCase()] ||
      "application/octet-stream",
  );
  res.setHeader("Accept-Ranges", "bytes");
  let start = 0,
    end = size - 1;
  // A single first-last or suffix range. Multi-range requests receive the whole file.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = +range[1];
      if (range[2]) end = Math.min(+range[2], end);
    } else start = Math.max(0, size - +range[2]);
    if (start > end || (range[1] && range[2] && +range[2] < start)) {
      res.removeHeader("Content-Type");
      res.writeHead(416, { "Content-Range": "bytes */" + size });
      return res.end();
    }
    res.statusCode = 206;
    res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
  }
  res.setHeader("Content-Length", end - start + 1);
  // createReadStream rejects end -1, so an empty file needs no reader.
  if (req.method === "HEAD" || size === 0) return res.end();
  // pipeline closes the file when either side ends or fails, which releases Windows file locks.
  await pipeline(createReadStream(path, { start, end }), res).catch(() => {});
}
const server = http.createServer(async (req, res) => {
  try {
    const host = desktopPipe ? desktopHost : "127.0.0.1:" + server.address().port;
    const origin = desktopPipe ? "https://" + host : "http://" + req.headers.host;
    const allowedHost = desktopPipe
      ? req.headers.host === host && req.headers["x-taal-desktop"] === desktopToken
      : [host, host.replace("127.0.0.1", "localhost")].includes(req.headers.host);
    if (
      !allowedHost ||
      (req.headers.origin && req.headers.origin !== origin) ||
      req.headers["sec-fetch-site"] === "cross-site"
    ) {
      res.writeHead(403);
      return res.end();
    }
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    const { pathname: p, searchParams: q } = new URL(req.url, origin);
    // Only the trial packager injects this middleware.
    if (typeof trialGate !== "undefined" && await trialGate(req, res, p, root, body, stopPilotWork)) return;
    if (p === "/account-export" && req.method === "GET") {
      if (!accountExport || accountExport.id !== q.get("id") ||
          accountExport.user !== account.user?.id || !account.signedIn) {
        res.writeHead(404);
        return res.end();
      }
      const { data } = accountExport;
      accountExport = undefined;
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Content-Disposition": 'attachment; filename="Srava-account.json"',
      });
      return res.end(data);
    }
    if (p === "/library-backup" && (req.method === "GET" || req.method === "HEAD")) {
      if (!backup || q.get("id") !== backup.id) {
        res.writeHead(404);
        return res.end();
      }
      const current = backup;
      current.readers++;
      res.setHeader("Content-Disposition", 'attachment; filename="Svara-Library.svara"');
      try {
        return await stream(req, res, current.path);
      } finally {
        current.readers--;
        if (current.expired && !current.readers) releaseBackup(current);
      }
    }
    if (
      [
        "/",
        "/app.js",
        "/app.css",
        "/logo.svg",
        "/favicon.svg",
        "/aeonik-fono-regular.otf",
        "/outfit-latin-wght-normal.woff2",
        "/geist-mono-latin-wght-normal.woff2",
        "/bricolage-latin.woff2",
        "/bricolage-latin-ext.woff2",
        "/azeret-latin.woff2",
        "/azeret-latin-ext.woff2",
        "/JetBrainsMono.woff2",
        "/inter-latin-standard-normal.woff2",
      ].includes(p)
    )
      return await stream(
        req,
        res,
        new URL(
          "../dist/" + (p === "/" ? "index.html" : p.slice(1)),
          import.meta.url,
        ),
      );
    if (p === "/native-pcm") {
      if (req.method !== "GET" || !nativeStaging ||
          req.headers["x-taal-picker-token"] !== macPickerToken) {
        res.writeHead(404);
        return res.end();
      }
      nativeLoad?.abort();
      nativeWave = undefined;
      const controller = new AbortController();
      nativeLoad = controller;
      res.once("close", () => {
        if (!res.writableFinished) controller.abort();
      });
      return await nativeDecodeSlot(async () => {
        const signal = controller.signal;
        if (signal.aborted) return;
        const source = library.source(library.get(q.get("id")));
        const dir = await mkdtemp(join(nativeStaging, "track-"));
        const path = join(dir, "track.f32");
        try {
          const pcm = await decodeCanonicalPCM(source, path, signal, nativeBufferLimit);
          signal.throwIfAborted();
          const { sampleRate, channels, totalFrames } = pcm;
          if (channels > 2 || sampleRate < 8_000 || sampleRate > 384_000)
            throw Error("This PCM format is unavailable in the Mac transport.");
          const token = randomUUID();
          const measurement = measureCanonicalWave(path, pcm, signal).catch(() => null);
          nativeWave = { token, measurement };
          res.setHeader("X-Svara-Sample-Rate", sampleRate);
          res.setHeader("X-Svara-Channels", channels);
          res.setHeader("X-Svara-Frames", totalFrames);
          res.setHeader("X-Svara-Waveform", token);
          try {
            await stream(req, res, path);
          } finally {
            await measurement;
          }
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      });
    }
    if (p === "/preview")
      return await stream(req, res, await transcode(library.get(q.get("id")), "aac"));
    if (p === "/audio") {
      const t = library.get(q.get("id"));
      const source = library.source(t);
      const useAlac = q.get("format") === "alac" && extname(source).toLowerCase() === ".flac";
      return await stream(req, res, useAlac ? await transcode(t, "alac") : source);
    }
    if (p === "/art")
      return await stream(req, res, library.cover(library.get(q.get("id")).id));
    if (req.headers["x-taal"] !== "1" || req.method !== "POST") {
      res.writeHead(404);
      return res.end();
    }
    res.setHeader("Content-Type", "application/json");
    const send = (value) => res.end(JSON.stringify(value ?? {}));
    if (p === "/library-backup") {
      if (preparingBackup) throw Error("Wait for the current backup to finish.");
      preparingBackup = true;
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      let dir;
      try {
        dir = await mkdtemp(join(root, ".backup-"));
        const path = await exportLibrary(library, dir, controller.signal);
        controller.signal.throwIfAborted();
        releaseBackup(backup);
        const id = randomUUID();
        const ready = { id, dir, path, readers: 0 };
        ready.timer = setTimeout(() => releaseBackup(ready), 15 * 60_000).unref();
        backup = ready;
        return send({ url: "/library-backup?id=" + id });
      } catch (error) {
        if (dir) await rm(dir, { recursive: true, force: true });
        throw error;
      } finally {
        preparingBackup = false;
      }
    }
    if (p === "/library-restore") {
      if (restoring || !canRestoreLibrary(library))
        throw Error("Restore the backup during setup in a new Svara library.");
      restoring = true;
      sync?.stop();
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      let dir;
      try {
        const token = q.get("source");
        let path;
        if (token) {
          const selected = sources.get(token);
          if (selected?.role !== "backup") throw Error("Select the library backup again.");
          path = selected.path;
          req.resume();
        } else {
          dir = await mkdtemp(join(root, ".upload-"));
          path = join(dir, "library.svara");
          await writeUpload(path, [req], controller.signal);
        }
        return send(await restoreLibrary(library, path, controller.signal));
      } finally {
        restoring = false;
        startSync();
        if (dir) await rm(dir, { recursive: true, force: true });
      }
    }
    if (p === "/upload") {
      expireUploads();
      const name = basename(q.get("name") || "");
      const limit = uploadLimit(name);
      if (Number(req.headers["content-length"]) > limit) {
        res.writeHead(413, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "This file is too large to import." }));
      }
      const token = randomUUID();
      const file = await library.upload(req, name, limit);
      const role = q.get("role");
      uploads.set(token, { ...file, role, created: Date.now() });
      return send({ token });
    }
    const b = await body(req);
    if (restoring && ["/import", "/import-control", "/change", "/edit", "/save-mix", "/track-bitrates", "/relocate", "/refresh-collection", "/audio-profiles"].includes(p))
      throw Error("Wait for the library restore to finish.");
    if (p.startsWith("/account/") && !account.enabled) {
      res.statusCode = 404;
      return send({ error: "Accounts are not enabled in this build." });
    }
    if (restoring && p.startsWith("/account/")) throw Error("Wait for the library restore to finish.");
    switch (p) {
      case "/account": return send(accountInfo());
      case "/account/config": return send(await account.config());
      case "/account/startup":
        if (!account.signedIn) throw Error("Sign in to change this setting.");
        library.setting("startupAutoOpen", b.autoOpen === true);
        return send(accountInfo());
      case "/account/persistence":
        if (!account.signedIn) throw Error("Sign in to change this setting.");
        account.setPersistent(b.persistent === true);
        return send(accountInfo());
      case "/account/google/fallback":
        if (!macPickerToken || req.headers["x-taal-picker-token"] !== macPickerToken) throw Error("Open Google from the Srāva window.");
        await account.reopenGoogle();
        return send(accountInfo());
      case "/account/google/reopen": await account.reopenGoogle(); return send(accountInfo());
      case "/account/google/link": await account.google(undefined, true); return send(await account.profile());
      case "/account/profile": return send(await account.profile());
      case "/account/profile/save": return send(await account.profile({ displayName: b.displayName, avatar: b.avatar }));
      case "/account/devices": return send(await account.cloudData("GET", "/api/devices"));
      case "/account/devices/revoke": {
        await account.post("devices/revoke", { id: b.id });
        return send(await account.cloudData("GET", "/api/devices"));
      }
      case "/account/challenge": return send(await account.post("account/challenge", { purpose: b.purpose }));
      case "/account/password/change":
        return send(await account.post("me/change-password", { currentPassword: b.currentPassword, password: b.password }));
      case "/account/password/set":
        return send(await account.post("me/set-password", { code: b.code, password: b.password }));
      case "/account/delete":
        await account.post("account/delete", { email: b.email, code: b.code });
        accountExport = undefined;
        sync.stop();
        account.signOutLocal();
        startSync();
        return send(accountInfo());
      case "/account/export": {
        const user = account.user?.id;
        const data = await account.post("account/export");
        if (!user || user !== account.user?.id) throw Error("The account changed. Try again.");
        const id = randomUUID();
        accountExport = { id, user, data: JSON.stringify(data, null, 2) };
        setTimeout(() => { if (accountExport?.id === id) accountExport = undefined; }, 60_000).unref();
        return send({ url: "/account-export?id=" + id });
      }
      case "/account/billing": return send(await account.cloudData("GET", "/api/billing"));
      case "/account/billing/sync": {
        const billing = await account.post("billing/sync");
        await account.refresh();
        return send(billing);
      }
      case "/account/billing/checkout":
        await account.openBilling("create-subscription", { planId: b.planId });
        return send({ ok: true });
      case "/account/billing/retry":
        await account.openBilling("retry");
        return send({ ok: true });
      case "/account/billing/receipt":
        await account.openBilling("open-receipt", { id: b.id });
        return send({ ok: true });
      case "/account/billing/action":
        return send(await account.billingAction(b.action, b.planId));
      case "/account/start": await account.start(b.email); return send(accountInfo());
      case "/account/signup/start": await account.signUpStart(b.email); return send(accountInfo());
      case "/account/reset/start": await account.resetStart(b.email); return send(accountInfo());
      case "/account/google/cancel": account.cancelGoogle(); return send(accountInfo());
      case "/account/verify":
      case "/account/password":
      case "/account/signup/finish":
      case "/account/reset/finish":
      case "/account/google": {
        const keep = b.persistent !== false;
        if (p === "/account/verify") await account.verify(b.email, b.code, keep);
        else if (p === "/account/password") await account.signIn(b.email, b.password, keep);
        else if (p === "/account/signup/finish") await account.signUpFinish(b.email, b.code, b.password, keep);
        else if (p === "/account/reset/finish") await account.resetFinish(b.email, b.code, b.password, keep);
        else await account.google(keep);
        if (!library.setting("setupPending")) void sync.run();
        return send(accountInfo());
      }
      case "/account/sync":
        if (library.setting("setupPending")) throw Error("Finish library setup before you sync.");
        if (!account.status().features?.includes("cloudSync")) throw Error("Cloud sync requires Pro.");
        await sync.run();
        return send(accountInfo());
      case "/account/open": await account.open(b.page); return send(accountInfo());
      case "/account/refresh": await account.refresh(); return send(accountInfo());
      case "/account/redeem": await account.redeem(b.code); return send(accountInfo());
      case "/account/signout":
        accountExport = undefined;
        sync.stop();
        await account.signOut();
        startSync();
        return send(accountInfo());
      case "/save-mix":
        return send(library.saveMix(b));
      case "/transition": {
        const decks = b.checkGrid && await Promise.all([b.from, b.to].map(async id => {
          const { analysis } = await transitionDeck(id);
          return previewTrack(library.get(id), analysis);
        }));
        if (!res.destroyed) await transition(library, b, res, decks || undefined);
        return;
      }
      case "/track-bitrates":
        return send(await library.backfillBitrates());
      case "/library": {
        const rekordboxXml = await library.rekordboxStatus();
        return send({
          ...library.library(),
          picker: mac || win || !!desktopPipe,
          job: library.job,
          rekordboxXml,
        });
      }
      case "/rekordbox-exports": {
        const linked = library.setting("rekordboxXml")?.path;
        const found = await discoverRekordboxXml();
        return send(
          found.map(({ path, name, modified, tracks }) => ({
            token: issueSource(path, "xml"),
            name,
            folder: basename(dirname(path)),
            modified,
            tracks,
            linked: !!linked && trackPathKey(linked) === trackPathKey(path),
          })),
        );
      }
      case "/relocate":
        return send(await library.relocate(b));
      case "/source-sync":
        return send(library.setSourceSync(b));
      case "/source-review":
        return send(await library.reviewSource(b.id));
      case "/source-scan": {
        const job = await library.scanSources();
        return send({ job, sourceSync: library.sourceSync(), rekordbox: await library.rekordboxStatus() });
      }
      case "/rekordbox-status":
        return send(await library.rekordboxStatus());
      case "/rekordbox-update":
        return send(await library.rekordboxUpdate());
      case "/refresh-collection":
        return send(library.refreshCollection());
      case "/reveal": {
        if (!mac && !win) throw Error("Reveal requires macOS or Windows.");
        const path = library.source(library.get(b.id));
        if (!path || !isAbsolute(path) || !existsSync(path)) throw Error("File unavailable.");
        if (mac) await run("/usr/bin/open", ["-R", path]);
        else
          // Explorer parses /select,"path" itself and exits with 1 after it hands off the window.
          await run(
            join(process.env.SystemRoot || "C:\\Windows", "explorer.exe"),
            [`/select,"${path}"`],
            { windowsHide: false, windowsVerbatimArguments: true },
          ).catch((e) => {
            if (e.code !== 1) throw e;
          });
        return send({ ok: true });
      }
      case "/audio-profiles":
        return send(library.backfillProfiles(b.id, b.force === true));
      case "/sound":
        return send(library.backfillSound());
      case "/sound-vectors":
        return send(library.soundVectors());
      case "/backup":
        return send({ path: library.snapshot() });
      case "/learn": {
        if (learning) throw Error("Svara is already learning from your playlists.");
        const skip = Array.isArray(b.skip)
          ? b.skip.filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim())
          : undefined;
        learning = true;
        try {
          // Stop learning when the page goes away or the pilot ends, instead of running for minutes.
          const closed = new AbortController();
          res.once("close", () => closed.abort());
          const result = await learnInWorker(library.dir, skip, undefined,
            AbortSignal.any([pilotWork.signal, closed.signal]));
          for (const [k, v] of learnSettings(result)) library.setting(k, v);
          return send({ result, text: describeLearn(result) });
        } finally {
          learning = false;
        }
      }
      case "/wave": {
        const t = library.get(b.id);
        return send(b.rgb ? { wave: t.wave, rgb: t.waveColors?.full } : t.wave);
      }
      case "/waveform-colors": {
        if (typeof b.id !== "string") throw Error("Select a track.");
        if (waveJobs.has(b.id)) return send(await waveJobs.get(b.id));
        if (waveJobs.size >= 8 || restoring) return send(null);
        const signal = pilotWork.signal;
        const job = measureWave(() => library.measureWaveform(b.id, signal))
          .finally(() => waveJobs.delete(b.id));
        waveJobs.set(b.id, job);
        return send(await job);
      }
      case "/native-wave": {
          const wave = nativeWave;
        if (!nativeStaging || restoring || !wave || b.token !== wave.token) return send(null);
        const data = await wave.measurement;
        return send(wave === nativeWave ? data : null);
      }
      case "/wave-detail":
        return send(await detailFor(b.id));
      case "/transition-deck":
        return send(await transitionDeck(b.id));
      case "/status":
        return send(library.job);
      case "/edit":
        return send(library.edit(b));
      case "/change":
        if (preparingBackup && b.action === "remove")
          throw Error("Wait for the library backup to finish before removing tracks.");
        library.mutate(b);
        if (b.action === "complete-setup") startSync();
        return send();
      case "/import-control":
        return send(library.controlImport(b.action));
      case "/pick": {
        const role = b.mode === "music-folder" ? "music" : b.mode === "rekordbox-xml" ? "xml" :
          b.mode === "library-backup" ? "backup" : null;
        const mode = role ? b.mode : b.folder || b.mode === "folder" ? "folder" : "files";
        if (desktopPipe && req.headers["x-taal-picker-result"] !== "1") {
          res.setHeader("X-Taal-Picker", mode);
          return send([]);
        }
        if (macPickerToken && req.headers["x-taal-picker-token"] !== macPickerToken) {
          res.statusCode = 403;
          return send({ error: "Select the file or folder from the Svara window." });
        }
        const files = desktopPipe || macPickerToken
          ? (Array.isArray(b.paths) ? b.paths : [])
            .filter((path) => typeof path === "string" && isAbsolute(path))
            .map((path) => ({ path }))
          : await pick(mode);
        if (role && files.length) {
          const { path } = files[0];
          const token = issueSource(path, role);
          return send({ source: { token, name: basename(path) || path } });
        }
        return send(files.length ? await library.prepare(files) : null);
      }
      case "/review": {
        const { sources: picked = [], tokens = [] } = b;
        if (!Array.isArray(picked) || !Array.isArray(tokens) ||
            !(picked.length || tokens.length) || new Set(tokens).size !== tokens.length)
          throw Error("Select the import files again.");
        const selected = picked.map((token) => sources.get(token));
        if (selected.some((file) => !file || file.role === "backup"))
          throw Error("Select the import sources again.");
        const copied = tokens.map((token) => uploads.get(token));
        if (copied.some((file) => !file || file.created <= Date.now() - uploadLifetime))
          throw Error("Select the import files again.");
        reviewing++;
        try {
          return send(await library.prepare([...selected, ...copied]));
        } finally {
          reviewing--;
        }
      }
      case "/import":
        library.start(b);
        return send();
      case "/export": {
        const data = library.export(b);
        return send({
          data: Buffer.isBuffer(data) ? data.toString("base64") : data,
        });
      }
      default:
        throw Error("Unknown command");
    }
  } catch (e) {
    if (res.headersSent) return res.destroy();
    // Media requests come from <audio> and <img>. A bare status avoids leaking file paths.
    if (req.method !== "POST") {
      res.writeHead(/unavailable|ENOENT/.test(e.message) ? 404 : 500);
      return res.end();
    }
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: e.message }));
  }
});
server.on("error", (error) => {
  // For example another service already owns the port or pipe.
  console.error(`Svara could not listen: ${error.code || error.message}`);
  shutdown(2);
});
if (desktopPipe) {
  server.listen(desktopPipe, () => console.log("ready"));
} else {
  server.listen(Number(process.env.PORT ?? 5173), "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + server.address().port),
  );
}
let stopping = false;
// End helpers, stop accepting requests, and close the database so WAL is checkpointed.
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  account.stopTimers();
  sync?.stop();
  killChildren();
  server.close();
  // A session the user chose not to keep is signed out (bounded to about 2 seconds).
  await account.shutdown().catch(() => {});
  try {
    // Refreshes query planner statistics for tables that changed a lot; cheap when nothing did.
    library.db.exec("PRAGMA optimize");
    library.db.close();
  } catch {}
  process.exit(code);
}
process.on("SIGTERM", () => shutdown());
process.on("SIGINT", () => shutdown());
process.on("unhandledRejection", (error) => {
  console.error("Unhandled rejection:", error);
});
process.on("uncaughtException", (error) => {
  console.error("Svara stopped after an unexpected error:", error);
  shutdown(1);
});
if (process.env.TAAL_PARENT) {
  process.stdin.resume();
  process.stdin.on("end", () => shutdown());
}
