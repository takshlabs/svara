import { writeFileSync } from "node:fs";
import { join } from "node:path";

const resourceDir = process.argv[2];
if (!resourceDir) throw Error("Pass the desktop resources folder.");

const pairs = Object.entries({
  cloud: process.env.SVARA_CLOUD_URL,
  site: process.env.SVARA_SITE_URL,
  passKey: process.env.SVARA_PASS_KEY,
  googleClientId: process.env.SVARA_GOOGLE_CLIENT_ID,
  terms: process.env.SVARA_TERMS_URL,
  privacy: process.env.SVARA_PRIVACY_URL,
});
const config = Object.fromEntries(pairs.filter(([, value]) => value));
if (Object.keys(config).length) {
  for (const name of ["cloud", "site"]) {
    const url = new URL(config[name]);
    if (url.protocol !== "https:" || url.origin !== config[name])
      throw Error("Set an HTTPS origin for " + name);
  }
  for (const name of ["terms", "privacy"]) {
    if (!config[name]) continue;
    const url = new URL(config[name]);
    if (url.protocol !== "https:" || url.username || url.password)
      throw Error("Set an HTTPS URL for " + name);
  }
  const bytes = Buffer.from(config.passKey || "", "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== config.passKey)
    throw Error("Set SVARA_PASS_KEY to the Ed25519 public key.");
  if (config.googleClientId && !/^[0-9A-Za-z._-]+\.apps\.googleusercontent\.com$/.test(config.googleClientId))
    throw Error("Set SVARA_GOOGLE_CLIENT_ID to the Desktop app client ID.");
}
writeFileSync(join(resourceDir, "server", "release-config.json"), JSON.stringify(config));
