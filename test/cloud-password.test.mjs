import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { argon2id } from "hash-wasm";
import { createCloud } from "./helpers/cloud.mjs";
import {
  DUMMY_HASH,
  checkPassword,
  hashPassword,
  verifyPassword,
} from "../cloud/password.mjs";

const EMAIL = "ada@example.com";
const PASSWORD = "correct horse battery";
const HOUR = 3_600_000;
const INCORRECT = {
  error: "Email or password is incorrect.",
  code: "password",
};

const start = (cloud, email, purpose) =>
  cloud.call("POST", "/api/auth/start", {
    body: purpose === undefined ? { email } : { email, purpose },
  });

const passwordSignIn = (cloud, body, headers) =>
  cloud.call("POST", "/api/auth/password", { body, headers });

// Asks for a code and verifies it with a password: sign-up, or reset when the account has one.
async function withCode(
  cloud,
  email,
  password,
  extra = {},
  purpose = "signup",
) {
  assert.equal((await start(cloud, email, purpose)).status, 200);
  return cloud.call("POST", "/api/auth/verify", {
    body: { email, code: cloud.lastCode(email), password, ...extra },
  });
}

test("password: hashes are Argon2id PHC strings with the agreed parameters", async () => {
  const one = await hashPassword(PASSWORD);
  const two = await hashPassword(PASSWORD);
  assert.match(
    one,
    /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
  );
  assert.notEqual(one, two);
  assert.equal(one.includes(PASSWORD), false);
  assert.deepEqual(await verifyPassword(one, PASSWORD), {
    ok: true,
    rehash: false,
  });
  assert.deepEqual(await verifyPassword(one, PASSWORD + "!"), {
    ok: false,
    rehash: false,
  });
  assert.deepEqual(await verifyPassword("not a hash", PASSWORD), {
    ok: false,
    rehash: false,
  });
  assert.match(DUMMY_HASH, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  const old = await argon2id({
    password: PASSWORD,
    salt: new Uint8Array(16),
    parallelism: 1,
    iterations: 1,
    memorySize: 1024,
    hashLength: 32,
    outputType: "encoded",
  });
  assert.deepEqual(await verifyPassword(old, PASSWORD), {
    ok: true,
    rehash: true,
  });
});

test("password: checkPassword", () => {
  assert.equal(
    checkPassword("a".repeat(9), EMAIL),
    "Use at least 10 characters.",
  );
  assert.equal(
    checkPassword("a".repeat(129), EMAIL),
    "Use at most 128 characters.",
  );
  assert.equal(
    checkPassword(EMAIL, EMAIL),
    "Your password cannot be your email address.",
  );
  assert.equal(
    checkPassword(" Ada@Example.com ", EMAIL),
    "Your password cannot be your email address.",
  );
  assert.equal(checkPassword(undefined, EMAIL), "Use at least 10 characters.");
  assert.equal(checkPassword("a".repeat(10), EMAIL), null);
  assert.equal(checkPassword("a".repeat(128), EMAIL), null);
  // Characters, not UTF-16 units.
  assert.equal(checkPassword("🎵".repeat(10), EMAIL), null);
});

test("password: sign-up with a code stores the password and a session", async () => {
  const cloud = await createCloud();
  const started = await start(cloud, EMAIL, "signup");
  assert.equal(started.status, 200);
  assert.equal(cloud.mailbox.at(-1).subject, "Svara account code");
  const device = randomUUID();
  const res = await cloud.call("POST", "/api/auth/verify", {
    body: {
      email: EMAIL,
      code: cloud.lastCode(EMAIL),
      password: PASSWORD,
      device,
      name: "Studio",
      platform: "windows",
      persistent: false,
    },
  });
  assert.equal(res.status, 200);
  assert.ok(res.json.token);
  assert.equal(res.json.entitlement.state, "trial");
  const user = cloud.db
    .prepare("SELECT id FROM users WHERE email = ?")
    .get(EMAIL);
  const row = cloud.db
    .prepare("SELECT hash, updated FROM passwords WHERE user = ?")
    .get(user.id);
  assert.match(row.hash, /^\$argon2id\$/);
  assert.equal(row.hash.includes(PASSWORD), false);
  assert.equal(row.updated, cloud.now());
  const session = cloud.db
    .prepare("SELECT persistent, device FROM sessions")
    .get();
  assert.deepEqual({ ...session }, { persistent: 0, device });
});

test("password: weak passwords are refused before the code is spent", async () => {
  const cloud = await createCloud();
  assert.equal((await start(cloud, EMAIL, "signup")).status, 200);
  const code = cloud.lastCode(EMAIL);
  for (const password of ["short", "a".repeat(129), EMAIL]) {
    const res = await cloud.call("POST", "/api/auth/verify", {
      body: { email: EMAIL, code, password, device: randomUUID() },
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, "weak");
  }
  const ok = await cloud.call("POST", "/api/auth/verify", {
    body: { email: EMAIL, code, password: PASSWORD, device: randomUUID() },
  });
  assert.equal(ok.status, 200);
});

test("password: sign in with a password, in the app and on the web", async () => {
  const cloud = await createCloud();
  await withCode(cloud, EMAIL, PASSWORD, { device: randomUUID() });

  const app = await passwordSignIn(cloud, {
    email: " Ada@Example.com ",
    password: PASSWORD,
    device: randomUUID(),
    name: "Laptop",
    platform: "mac",
  });
  assert.equal(app.status, 200);
  assert.deepEqual(Object.keys(app.json).sort(), [
    "entitlement",
    "token",
    "user",
  ]);
  assert.equal(app.json.user.email, EMAIL);
  assert.equal(app.json.entitlement.state, "trial");
  assert.equal(app.headers.get("set-cookie"), null);
  const me = await cloud.call("GET", "/api/me", { token: app.json.token });
  assert.equal(me.status, 200);
  // Stay signed in is the default.
  const last = cloud.db
    .prepare(
      "SELECT persistent, name FROM sessions ORDER BY rowid DESC LIMIT 1",
    )
    .get();
  assert.deepEqual({ ...last }, { persistent: 1, name: "Laptop" });

  const web = await passwordSignIn(cloud, { email: EMAIL, password: PASSWORD });
  assert.equal(web.status, 200);
  assert.equal(web.json.token, undefined);
  assert.match(
    web.headers.get("set-cookie"),
    /^svara_session=[^;]+; Path=\/; HttpOnly/,
  );

  const noHeader = await cloud.call("POST", "/api/auth/password", {
    body: { email: EMAIL, password: PASSWORD },
    headers: { "X-Svara": null },
  });
  assert.equal(noHeader.status, 403);
});

test("password: unknown email, no password and wrong password look the same", async () => {
  const cloud = await createCloud();
  await withCode(cloud, EMAIL, PASSWORD, { device: randomUUID() });
  await cloud.signIn("code-only@example.com", { device: randomUUID() });

  const cases = {
    wrong: { email: EMAIL, password: "not the password" },
    unknown: { email: "nobody@example.com", password: "not the password" },
    none: { email: "code-only@example.com", password: "not the password" },
  };
  const times = {};
  for (const [name, body] of Object.entries(cases)) {
    const res = await passwordSignIn(cloud, { ...body, device: randomUUID() });
    assert.equal(res.status, 400, name);
    assert.deepEqual(res.json, INCORRECT, name);
    // Timing: each case runs one Argon2id check, so none is much faster than another.
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      await passwordSignIn(cloud, body);
      runs.push(performance.now() - t0);
    }
    times[name] = runs.sort((a, b) => a - b)[1];
  }
  const fastest = Math.min(...Object.values(times));
  const slowest = Math.max(...Object.values(times));
  assert.ok(fastest > slowest * 0.4, JSON.stringify(times));

  // An empty or oversized password is the same error too.
  for (const password of ["", "x".repeat(200), 12])
    assert.deepEqual(
      (await passwordSignIn(cloud, { email: EMAIL, password })).json,
      INCORRECT,
    );
  const bad = await passwordSignIn(cloud, {
    email: "nope",
    password: PASSWORD,
  });
  assert.equal(bad.json.code, "email");
});

test("password: 10 tries per email per hour, then the shared daily budget", async () => {
  const cloud = await createCloud();
  await withCode(cloud, EMAIL, PASSWORD, { device: randomUUID() });
  const wrong = { email: EMAIL, password: "not the password" };
  for (let i = 0; i < 10; i++)
    assert.equal(
      (await passwordSignIn(cloud, wrong)).status,
      400,
      `try ${i + 1}`,
    );
  const limited = await passwordSignIn(cloud, {
    email: EMAIL,
    password: PASSWORD,
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.json.code, "rate");

  cloud.advance(HOUR);
  for (let i = 0; i < 10; i++)
    assert.equal((await passwordSignIn(cloud, wrong)).status, 400);
  // 20 failures today: the daily budget is spent, even in a new hour.
  assert.equal((await passwordSignIn(cloud, wrong)).status, 429);
  cloud.advance(HOUR);
  assert.equal((await passwordSignIn(cloud, wrong)).status, 429);
  // The budget is shared with codes.
  cloud.advance(60_000);
  assert.equal((await start(cloud, EMAIL)).status, 200);
  const code = await cloud.call("POST", "/api/auth/verify", {
    body: { email: EMAIL, code: cloud.lastCode(EMAIL), device: randomUUID() },
  });
  assert.equal(code.status, 429);
  assert.equal(
    (await passwordSignIn(cloud, { email: EMAIL, password: PASSWORD })).status,
    429,
  );

  cloud.advance(24 * HOUR);
  assert.equal(
    (await passwordSignIn(cloud, { email: EMAIL, password: PASSWORD })).status,
    200,
  );
});

test("password: 30 tries per IP address per hour", async () => {
  const cloud = await createCloud();
  const ip = { "cf-connecting-ip": "203.0.113.9" };
  for (let i = 0; i < 30; i++)
    assert.equal(
      (
        await passwordSignIn(
          cloud,
          { email: `u${i}@example.com`, password: PASSWORD },
          ip,
        )
      ).status,
      400,
    );
  const res = await passwordSignIn(
    cloud,
    { email: "u99@example.com", password: PASSWORD },
    ip,
  );
  assert.equal(res.status, 429);
  const other = await passwordSignIn(
    cloud,
    { email: "u99@example.com", password: PASSWORD },
    { "cf-connecting-ip": "203.0.113.10" },
  );
  assert.equal(other.status, 400);
});

test("password: reset with a code signs out every other session", async () => {
  const cloud = await createCloud();
  const first = await withCode(cloud, EMAIL, PASSWORD, {
    device: randomUUID(),
  });
  const second = await passwordSignIn(cloud, {
    email: EMAIL,
    password: PASSWORD,
    device: randomUUID(),
  });
  const web = await passwordSignIn(cloud, { email: EMAIL, password: PASSWORD });
  const cookie = /svara_session=([^;]+)/.exec(web.headers.get("set-cookie"))[1];

  cloud.advance(60_000);
  const reset = await withCode(
    cloud,
    EMAIL,
    "a brand new password",
    { device: randomUUID() },
    "reset",
  );
  assert.equal(cloud.mailbox.at(-1).subject, "Svara password reset code");
  assert.equal(reset.status, 200);

  for (const auth of [
    { token: first.json.token },
    { token: second.json.token },
    { cookie },
  ])
    assert.equal((await cloud.call("GET", "/api/me", auth)).status, 401);
  assert.equal(
    (await cloud.call("GET", "/api/me", { token: reset.json.token })).status,
    200,
  );

  assert.deepEqual(
    (await passwordSignIn(cloud, { email: EMAIL, password: PASSWORD })).json,
    INCORRECT,
  );
  assert.equal(
    (
      await passwordSignIn(cloud, {
        email: EMAIL,
        password: "a brand new password",
      })
    ).status,
    200,
  );
});

test("password: a code-only account can add a password without signing out", async () => {
  const cloud = await createCloud();
  const old = await cloud.signIn(EMAIL, { device: randomUUID() });
  cloud.advance(60_000);
  const added = await withCode(cloud, EMAIL, PASSWORD, {
    device: randomUUID(),
  });
  assert.equal(added.status, 200);
  assert.equal(
    (await cloud.call("GET", "/api/me", { token: old.token })).status,
    200,
  );
});

test("password: the device cap applies", async () => {
  const cloud = await createCloud({ MAX_DEVICES: "1" });
  const device = randomUUID();
  await withCode(cloud, EMAIL, PASSWORD, { device });
  const other = await passwordSignIn(cloud, {
    email: EMAIL,
    password: PASSWORD,
    device: randomUUID(),
  });
  assert.equal(other.status, 409);
  assert.equal(other.json.code, "devices");
  // The same computer replaces its session.
  const same = await passwordSignIn(cloud, {
    email: EMAIL,
    password: PASSWORD,
    device,
  });
  assert.equal(same.status, 200);
  assert.equal(
    cloud.db
      .prepare("SELECT COUNT(*) AS n FROM sessions WHERE revoked = 0")
      .get().n,
    1,
  );
  const bad = await passwordSignIn(cloud, {
    email: EMAIL,
    password: PASSWORD,
    device: "x",
  });
  assert.equal(bad.json.code, "device");
});

test("password: an older hash is upgraded on the next sign-in", async () => {
  const cloud = await createCloud();
  await withCode(cloud, EMAIL, PASSWORD, { device: randomUUID() });
  const old = await argon2id({
    password: PASSWORD,
    salt: crypto.getRandomValues(new Uint8Array(16)),
    parallelism: 1,
    iterations: 1,
    memorySize: 4096,
    hashLength: 32,
    outputType: "encoded",
  });
  cloud.db.prepare("UPDATE passwords SET hash = ?").run(old);
  cloud.advance(1000);
  assert.equal(
    (await passwordSignIn(cloud, { email: EMAIL, password: PASSWORD })).status,
    200,
  );
  const row = cloud.db.prepare("SELECT hash, updated FROM passwords").get();
  assert.match(row.hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.equal(row.updated, cloud.now());
  assert.equal(
    (await passwordSignIn(cloud, { email: EMAIL, password: PASSWORD })).status,
    200,
  );
});

test("password: mail wording follows the purpose", async () => {
  const cloud = await createCloud();
  const subjects = {};
  for (const [i, purpose] of [
    undefined,
    "signin",
    "signup",
    "reset",
    "other",
  ].entries()) {
    const email = `p${i}@example.com`;
    if (purpose === "reset") {
      await cloud.signIn(email);
      cloud.advance(60_000);
    }
    assert.equal((await start(cloud, email, purpose)).status, 200);
    const mail = cloud.mailbox.at(-1);
    assert.match(mail.text, /^\d{6}\n\n/);
    subjects[purpose ?? "none"] = mail.subject;
  }
  assert.deepEqual(subjects, {
    none: "Svara sign-in code",
    signin: "Svara sign-in code",
    signup: "Svara account code",
    reset: "Svara password reset code",
    other: "Svara sign-in code",
  });
});

test("password: deleting the account deletes the password", async () => {
  const cloud = await createCloud();
  const { token } = (
    await withCode(cloud, EMAIL, PASSWORD, { device: randomUUID() })
  ).json;
  await cloud.call("POST", "/api/account/challenge", { token, body: { purpose: "delete" } });
  const res = await cloud.call("POST", "/api/account/delete", {
    token,
    body: { email: EMAIL, code: cloud.lastCode(EMAIL) },
  });
  assert.equal(res.status, 200);
  assert.equal(
    cloud.db.prepare("SELECT COUNT(*) AS n FROM passwords").get().n,
    0,
  );
});
