import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  statSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../server/account.mjs";
import { openVault, vaultHash } from "../server/vault.mjs";
import { createCloud } from "./helpers/cloud.mjs";
process.env.TAAL_VAULT = "memory";
const email = "vault@example.org",
  DAY = 864e5;

function memVault(available = true) {
  const map = new Map();
  return {
    map,
    available,
    get: (n) => map.get(n) ?? null,
    set: (n, v) => void map.set(n, v),
    delete: (n) => void map.delete(n),
  };
}
async function setup(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "svara-vault-"));
  const cloud = await createCloud(),
    server = await cloud.serve();
  const clock = { t: Date.UTC(2027, 0, 1), m: 0 };
  cloud.setNow(clock.t);
  t.after(async () => {
    await server.close();
    cloud.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const vault = memVault();
  const options = {
    dir,
    cloud: server.url,
    passKey: cloud.publicKey,
    now: () => clock.t,
    monotonic: () => clock.m,
    launch: () => {},
    checkMs: 20,
    vault,
    ...extra,
  };
  const account = new Account(options);
  const file = join(dir, "account.json");
  const login = async (a = account) => {
    await a.start(email);
    await a.verify(email, cloud.lastCode(email));
  };
  const read = () => JSON.parse(readFileSync(file, "utf8"));
  const edit = (change) => {
    const d = read();
    change(d);
    writeFileSync(file, JSON.stringify(d));
  };
  return { dir, cloud, server, clock, options, vault, account, login, file, read, edit };
}

test("openVault keeps names per data directory and memory vaults per directory", () => {
  const a = openVault({ dir: "/tmp/svara-a", mode: "memory" });
  const b = openVault({ dir: "/tmp/svara-b", mode: "memory" });
  a.set("seal", "x");
  assert.equal(openVault({ dir: "/tmp/svara-a", mode: "memory" }).get("seal"), "x");
  assert.equal(b.get("seal"), null);
  a.delete("seal");
  assert.equal(a.get("seal"), null);
  assert.match(vaultHash("/tmp/svara-a"), /^[0-9a-f]{16}$/);
  assert.notEqual(vaultHash("/tmp/svara-a"), vaultHash("/tmp/svara-b"));
  const none = openVault({ dir: "/tmp/svara-a", mode: "none" });
  assert.equal(none.available, false);
  none.set("token", "t");
  assert.equal(none.get("token"), "t");
});

test("a 0.8.1 file migrates into the vault without signing out", async (t) => {
  const { account: a, login, options, file, read } = await setup(t);
  await login();
  const { device, user, pass, lastClock } = read();
  writeFileSync(file, JSON.stringify({ device, token: a.token, user, pass, lastClock }));
  const vault = memVault();
  const b = new Account({ ...options, vault });
  assert.equal(b.status().state, "trial");
  assert(b.entitled());
  assert.equal(vault.get("token"), a.token);
  assert.match(vault.get("seal"), /^[A-Za-z0-9+/]{43}=$/);
  const saved = read();
  assert.equal(saved.v, 2);
  assert.equal(saved.token, undefined);
  assert.equal(typeof saved.mac, "string");
  assert.equal(saved.persistent, true);
  assert.equal(saved.device, device);
  assert(new Account({ ...options, vault }).entitled());
  // Writing a version 1 file again later is a downgrade, not a migration.
  writeFileSync(file, JSON.stringify({ device, token: a.token, user, pass, lastClock }));
  assert.equal(new Account({ ...options, vault }).status().state, "clock");
});

test("editing lastClock or usage locks until a successful refresh", async (t) => {
  const { login, options, read, edit, clock } = await setup(t);
  await login();
  clock.t += 3600e3;
  const a = new Account(options);
  clock.m += 30;
  a.status();
  assert.equal(a.usage, 30);
  a.save();
  const before = read();
  for (const change of [
    (d) => (d.lastClock -= DAY),
    (d) => (d.usage = 0),
    (d) => (d.mac = undefined),
  ]) {
    writeFileSync(options.dir + "/account.json", JSON.stringify(before));
    edit(change);
    const b = new Account(options);
    assert.equal(b.status().state, "clock");
    assert(!b.entitled());
    // Saving while locked must not seal the edited values.
    b.status();
    b.save();
    assert.equal(read().mac, undefined);
    assert.equal(new Account(options).status().state, "clock");
  }
  const b = new Account(options);
  await b.refresh();
  assert(b.entitled());
  assert.equal(b.usage, 0);
  assert(new Account(options).entitled());
});

test("deleting the seal locks, deleting the token too signs out", async (t) => {
  const { login, options, vault } = await setup(t);
  await login();
  vault.delete("seal");
  const a = new Account(options);
  assert.equal(a.status().state, "clock");
  await a.refresh();
  assert(a.entitled());
  assert(vault.get("seal"));
  vault.delete("seal");
  vault.delete("token");
  assert.equal(new Account(options).status().state, "signedOut");
});

test("a file copied to another library has no seal there", async (t) => {
  const { login, options, file } = await setup(t, { vault: undefined });
  await login();
  const other = mkdtempSync(join(tmpdir(), "svara-copy-"));
  t.after(() => rmSync(other, { recursive: true, force: true }));
  copyFileSync(file, join(other, "account.json"));
  const copied = { ...options, dir: other };
  assert.equal(new Account(copied).status().state, "signedOut");
  // Even with the token copied as well, the seal of the other library does not match.
  const token = openVault({ dir: options.dir }).get("token");
  assert(token);
  copyFileSync(file, join(other, "account.json"));
  openVault({ dir: other }).set("token", token);
  assert.equal(new Account(copied).status().state, "clock");
});

test("usage time ends offline access even with the wall clock rolled back", async (t) => {
  const { login, options, clock, server, vault } = await setup(t, {
    checkMs: 3600e3,
  });
  await login();
  await server.close();
  const a = new Account(options);
  await a.refresh();
  assert(a.offline && a.entitled());
  const { offlineUntil } = a.status();
  // A long gap counts at most two check intervals.
  clock.m += 30 * DAY;
  assert(a.entitled());
  assert.equal(a.usage, 2 * 3600e3);
  clock.t -= 1800e3;
  let hours = 0;
  while (a.entitled() && hours < 24 * 40) {
    clock.m += 3600e3;
    hours++;
  }
  assert(!a.entitled());
  assert.equal(a.status().state, "offline");
  assert(clock.t < offlineUntil);
  assert(hours < 24 * 40);
  // The usage survives a restart.
  const b = new Account({ ...options, vault });
  assert(!b.entitled());
});

test("a library database modified in the future locks until refresh", async (t) => {
  const { dir, login, options, clock } = await setup(t);
  const libraryFile = join(dir, "library.sqlite");
  writeFileSync(libraryFile, "x");
  const a = new Account({ ...options, libraryFile });
  await login(a);
  assert(a.entitled());
  const ahead = new Date(clock.t + 2 * 3600e3);
  utimesSync(libraryFile, ahead, ahead);
  assert.equal(a.status().state, "clock");
  await a.refresh();
  assert(a.entitled());
  assert(statSync(libraryFile).mtimeMs <= clock.t + 3600e3);
});

test("without a usable vault the session is memory-only", async (t) => {
  const vault = memVault(false);
  const { account: a, login, options, read } = await setup(t, { vault });
  await login();
  assert.equal(a.persistent, false);
  assert(a.entitled());
  assert.equal(vault.get("token"), null);
  assert.equal(read().token, undefined);
  assert.equal(read().persistent, false);
  assert(!JSON.stringify(read()).includes(a.token));
  assert.equal(
    new Account({ ...options, vault: memVault(false) }).status().state,
    "signedOut",
  );
});
