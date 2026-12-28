import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  statSync,
  existsSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../server/account.mjs";
import { createCloud } from "./helpers/cloud.mjs";
process.env.TAAL_VAULT = "memory";
const email = "local@example.org",
  DAY = 864e5;
async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "svara-account-"));
  const cloud = await createCloud(),
    server = await cloud.serve(),
    opened = [];
  const clock = { t: Date.UTC(2027, 0, 1) };
  cloud.setNow(clock.t);
  t.after(async () => {
    await server.close();
    cloud.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const options = {
    dir,
    cloud: server.url,
    site: "https://svara.test",
    passKey: cloud.publicKey,
    now: () => clock.t,
    launch: (u) => opened.push(u),
    checkMs: 20,
  };
  const account = new Account(options);
  const login = async () => {
    await account.start(email);
    await account.verify(email, cloud.lastCode(email));
  };
  return {
    dir,
    cloud,
    server,
    clock,
    options,
    account,
    login,
    opened,
    file: join(dir, "account.json"),
  };
}
test("without cloud the app writes no session", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "svara-none-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const a = new Account({ dir });
  assert.equal(a.enabled, false);
  assert(a.entitled());
  assert(!existsSync(join(dir, "account.json")));
});
test("sign-in, restart, offline expiry and timer", async (t) => {
  const { account: a, login, options, file, clock, server } = await setup(t);
  await login();
  assert.equal(a.status().state, "trial");
  assert(a.entitled());
  if (process.platform !== "win32")
    assert.equal(statSync(file).mode & 511, 384);
  await server.close();
  await a.refresh();
  assert(a.offline);
  assert(new Account(options).entitled());
  const flips = [];
  a.startTimers((v) => flips.push(v));
  clock.t += 14 * DAY;
  await new Promise((r) => setTimeout(r, 150));
  a.stopTimers();
  assert.deepEqual(flips, [false]);
  assert.equal(a.status().state, "offline");
  assert.equal(
    a.blockedMessage(),
    "Connect to the internet to keep using Srāva.",
  );
});
test("clock rollback locks until verified online", async (t) => {
  const { account: a, login, clock, options } = await setup(t);
  await login();
  clock.t += 72e5;
  a.status();
  clock.t -= 108e5;
  assert.equal(new Account(options).status().state, "clock");
  assert(!a.entitled());
  clock.t += 36e5;
  await a.refresh();
  assert(a.entitled());
});
test("edited pass and different device or user never unlock", async (t) => {
  const { login, options, file } = await setup(t);
  await login();
  const original = readFileSync(file, "utf8");
  for (const change of [
    (d) => (d.pass.payload += " "),
    (d) => (d.device += "x"),
    (d) => (d.user.id += "x"),
    (d) => (d.pass.sig = "bad"),
  ]) {
    const data = JSON.parse(original);
    change(data);
    writeFileSync(file, JSON.stringify(data));
    const a = new Account(options);
    assert.equal(a.status().state, "signedOut");
    assert(!a.entitled());
  }
});
test("revocation clears token but keeps device", async (t) => {
  const { account: a, login, cloud, file } = await setup(t);
  await login();
  cloud.db.exec("UPDATE sessions SET revoked=1");
  await a.refresh();
  const saved = JSON.parse(readFileSync(file));
  assert(!saved.token);
  assert.equal(saved.device, a.device);
  assert.equal(a.status().state, "signedOut");
});
test("incorrect code, fixed management URLs and expired trial", async (t) => {
  const { account: a, cloud, clock, opened } = await setup(t);
  a.open("devices");
  assert.deepEqual(opened, ["https://svara.test/account#devices"]);
  assert.throws(() => a.open("x"), /Unknown page/);
  await a.start(email);
  const code = cloud.lastCode(email);
  await assert.rejects(
    () => a.verify(email, code === "000000" ? "111111" : "000000"),
    /not right/,
  );
  await a.verify(email, code);
  cloud.advance(20 * DAY);
  clock.t += 20 * DAY;
  await a.refresh();
  assert.equal(a.status().state, "lapsed");
  assert.equal(
    a.blockedMessage(),
    "Your Srāva plan has ended. Renew to play and edit.",
  );
});
