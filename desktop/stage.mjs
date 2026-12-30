import { build } from "esbuild";
import { join, isAbsolute, resolve } from "node:path";
import { readFileSync, writeFileSync, cpSync, existsSync } from "node:fs";
import { digest } from "../licensing/access.mjs";
const out = process.argv[2];
if (!out || !isAbsolute(out) || existsSync(join(out, "server/main.mjs")))
  throw Error("Provide a fresh absolute staging directory");
const endpoint = process.env.TRIAL_URL || "";
if (
  endpoint &&
  !/^https:\/\/[a-z0-9.-]+$/.test(endpoint) &&
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint)
)
  throw Error("Expected HTTPS origin");
const cloud = process.env.SVARA_CLOUD_URL;
const site = process.env.SVARA_SITE_URL;
const key = process.env.SVARA_PASS_KEY;
// Public OAuth client id of the Google "Desktop app" client. Optional: without it the app hides Google sign-in.
const googleClientId = process.env.SVARA_GOOGLE_CLIENT_ID || "";
if (googleClientId && !/^[0-9A-Za-z._-]+\.apps\.googleusercontent\.com$/.test(googleClientId))
  throw Error("SVARA_GOOGLE_CLIENT_ID");
if (cloud) {
  if (endpoint) throw Error("Set TRIAL_URL or SVARA_CLOUD_URL, not both");
  for (const [name, value] of Object.entries({
    SVARA_CLOUD_URL: cloud,
    SVARA_SITE_URL: site,
  }))
    if (
      !value ||
      !/^https:\/\/[a-z0-9.-]+$|^http:\/\/127\.0\.0\.1:\d+$/.test(value) ||
      new URL(value).origin !== value
    )
      throw Error(name);
  if (
    !key ||
    Buffer.from(key, "base64").length !== 32 ||
    Buffer.from(key, "base64").toString("base64") !== key
  )
    throw Error("SVARA_PASS_KEY");
}
if (!cloud && !endpoint)
  console.warn("QA only: invite service not configured. Do not distribute.");
const version = await digest(readFileSync("dist/app.js", "utf8"));
await build({
  entryPoints: [
    "server/main.mjs",
    "server/mix.mjs",
    "server/analyze.mjs",
    "server/parse-library.mjs",
    "server/learn.mjs",
  ],
  outdir: join(out, "server"),
  outExtension: { ".js": ".mjs" },
  bundle: true,
  format: "esm",
  platform: "node",
  packages: "external",
  minify: true,
  ...(cloud
    ? {
        define: {
          "process.env.SVARA_CLOUD_URL": JSON.stringify(cloud),
          "process.env.SVARA_SITE_URL": JSON.stringify(site),
          "process.env.SVARA_PASS_KEY": JSON.stringify(key),
          "process.env.SVARA_GOOGLE_CLIENT_ID": JSON.stringify(googleClientId),
        },
      }
    : {
        inject: [resolve("desktop/gate.mjs")],
        define: {
          TRIAL_URL: JSON.stringify(endpoint),
          TRIAL_VERSION: JSON.stringify(version),
        },
      }),
});
// The OS vault binding loads lazily from resources/node_modules; the service runs without it.
const keyring = [
  "node_modules/@napi-rs/keyring",
  "node_modules/@napi-rs/keyring-darwin-arm64",
  "node_modules/@napi-rs/keyring-win32-x64-msvc",
].filter((p, i) => i === 0 || existsSync(p));
for (const p of [
  ...keyring,
  "node_modules/@xmldom/xmldom",
  "node_modules/fft.js",
  "dist/app.js.LEGAL.txt",
  "dist/logo.svg",
  "dist/favicon.svg",
  "dist/geist-mono-latin-wght-normal.woff2",
  "dist/outfit-latin-wght-normal.woff2",
  "dist/inter-latin-standard-normal.woff2",
  "dist/inter-LICENSE.txt",
  "dist/bricolage-latin.woff2",
  "dist/bricolage-latin-ext.woff2",
  "dist/azeret-latin.woff2",
  "dist/azeret-latin-ext.woff2",
  "dist/bricolage-grotesque-LICENSE.txt",
  "dist/azeret-mono-LICENSE.txt",
  "dist/JetBrainsMono.woff2",
  "dist/jetbrains-mono-LICENSE.txt",
  "dist/geist-mono-LICENSE.txt",
  "dist/outfit-LICENSE.txt",
])
  cpSync(p, join(out, p), { recursive: true });
// Do not redistribute the owner's commercial typeface or optional model.
const dist = join(out, "dist");
if (cloud) cpSync("dist/app.js", join(dist, "app.js"));
writeFileSync(
  join(dist, "app.css"),
  readFileSync("dist/app.css", "utf8")
    .replace(/@font-face\{[^}]*aeonik-fono[^}]*\}/i, "")
    .replaceAll("Aeonik Fono", "Outfit"),
);
writeFileSync(
  join(dist, "index.html"),
  readFileSync("dist/index.html", "utf8")
    .replace(/<link\s+rel="preload"[^>]*>/, "")
    .replace(
      '<script src="/app.js"',
      cloud
        ? '<script src="/app.js"'
        : '<script src="/trial.js"></script><script src="/app.js"',
    ),
);
