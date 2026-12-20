import http from "node:http";
import { createReadStream, statSync } from "node:fs";
import { join, extname, basename, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Library } from "./library.mjs";
import { existsSync } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import { transition } from "./transition.mjs";
const conversions = new Map();
function fallback(t) {
  if (t.demo) return library.source(t);
  const dest = join(root, "audio", t.id + ".m4a");
  if (existsSync(dest)) return dest;
  if (!conversions.has(t.id)) {
    const temp = dest + ".part.m4a";
    const task = promisify(execFile)("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "aac,aiff,flac,mov,mp3,ogg,wav,wv,asf,ape,caf",
      "-i",
      t.path,
      "-vn",
      "-ac",
      "2",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-y",
      temp,
    ], { windowsHide: true })
      .then(() => rename(temp, dest))
      .then(() => dest)
      .catch(async (e) => {
        await unlink(temp).catch(() => {});
        throw e;
      })
      .finally(() => conversions.delete(t.id));
    conversions.set(t.id, task);
  }
  return conversions.get(t.id);
}
const mac = process.platform === "darwin",
  win = process.platform === "win32";
const desktopPipe = process.env.TAAL_DESKTOP_PIPE;
const desktopToken = process.env.TAAL_DESKTOP_TOKEN;
const desktopHost = "svara.invalid";
if (Boolean(desktopPipe) !== Boolean(desktopToken)) {
  throw new Error("The desktop pipe and token must be set together");
}
const dataDir = mac
  ? join(homedir(), "Library/Application Support")
  : process.env.LOCALAPPDATA || join(homedir(), ".local/share");
const previousLibrary = join(dataDir, "Taalsamhit");
const root = process.env.TAAL_HOME || (existsSync(join(previousLibrary, "library.sqlite"))
  ? previousLibrary
  : join(dataDir, "Svara"));
const library = new Library(root),
  uploads = new Map(),
  sources = new Map();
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
  const prompt = xml ? "Select a Rekordbox XML file" : "Select music for Svara";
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
          `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.${folder ? "FolderBrowserDialog" : "OpenFileDialog"}; ${xml ? "$d.Filter='Rekordbox XML (*.xml)|*.xml';" : folder ? "" : "$d.Multiselect=$true;"} if ($d.ShowDialog() -eq 'OK') { $d.${folder ? "SelectedPath" : "FileNames"} }`,
        ],
      ];
  try {
    const { stdout } = await promisify(execFile)(...command, {
      maxBuffer: 32e6,
      windowsHide: true,
    });
    return stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((path) => ({ path }));
  } catch (e) {
    if (e.stderr?.includes("-128")) return [];
    throw e;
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
function stream(req, res, path) {
  const size = statSync(path).size;
  res.setHeader(
    "Content-Type",
    mime[extname(path.pathname || path).toLowerCase()] ||
      "application/octet-stream",
  );
  res.setHeader("Accept-Ranges", "bytes");
  let start = 0,
    end = size - 1;
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
  if (range) {
    start = +range[1];
    if (range[2]) end = Math.min(+range[2], end);
    if (start > end) {
      res.writeHead(416);
      return res.end();
    }
    res.statusCode = 206;
    res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
  }
  res.setHeader("Content-Length", end - start + 1);
  if (req.method === "HEAD") return res.end();
  const reader = createReadStream(path, { start, end });
  res.on("close", () => reader.destroy());
  reader.on("error", () => res.destroy()).pipe(res);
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
    if (typeof trialGate !== "undefined" && await trialGate(req, res, p, root, body)) return;
    if (
      [
        "/",
        "/app.js",
        "/app.css",
        "/logo.svg",
        "/aeonik-fono-regular.otf",
        "/outfit-latin-wght-normal.woff2",
        "/geist-mono-latin-wght-normal.woff2",
      ].includes(p)
    )
      return stream(
        req,
        res,
        new URL(
          "../dist/" + (p === "/" ? "index.html" : p.slice(1)),
          import.meta.url,
        ),
      );
    if (p === "/preview")
      return stream(req, res, await fallback(library.get(q.get("id"))));
    if (p === "/audio" || p === "/art") {
      const t = library.get(q.get("id"));
      return stream(
        req,
        res,
        p === "/audio" ? library.source(t) : library.cover(t.id),
      );
    }
    if (req.headers["x-taal"] !== "1" || req.method !== "POST") {
      res.writeHead(404);
      return res.end();
    }
    res.setHeader("Content-Type", "application/json");
    const send = (value) => res.end(JSON.stringify(value ?? {}));
    if (p === "/upload") {
      const token = randomUUID();
      const file = await library.upload(req, basename(q.get("name")));
      const role = q.get("role");
      uploads.set(token, { ...file, role });
      return send({ token });
    }
    const b = await body(req);
    switch (p) {
      case "/save-mix":
        return send(library.saveMix(b));
      case "/transition":
        return await transition(library, b, res);
      case "/library":
        return send({
          ...library.library(),
          picker: mac || win || !!desktopPipe,
          job: library.job,
        });
      case "/refresh-collection":
        return send(library.refreshCollection());
      case "/audio-profiles":
        return send(library.backfillProfiles(b.id));
      case "/backup":
        return send({ path: library.snapshot() });
      case "/wave":
        return send(library.get(b.id).wave);
      case "/status":
        return send(library.job);
      case "/edit":
        return send(library.edit(b));
      case "/change":
        library.mutate(b);
        return send();
      case "/pick": {
        const role = b.mode === "music-folder" ? "music" : b.mode === "rekordbox-xml" ? "xml" : null;
        const mode = role ? b.mode : b.folder || b.mode === "folder" ? "folder" : "files";
        if (desktopPipe && req.headers["x-taal-picker-result"] !== "1") {
          res.setHeader("X-Taal-Picker", mode);
          return send([]);
        }
        const files = desktopPipe
          ? b.paths.filter((path) => typeof path === "string" && isAbsolute(path)).map((path) => ({ path }))
          : await pick(mode);
        if (role && files.length) {
          const { path } = files[0];
          const token = randomUUID();
          sources.set(token, { path, role });
          if (sources.size > 16) sources.delete(sources.keys().next().value);
          return send({ source: { token, name: basename(path) || path } });
        }
        return send(files.length ? await library.prepare(files) : null);
      }
      case "/review": {
        const selected = (b.sources || []).map((token) => sources.get(token));
        if (selected.includes(undefined)) throw Error("Select the import sources again.");
        for (const token of b.tokens || []) {
          const file = uploads.get(token);
          if (!file) throw Error("Select the import files again.");
          uploads.delete(token);
          selected.push(file);
        }
        return send(await library.prepare(selected));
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
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: e.message }));
  }
});
if (desktopPipe) {
  server.listen(desktopPipe, () => console.log("ready"));
} else {
  server.listen(Number(process.env.PORT ?? 5173), "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + server.address().port),
  );
}
if (process.env.TAAL_PARENT) {
  process.stdin.resume();
  process.stdin.on("end", () => process.exit());
}
