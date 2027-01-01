import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY } from "../cloud/entitlement.mjs";
import { adminSql } from "../cloud/admin.mjs";
import { cleanup } from "../cloud/cleanup.mjs";
import worker from "../cloud/worker.mjs";
import { createCloud } from "./helpers/cloud.mjs";
import { setupBilling } from "./helpers/cloud-billing.mjs";

const email = "dj@example.com";
const device = crypto.randomUUID();
async function remove(c, auth, address = email, verified = true) {
  if (verified) {
    c.advance(60_000);
    assert.equal((await c.call("POST", "/api/account/challenge", {
      ...auth, body: { purpose: "delete" },
    })).status, 200);
  }
  return c.call("POST", "/api/account/delete", {
    ...auth, body: { email: address, code: verified ? c.lastCode(auth.user.email) : undefined },
  });
}
test("account: delete the vault and sessions and keep the trial history", async () => {
  const c = await createCloud();
  const app = await c.signIn(email, { device });
  c.advance(60000);
  const web = await c.signIn(email);
  const item = {
    kind: "list",
    id: "a",
    base: 0,
    data: { name: "Morning" },
    deleted: false,
  };
  assert.equal(
    (await c.call("POST", "/api/sync", { ...app, body: { records: [item] } }))
      .status,
    200,
  );
  c.advance(60000);
  await c.call("POST", "/api/auth/start", { body: { email } });
  const wrong = await remove(c, web, "someone@example.com", false);
  assert.equal(wrong.status, 400);
  assert.equal(wrong.json.code, "confirm");
  assert.equal((await c.call("GET", "/api/sync", app)).json.records.length, 1);
  const result = await remove(c, web, " DJ@example.com ");
  assert.equal(result.status, 200);
  assert.match(result.headers.get("set-cookie"), /Max-Age=0/);
  for (const table of ["users", "sessions", "codes", "subscriptions"])
    assert.equal(c.db.prepare("SELECT count(*) AS n FROM " + table).get().n, 0);
  assert.equal((await c.call("GET", "/api/me", app)).status, 401);
  c.advance(60000);
  const next = await c.signIn(email, { device });
  assert.notEqual(next.user.id, app.user.id);
  assert.equal(
    (await c.call("GET", "/api/me", next)).json.entitlement.state,
    "lapsed",
  );
  assert.deepEqual((await c.call("GET", "/api/sync", next)).json.records, []);
});
test("account: cancel immediately and preserve the account if cancellation fails", async () => {
  const { cloud, auth, checkout, webhook, calls, fake } = await setupBilling();
  await checkout();
  await webhook("active", cloud.now() + DAY);
  fake.fail = true;
  const failed = await remove(cloud, auth, auth.user.email);
  assert.equal(failed.status, 502);
  assert.equal(failed.json.code, "billing");
  assert.equal(
    (await cloud.call("GET", "/api/me", auth)).json.entitlement.state,
    "active",
  );
  fake.fail = false;
  assert.equal((await remove(cloud, auth, auth.user.email)).status, 200);
  assert.deepEqual(calls.at(-1).body, { cancel_at_cycle_end: 0 });
  assert.equal((await cloud.call("GET", "/api/me", auth)).status, 401);
});
test("download: stream the configured release for each platform", async () => {
  for (const [platform, name, mime] of [
    ["mac", "Svara-Mac.dmg", "application/x-apple-diskimage"],
    [
      "windows",
      "Svara-Windows-Setup.exe",
      "application/vnd.microsoft.portable-executable",
    ],
  ]) {
    const body = new Uint8Array([0, 254, 1]);
    const env = {
      RELEASE: "v0.8.0",
      PACKAGES: {
        async get(key) {
          assert.equal(key, "releases/v0.8.0/" + name);
          return { size: body.length, body: new Response(body).body };
        },
      },
    };
    const response = await worker.fetch(
      new Request("https://svara.test/download/" + platform),
      env,
    );
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get("content-disposition"),
      'attachment; filename="' + name + '"',
    );
    assert.equal(response.headers.get("content-type"), mime);
    assert.equal(response.headers.get("content-length"), "3");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), body);
  }
});
test("download: return plain text when packages are unavailable and serve the website", async () => {
  for (const env of [
    {},
    { RELEASE: "v1" },
    { RELEASE: "v1", PACKAGES: { get: () => null } },
  ]) {
    const r = await worker.fetch(
      new Request("https://svara.test/download/mac"),
      env,
    );
    assert.equal(r.status, 404);
    assert.equal(await r.text(), "Svara is not available to download yet.");
  }
  const page = await worker.fetch(new Request("https://svara.test/pricing"), {
    ASSETS: { fetch: () => new Response("page") },
  });
  assert.equal(await page.text(), "page");
});
test("cleanup: remove only old codes, counters and sessions", async () => {
  const { env, db, now } = await createCloud();
  for (const [id, days, revoked] of [
    ["fresh", 0, 0],
    ["old", 211, 0],
    ["revoked", 31, 1],
    ["recent", 30, 1],
  ]) {
    const at = now() - days * DAY;
    db.prepare(
      "INSERT INTO sessions(id,user,kind,created,last_seen,revoked) VALUES (?,'u','web',?,?,?)",
    ).run(id, at, at, revoked);
    if (!revoked) {
      db.prepare(
        "INSERT INTO codes(email,digest,created,expires) VALUES (?,'digest',?,?)",
      ).run(id, at, at);
      db.prepare("INSERT INTO limits VALUES (?,?,1)").run(id, at);
    }
  }
  assert.deepEqual(await cleanup(env, now()), {
    codes: 1, googleFlows: 0, challenges: 0, refreshTokens: 0, checkoutLinks: 0,
    limits: 1,
    sessions: 2,
  });
  assert.deepEqual(
    db
      .prepare("SELECT id FROM sessions ORDER BY id")
      .all()
      .map((r) => r.id),
    ["fresh", "recent"],
  );
  assert.equal(db.prepare("SELECT email FROM codes").get().email, "fresh");
  assert.equal(db.prepare("SELECT k FROM limits").get().k, "fresh");
});
test("admin: validate and escape inputs, grant and revoke manual access", async () => {
  const c = await createCloud();
  const account = "o'neil@example.com";
  await c.signIn(account);
  const run = (action, value) =>
    c.db.prepare(adminSql([action, account, value], c.now())).get();
  assert.equal(run("status").email, account);
  assert.equal(run("extend-trial", "4").trial_end, c.now() + 18 * DAY);
  assert.equal(run("grant", "1").paid_until, c.now() + 30 * DAY);
  assert.equal(run("grant", "2").paid_until, c.now() + 90 * DAY);
  assert.equal(run("revoke").status, "lapsed");
  assert.equal(run("status").paid_until, c.now());
  for (const args of [
    ["grant", account, "0"],
    ["grant", account, "37"],
    ["grant", account, "1.5"],
    ["extend-trial", account, "91"],
    ["status", "bad"],
  ])
    assert.throws(() => adminSql(args, c.now()));
});
