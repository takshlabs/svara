// Development only. Never use these keys or the console mailbox in production.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { parseEnv } from "node:util";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { generatePassKeys, randomToken } from "../cloud/crypto.mjs";
import { createCloud } from "../test/helpers/cloud.mjs";

const dir = process.env.SVARA_PREVIEW_DIR || "release";
const data = join(dir, "preview-data");
mkdirSync(data, { recursive: true, mode: 0o700 });
const file = join(dir, "local.env");
const url = "http://127.0.0.1:18780";
if (!existsSync(file)) {
  const { publicKey, privateKey } = await generatePassKeys();
  writeFileSync(
    file,
    [
      "PASS_PRIVATE_KEY=" + privateKey,
      "SVARA_PASS_KEY=" + publicKey,
      "SVARA_CLOUD_URL=" + url,
      "SVARA_SITE_URL=" + url,
    ].join("\n") + "\n",
    { flag: "wx", mode: 0o600 },
  );
}
const { PASS_PRIVATE_KEY, SVARA_PASS_KEY, SVARA_CLOUD_URL, SVARA_SITE_URL } =
  parseEnv(readFileSync(file, "utf8"));
if (
  !PASS_PRIVATE_KEY ||
  !SVARA_PASS_KEY ||
  SVARA_CLOUD_URL !== url ||
  SVARA_SITE_URL !== url
)
  throw Error("Use only the local preview settings.");
const secret = join(data, "auth");
if (!existsSync(secret))
  writeFileSync(secret, randomToken(), { flag: "wx", mode: 0o600 });
const cloud = await createCloud(
  {
    ASSETS: {
      fetch: () =>
        new Response(
          "Local test service. Use Settings in Svara to check your account. Online plan and device management are unavailable in this preview.",
        ),
    },
    CLOCK: Date.now,
    MAIL_PROVIDER: "log",
    DEV: "1",
    AUTH_SECRET: readFileSync(secret, "utf8"),
    PASS_PRIVATE_KEY,
  },
  data,
);
const server = await cloud.serve({ port: 18780 });
console.log(
  "Local account service",
  server.url,
  "\nUse a test address. Read sign-in codes here.",
);
if (!process.argv.includes("--service-only")) {
  const child = spawn(process.execPath, ["server/main.mjs"], {
    stdio: ["pipe", "inherit", "inherit"],
    env: {
      ...process.env,
      SVARA_PASS_KEY,
      SVARA_CLOUD_URL,
      SVARA_SITE_URL,
      TAAL_HOME: join(data, "library"),
      PORT: "18781",
      TAAL_REKORDBOX_DISCOVERY: "0",
      TAAL_PARENT: "1",
    },
  });
  child.on("exit", async (code) => {
    await server.close();
    process.exitCode = code ?? 0;
  });
  for (const signal of ["SIGTERM", "SIGINT"])
    process.on(signal, () => child.stdin.end());
}
