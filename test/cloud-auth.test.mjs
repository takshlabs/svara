import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createCloud } from "./helpers/cloud.mjs";
import { CODE_TTL, normalizeEmail } from "../cloud/auth.mjs";
import { DAY } from "../cloud/entitlement.mjs";
import { sha256Hex } from "../cloud/crypto.mjs";

const EMAIL = "ada@example.com";
const HOUR = 3_600_000;

const start = (cloud, email = EMAIL, headers) =>
  cloud.call("POST", "/api/auth/start", { body: { email }, headers });

const verify = (cloud, body) =>
  cloud.call("POST", "/api/auth/verify", { body });

// Asks for a code and tries it, returning the verify reply.
async function tryDevice(cloud, email, device) {
  assert.equal((await start(cloud, email)).status, 200);
  return verify(cloud, {
    email,
    code: cloud.lastCode(email),
    ...(device === undefined ? {} : { device }),
  });
}

const wrongFor = (code) => (code === "000000" ? "111111" : "000000");

test("auth: sign in with a code creates a trial", async () => {
  const cloud = await createCloud();
  const t0 = cloud.now();
  assert.equal((await start(cloud)).status, 200);
  const res = await verify(cloud, {
    email: EMAIL,
    code: cloud.lastCode(EMAIL),
    device: randomUUID(),
  });
  assert.equal(res.status, 200);
  assert.ok(res.json.token);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(res.json.user).sort(), ["email", "id"]);
  assert.equal(res.json.user.email, EMAIL);
  assert.equal(res.json.entitlement.state, "trial");
  assert.equal(res.json.entitlement.until, t0 + 14 * DAY);

  const me = await cloud.call("GET", "/api/me", { token: res.json.token });
  assert.equal(me.status, 200);
  assert.deepEqual(me.json.user, res.json.user);
  assert.equal(me.json.entitlement.state, "trial");
});

test("auth: only digests of the code and the token are stored", async () => {
  const cloud = await createCloud();
  await start(cloud);
  const code = cloud.lastCode(EMAIL);
  assert.equal(
    cloud.db.prepare("SELECT digest FROM codes").get().digest.includes(code),
    false,
  );
  const { token } = (
    await verify(cloud, { email: EMAIL, code, device: randomUUID() })
  ).json;
  assert.equal(cloud.db.prepare("SELECT COUNT(*) AS n FROM codes").get().n, 0);
  assert.equal(
    cloud.db.prepare("SELECT id FROM sessions").get().id,
    await sha256Hex(token),
  );
});

test("auth: normalizeEmail", () => {
  assert.equal(normalizeEmail("  Ada@Example.COM "), "ada@example.com");
  assert.equal(
    normalizeEmail("a".repeat(242) + "@example.com"),
    "a".repeat(242) + "@example.com",
  );
  for (const bad of [
    "",
    "ada",
    "ada@example",
    "a b@example.com",
    "@example.com",
    "a".repeat(243) + "@example.com",
    null,
    12,
    {},
  ])
    assert.equal(normalizeEmail(bad), null, String(bad));
});

test("auth: bad email is refused", async () => {
  const cloud = await createCloud();
  for (const path of ["/api/auth/start", "/api/auth/verify"]) {
    const res = await cloud.call("POST", path, {
      body: { email: "nope", code: "123456" },
    });
    assert.equal(res.status, 400);
    assert.deepEqual(res.json, {
      error: "Enter a valid email address.",
      code: "email",
    });
  }
  assert.equal(cloud.mailbox.length, 0);
});

test("auth: same reply for any email", async () => {
  const cloud = await createCloud();
  await cloud.signIn("known@example.com", { device: randomUUID() });
  cloud.advance(60_000);
  const known = await start(cloud, "known@example.com");
  const first = await start(cloud, "new-one@example.com");
  const second = await start(cloud, "new-two@example.com");
  for (const res of [known, first, second]) {
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { ok: true });
  }
});

test("auth: resend waits a minute", async () => {
  const cloud = await createCloud();
  assert.equal((await start(cloud)).status, 200);
  const again = await start(cloud);
  assert.equal(again.status, 429);
  assert.deepEqual(again.json, {
    error: "Wait a minute, then ask for a new code.",
    code: "rate",
  });
  cloud.advance(60_000);
  assert.equal((await start(cloud)).status, 200);
});

test("auth: send limits per hour and per IP", async () => {
  const cloud = await createCloud();
  for (let i = 0; i < 5; i++) {
    assert.equal((await start(cloud)).status, 200);
    cloud.advance(60_000);
  }
  const sixth = await start(cloud);
  assert.equal(sixth.status, 429);
  assert.equal(sixth.json.code, "rate");
  cloud.advance(HOUR);
  assert.equal((await start(cloud)).status, 200);

  const ip = { "cf-connecting-ip": "203.0.113.7" };
  for (let i = 0; i < 30; i++)
    assert.equal((await start(cloud, `user${i}@example.com`, ip)).status, 200);
  assert.equal((await start(cloud, "user30@example.com", ip)).status, 429);
  assert.equal(
    (
      await start(cloud, "user30@example.com", {
        "cf-connecting-ip": "203.0.113.8",
      })
    ).status,
    200,
  );
});

test("auth: wrong code five times kills the code", async () => {
  const cloud = await createCloud();
  await start(cloud);
  const right = cloud.lastCode(EMAIL);
  for (let i = 0; i < 5; i++) {
    const res = await verify(cloud, { email: EMAIL, code: wrongFor(right) });
    assert.equal(res.status, 400);
    assert.deepEqual(res.json, {
      error: "That code is not right. Check it and try again.",
      code: "code",
    });
  }
  const sixth = await verify(cloud, { email: EMAIL, code: right });
  assert.equal(sixth.status, 400);
  assert.deepEqual(sixth.json, {
    error: "That code has expired. Ask for a new one.",
    code: "expired",
  });
  assert.equal(cloud.db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
});

test("auth: the right code on the fifth try still signs in", async () => {
  const cloud = await createCloud();
  await start(cloud);
  const right = cloud.lastCode(EMAIL);
  for (let i = 0; i < 4; i++)
    await verify(cloud, { email: EMAIL, code: wrongFor(right) });
  assert.equal(
    (await verify(cloud, { email: EMAIL, code: right })).status,
    200,
  );
});

test("auth: failure budget survives new codes", async () => {
  const cloud = await createCloud();
  for (let round = 0; round < 4; round++) {
    if (round) cloud.advance(61_000);
    await start(cloud);
    const right = cloud.lastCode(EMAIL);
    for (let i = 0; i < 5; i++) {
      const res = await verify(cloud, { email: EMAIL, code: wrongFor(right) });
      assert.equal(res.status, 400);
      assert.equal(res.json.code, "code");
    }
  }
  cloud.advance(61_000);
  await start(cloud);
  const blocked = await verify(cloud, {
    email: EMAIL,
    code: cloud.lastCode(EMAIL),
  });
  assert.equal(blocked.status, 429);
  assert.deepEqual(blocked.json, {
    error: "Too many wrong codes. Try again tomorrow.",
    code: "rate",
  });

  cloud.advance(DAY);
  await start(cloud);
  const later = await verify(cloud, {
    email: EMAIL,
    code: cloud.lastCode(EMAIL),
  });
  assert.equal(later.status, 200);
});

test("auth: code expires after 10 minutes", async () => {
  const cloud = await createCloud();
  await start(cloud);
  cloud.advance(CODE_TTL);
  const late = await verify(cloud, {
    email: EMAIL,
    code: cloud.lastCode(EMAIL),
  });
  assert.equal(late.status, 400);
  assert.equal(late.json.code, "expired");

  const other = await createCloud();
  await start(other);
  other.advance(CODE_TTL - 1);
  const inTime = await verify(other, {
    email: EMAIL,
    code: other.lastCode(EMAIL),
  });
  assert.equal(inTime.status, 200);
});

test("auth: a code works once", async () => {
  const cloud = await createCloud();
  await start(cloud);
  const code = cloud.lastCode(EMAIL);
  assert.equal((await verify(cloud, { email: EMAIL, code })).status, 200);
  const replay = await verify(cloud, { email: EMAIL, code });
  assert.equal(replay.status, 400);
  assert.equal(replay.json.code, "expired");
});

test("auth: two parallel tries with the right code sign in once", async () => {
  const cloud = await createCloud();
  await start(cloud);
  const body = { email: EMAIL, code: cloud.lastCode(EMAIL) };
  const replies = await Promise.all([verify(cloud, body), verify(cloud, body)]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 400]);
  assert.equal(
    cloud.db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n,
    1,
  );
});

test("auth: device cap", async () => {
  const cloud = await createCloud();
  const devices = [randomUUID(), randomUUID(), randomUUID()];
  const tokens = [];
  for (const device of devices) {
    tokens.push((await tryDevice(cloud, EMAIL, device)).json.token);
    cloud.advance(60_000);
  }
  const fourth = await tryDevice(cloud, EMAIL, randomUUID());
  assert.equal(fourth.status, 409);
  assert.deepEqual(fourth.json, {
    error:
      "Svara is signed in on 3 computers. Sign one out on your account page, then try again.",
    code: "devices",
  });
  assert.equal(
    (await cloud.call("GET", "/api/me", { token: tokens[0] })).status,
    200,
  );

  cloud.advance(60_000);
  const again = await tryDevice(cloud, EMAIL, devices[0]);
  assert.equal(again.status, 200);
  assert.equal(
    (await cloud.call("GET", "/api/me", { token: tokens[0] })).status,
    401,
  );
  const list = await cloud.call("GET", "/api/devices", {
    token: again.json.token,
  });
  assert.equal(list.json.devices.length, 3);
});

test("auth: device cap follows MAX_DEVICES and ignores web sessions", async () => {
  const cloud = await createCloud({ MAX_DEVICES: "2" });
  await cloud.signIn(EMAIL);
  cloud.advance(60_000);
  await cloud.signIn(EMAIL, { device: randomUUID() });
  cloud.advance(60_000);
  await cloud.signIn(EMAIL, { device: randomUUID() });
  cloud.advance(60_000);
  const third = await tryDevice(cloud, EMAIL, randomUUID());
  assert.equal(third.status, 409);
  assert.match(third.json.error, /^Svara is signed in on 2 computers\./);
});

test("auth: a bad device id is refused", async () => {
  const cloud = await createCloud();
  for (const device of ["", "laptop", 7, "A".repeat(36)]) {
    cloud.advance(60_000);
    const res = await tryDevice(cloud, EMAIL, device);
    assert.equal(res.status, 400, String(device));
    assert.equal(res.json.code, "device");
  }
  assert.equal(
    cloud.db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n,
    0,
  );
  assert.equal(cloud.db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
});

test("auth: device name and platform are trimmed to 80 characters", async () => {
  const cloud = await createCloud();
  await start(cloud);
  await verify(cloud, {
    email: EMAIL,
    code: cloud.lastCode(EMAIL),
    device: randomUUID(),
    name: "  " + "m".repeat(100),
    platform: " mac ",
  });
  const row = cloud.db.prepare("SELECT name, platform FROM sessions").get();
  assert.equal(row.name, "m".repeat(80));
  assert.equal(row.platform, "mac");
});

test("auth: web session uses a cookie", async () => {
  const cloud = await createCloud();
  await start(cloud);
  const res = await verify(cloud, {
    email: EMAIL,
    code: cloud.lastCode(EMAIL),
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.token, undefined);
  assert.equal(res.json.entitlement.state, "trial");
  const setCookie = res.headers.get("set-cookie");
  assert.match(setCookie, /svara_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Secure/);

  const cookie = /svara_session=([^;]+)/.exec(setCookie)[1];
  const me = await cloud.call("GET", "/api/me", { cookie });
  assert.equal(me.status, 200);
  assert.equal(me.json.user.email, EMAIL);
  assert.equal(cloud.db.prepare("SELECT kind FROM sessions").get().kind, "web");
});

test("auth: cookie POST from another origin is refused", async () => {
  const cloud = await createCloud();
  const { cookie } = await cloud.signIn(EMAIL);
  const evil = await cloud.call("POST", "/api/auth/signout", {
    cookie,
    headers: { Origin: "https://evil.test" },
  });
  assert.equal(evil.status, 403);
  assert.equal(evil.json.code, "origin");
  assert.equal((await cloud.call("GET", "/api/me", { cookie })).status, 200);

  const same = await cloud.call("POST", "/api/auth/signout", {
    cookie,
    headers: { Origin: "https://svara.test" },
  });
  assert.equal(same.status, 200);
});

test("auth: missing X-Svara header is refused", async () => {
  const cloud = await createCloud();
  const res = await start(cloud, EMAIL, { "X-Svara": null });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, "header");
  assert.equal(cloud.mailbox.length, 0);

  const { token } = await cloud.signIn(EMAIL, { device: randomUUID() });
  const signout = await cloud.call("POST", "/api/auth/signout", {
    token,
    headers: { "X-Svara": null },
  });
  assert.equal(signout.status, 403);
  // Reads do not need it.
  const me = await cloud.call("GET", "/api/me", {
    token,
    headers: { "X-Svara": null },
  });
  assert.equal(me.status, 200);
});

test("auth: sign out revokes the session and clears the cookie", async () => {
  const cloud = await createCloud();
  const { cookie } = await cloud.signIn(EMAIL);
  const out = await cloud.call("POST", "/api/auth/signout", { cookie });
  assert.equal(out.status, 200);
  assert.deepEqual(out.json, { ok: true });
  assert.match(out.headers.get("set-cookie"), /svara_session=;.*Max-Age=0/);
  assert.equal((await cloud.call("GET", "/api/me", { cookie })).status, 401);

  cloud.advance(60_000);
  const app = await cloud.signIn(EMAIL, { device: randomUUID() });
  const appOut = await cloud.call("POST", "/api/auth/signout", {
    token: app.token,
  });
  assert.equal(appOut.status, 200);
  assert.equal(appOut.headers.get("set-cookie"), null);
  assert.equal(
    (await cloud.call("GET", "/api/me", { token: app.token })).status,
    401,
  );
});

test("auth: revoke a device", async () => {
  const cloud = await createCloud();
  const mine = await cloud.signIn(EMAIL, { device: randomUUID() });
  cloud.advance(60_000);
  const other = await cloud.signIn(EMAIL, { device: randomUUID() });

  const list = await cloud.call("GET", "/api/devices", { token: mine.token });
  assert.equal(list.status, 200);
  assert.equal(list.json.devices.length, 2);
  assert.deepEqual(Object.keys(list.json.devices[0]).sort(), [
    "created",
    "current",
    "id",
    "kind",
    "lastSeen",
    "name",
    "platform",
  ]);
  const [current] = list.json.devices.filter((d) => d.current);
  const [victim] = list.json.devices.filter((d) => !d.current);
  assert.equal(current.id, await sha256Hex(mine.token));

  const revoked = await cloud.call("POST", "/api/devices/revoke", {
    token: mine.token,
    body: { id: victim.id },
  });
  assert.equal(revoked.status, 200);
  assert.deepEqual(revoked.json, { ok: true });
  assert.equal(
    (await cloud.call("GET", "/api/me", { token: other.token })).status,
    401,
  );
  const after = await cloud.call("GET", "/api/devices", { token: mine.token });
  assert.deepEqual(
    after.json.devices.map((d) => d.id),
    [current.id],
  );

  const again = await cloud.call("POST", "/api/devices/revoke", {
    token: mine.token,
    body: { id: victim.id },
  });
  assert.equal(again.status, 404);
  assert.equal(again.json.code, "device");
});

test("auth: a device of another account cannot be revoked", async () => {
  const cloud = await createCloud();
  const ada = await cloud.signIn(EMAIL, { device: randomUUID() });
  const bob = await cloud.signIn("bob@example.com", { device: randomUUID() });
  const [bobDevice] = (
    await cloud.call("GET", "/api/devices", { token: bob.token })
  ).json.devices;
  for (const id of [bobDevice.id, "missing", 7, undefined]) {
    const res = await cloud.call("POST", "/api/devices/revoke", {
      token: ada.token,
      body: { id },
    });
    assert.equal(res.status, 404);
    assert.equal(res.json.code, "device");
  }
  assert.equal(
    (await cloud.call("GET", "/api/me", { token: bob.token })).status,
    200,
  );
});

test("auth: idle session expires", async () => {
  const cloud = await createCloud();
  const { token } = await cloud.signIn(EMAIL, { device: randomUUID() });
  cloud.advance(180 * DAY);
  const res = await cloud.call("GET", "/api/me", { token });
  assert.equal(res.status, 401);
  assert.deepEqual(res.json, { error: "Sign in again.", code: "auth" });

  const edge = await createCloud();
  const session = await edge.signIn(EMAIL, { device: randomUUID() });
  edge.advance(180 * DAY - 1);
  assert.equal(
    (await edge.call("GET", "/api/me", { token: session.token })).status,
    200,
  );
});

test("auth: an idle session does not count toward the device cap or the device list", async () => {
  const cloud = await createCloud({ MAX_DEVICES: "1" });
  await cloud.signIn(EMAIL, { device: randomUUID() });
  cloud.advance(180 * DAY);
  const fresh = await tryDevice(cloud, EMAIL, randomUUID());
  assert.equal(fresh.status, 200);
  const list = await cloud.call("GET", "/api/devices", {
    token: fresh.json.token,
  });
  assert.equal(list.json.devices.length, 1);
});

test("auth: last_seen is written at most once an hour", async () => {
  const cloud = await createCloud();
  const { token } = await cloud.signIn(EMAIL, { device: randomUUID() });
  const t0 = cloud.now();
  const seen = () =>
    cloud.db.prepare("SELECT last_seen FROM sessions").get().last_seen;

  cloud.advance(HOUR / 2);
  await cloud.call("GET", "/api/me", { token });
  assert.equal(seen(), t0);

  cloud.advance(HOUR / 2 + 1);
  await cloud.call("GET", "/api/me", { token });
  assert.equal(seen(), cloud.now());

  // Use keeps a session alive past the idle limit.
  for (let i = 0; i < 3; i++) {
    cloud.advance(100 * DAY);
    assert.equal((await cloud.call("GET", "/api/me", { token })).status, 200);
  }
});

test("auth: an empty or unknown credential is signed out", async () => {
  const cloud = await createCloud();
  const { token } = await cloud.signIn(EMAIL, { device: randomUUID() });
  for (const headers of [
    { Cookie: "svara_session=" },
    { Cookie: "svara_session=nope" },
    { Authorization: "Bearer " },
    { Authorization: "Bearer nope" },
    { Authorization: "Basic " + token },
  ]) {
    const res = await cloud.call("GET", "/api/me", { headers });
    assert.equal(res.status, 401, JSON.stringify(headers));
    assert.equal(res.json.code, "auth");
  }
  // A bearer token that is not valid is not rescued by a cookie.
  const { cookie } = await cloud.signIn("bob@example.com");
  const mixed = await cloud.call("GET", "/api/me", {
    cookie,
    headers: { Authorization: "Bearer nope" },
  });
  assert.equal(mixed.status, 401);
});

test("auth: protected routes need a session", async () => {
  const cloud = await createCloud();
  for (const [method, path, body] of [
    ["GET", "/api/me"],
    ["GET", "/api/devices"],
    ["POST", "/api/devices/revoke", { id: "x" }],
    ["POST", "/api/auth/signout", {}],
  ]) {
    const res = await cloud.call(method, path, { body });
    assert.equal(res.status, 401, path);
    assert.deepEqual(res.json, { error: "Sign in again.", code: "auth" });
  }
});

test("auth: no second trial after the account is gone", async () => {
  const cloud = await createCloud();
  await cloud.signIn(EMAIL, { device: randomUUID() });
  cloud.db.exec("DELETE FROM sessions");
  cloud.db.exec("DELETE FROM users");

  cloud.advance(60_000);
  const again = await tryDevice(cloud, EMAIL.toUpperCase(), randomUUID());
  assert.equal(again.status, 200);
  assert.equal(again.json.entitlement.state, "lapsed");
  assert.equal(again.json.entitlement.entitled, false);
  const me = await cloud.call("GET", "/api/me", { token: again.json.token });
  assert.equal(me.json.entitlement.state, "lapsed");

  const stranger = await tryDevice(cloud, "new@example.com", randomUUID());
  assert.equal(stranger.json.entitlement.state, "trial");
});

test("auth: server errors are a plain 500", async () => {
  const log = mock.method(console, "error", () => {});
  try {
    const cloud = await createCloud({
      MAIL_PROVIDER: "cloudflare",
      EMAIL: {
        send: async () => {
          throw new Error("smtp exploded at /srv/secret.js:12");
        },
      },
    });
    const res = await start(cloud);
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, {
      error: "Svara Cloud hit a problem. Try again.",
      code: "server",
    });
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(log.mock.callCount(), 1);
  } finally {
    log.mock.restore();
  }
});

test("auth: unreadable bodies and unknown routes", async () => {
  const cloud = await createCloud();
  const bad = await cloud.call("POST", "/api/auth/start", {
    headers: { "Content-Type": "application/json" },
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, "body");
  const missing = await cloud.call("GET", "/api/nothing");
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.json, { error: "Not found.", code: "not_found" });
  assert.equal((await cloud.call("GET", "/api/auth/start")).status, 404);
  assert.equal((await cloud.call("GET", "/api/__proto__")).status, 404);
  assert.equal((await cloud.call("GET", "/pricing")).status, 404);
});

test("auth: other paths go to static assets", async () => {
  const seen = [];
  const cloud = await createCloud({
    ASSETS: {
      fetch: async (request) => {
        seen.push(new URL(request.url).pathname);
        return new Response("page", { status: 200 });
      },
    },
  });
  const res = await cloud.call("GET", "/pricing");
  assert.equal(res.status, 200);
  assert.deepEqual(seen, ["/pricing"]);
  assert.equal((await cloud.call("GET", "/api/nothing")).status, 404);
  assert.deepEqual(seen, ["/pricing"]);
});

test("auth: serve() puts the Worker on a local port", async () => {
  const cloud = await createCloud();
  const server = await cloud.serve();
  try {
    const post = (path, body, headers = {}) =>
      fetch(server.url + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Svara": "1",
          ...headers,
        },
        body: JSON.stringify(body),
      });
    assert.equal((await post("/api/auth/start", { email: EMAIL })).status, 200);
    const verified = await post("/api/auth/verify", {
      email: EMAIL,
      code: cloud.lastCode(EMAIL),
      device: randomUUID(),
    });
    assert.equal(verified.status, 200);
    const { token } = await verified.json();
    const me = await fetch(server.url + "/api/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.email, EMAIL);

    cloud.advance(60_000);
    await post("/api/auth/start", { email: EMAIL });
    const web = await post("/api/auth/verify", {
      email: EMAIL,
      code: cloud.lastCode(EMAIL),
    });
    assert.match(web.headers.getSetCookie()[0], /^svara_session=/);
  } finally {
    await server.close();
  }
});
