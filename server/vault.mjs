// Secrets for the desktop account (session token and file seal) live in the OS vault: Keychain on
// macOS, Credential Manager on Windows. Names carry a hash of the data directory, so preview and
// test libraries never share secrets with the real one.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const service = "com.takshlabs.svara";
const memories = new Map();
const load = createRequire(import.meta.url);

export function vaultHash(dir) {
  return createHash("sha256")
    .update(resolve(dir))
    .digest("hex")
    .slice(0, 16);
}

function memoryVault(entries, available) {
  return {
    available,
    get: (name) => entries.get(name) ?? null,
    set: (name, value) => void entries.set(name, String(value)),
    delete: (name) => void entries.delete(name),
  };
}

// mode "memory" (or TAAL_VAULT=memory) keeps secrets in this process, shared per data directory,
// so tests can restart an Account. mode "none" behaves like a computer without a usable vault.
export function openVault({ dir, mode = process.env.TAAL_VAULT }) {
  const hash = vaultHash(dir);
  if (mode === "memory") {
    if (!memories.has(hash)) memories.set(hash, new Map());
    return memoryVault(memories.get(hash), true);
  }
  let Entry;
  try {
    if (mode === "none") throw Error("No vault");
    ({ Entry } = load("@napi-rs/keyring"));
    new Entry(service, "probe:" + hash).getPassword();
  } catch {
    return memoryVault(new Map(), false);
  }
  const entry = (name) => new Entry(service, name + ":" + hash);
  return {
    available: true,
    get(name) {
      try {
        return entry(name).getPassword() ?? null;
      } catch {
        return null;
      }
    },
    set(name, value) {
      entry(name).setPassword(String(value));
    },
    delete(name) {
      try {
        entry(name).deletePassword();
      } catch {}
    },
  };
}
