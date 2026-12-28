import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createCloud } from "./helpers/cloud.mjs";
import { DAY } from "../cloud/entitlement.mjs";

const CLIENT_ID = "client-123.apps.googleusercontent.com";
const SECRETS = { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh" };
const REDIRECT = "http://127.0.0.1:53682/callback";
const VERIFIER = "v".repeat(43);

const b64url = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

// A fake Google token endpoint: `claims` gives the id_token payload for each call.
function fakeGoogle(claims) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({
      url,
      init,
      form: Object.fromEntries(new URLSearchParams(init.body)),
    });
    const result = typeof claims === "function" ? claims(calls.at(-1)) : claims;
    if (result instanceof Response) return result;
    const idToken = `${b64url({ alg: "RS256" })}.${b64url(result)}.c2lnbmF0dXJl`;
    return Response.json({
      access_token: "at",
      id_token: idToken,
      token_type: "Bearer",
    });
  };
  return { fetch, calls };
}

async function setup(claims, overrides = {}) {
  const google = fakeGoogle(claims);
  const cloud = await createCloud({
    ...SECRETS,
    GOOGLE_FETCH: google.fetch,
    ...overrides,
  });
  return { cloud, google };
}

function claimsFor(cloud, extra = {}) {
  return {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: "1000001",
    email: "Ada@Example.com",
    email_verified: true,
    exp: Math.floor(cloud.now() / 1000) + 3600,
    ...extra,
  };
}

const signIn = (cloud, body = {}) =>
  cloud.call("POST", "/api/auth/google", {
    body: {
      code: "4/abc",
      verifier: VERIFIER,
      redirectUri: REDIRECT,
      device: randomUUID(),
      ...body,
    },
  });

test("google: a new user gets a trial and a session", async () => {
  let cloud;
  const { cloud: c, google } = await setup(() => claimsFor(cloud));
  cloud = c;
  const res = await signIn(cloud, {
    name: "Studio",
    platform: "windows",
    persistent: false,
  });
  assert.equal(res.status, 200);
  assert.ok(res.json.token);
  assert.deepEqual(Object.keys(res.json).sort(), [
    "entitlement",
    "token",
    "user",
  ]);
  assert.equal(res.json.user.email, "ada@example.com");
  assert.equal(res.json.entitlement.state, "trial");
  assert.equal(res.json.entitlement.until, cloud.now() + 14 * DAY);

  assert.equal(google.calls.length, 1);
  const [call] = google.calls;
  assert.equal(call.url, "https://oauth2.googleapis.com/token");
  assert.equal(call.init.method, "POST");
  assert.equal(
    call.init.headers["Content-Type"],
    "application/x-www-form-urlencoded",
  );
  assert.deepEqual(call.form, {
    grant_type: "authorization_code",
    code: "4/abc",
    code_verifier: VERIFIER,
    redirect_uri: REDIRECT,
    client_id: CLIENT_ID,
    client_secret: "shh",
  });

  const identity = cloud.db
    .prepare("SELECT provider, subject, email FROM identities")
    .get();
  assert.deepEqual(
    { ...identity },
    {
      provider: "google",
      subject: "1000001",
      email: "ada@example.com",
    },
  );
  const session = cloud.db
    .prepare("SELECT persistent, kind, name FROM sessions")
    .get();
  assert.deepEqual(
    { ...session },
    { persistent: 0, kind: "app", name: "Studio" },
  );
  assert.equal(
    (await cloud.call("GET", "/api/me", { token: res.json.token })).status,
    200,
  );

  // Without a device it is a web session with a cookie.
  const web = await signIn(cloud, { device: undefined });
  assert.equal(web.status, 200);
  assert.equal(web.json.token, undefined);
  assert.match(web.headers.get("set-cookie"), /^svara_session=/);
});

test("google: an existing email account is linked", async () => {
  let cloud;
  const { cloud: c } = await setup(() =>
    claimsFor(cloud, { email: "ada@example.com" }),
  );
  cloud = c;
  const before = await cloud.signIn("ada@example.com", {
    device: randomUUID(),
  });
  cloud.advance(DAY);
  const res = await signIn(cloud);
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.user, before.user);
  // The trial still ends 14 days after the account was made.
  assert.equal(res.json.entitlement.until, cloud.now() - DAY + 14 * DAY);
  assert.equal(cloud.db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  const identity = cloud.db.prepare("SELECT user FROM identities").get();
  assert.equal(identity.user, before.user.id);
});

test("google: a returning sub keeps its account when the Google email changes", async () => {
  let cloud;
  let email = "ada@example.com";
  const { cloud: c } = await setup(() => claimsFor(cloud, { email }));
  cloud = c;
  const first = await signIn(cloud);
  email = "ada.lovelace@example.org";
  const second = await signIn(cloud);
  assert.equal(second.status, 200);
  assert.deepEqual(second.json.user, first.json.user);
  assert.equal(cloud.db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.equal(
    cloud.db.prepare("SELECT email FROM identities").get().email,
    email,
  );
});

test("google: id_token claims are checked", async () => {
  let cloud;
  let extra = {};
  const { cloud: c } = await setup(() => claimsFor(cloud, extra));
  cloud = c;
  const unfinished = {
    error: "Google sign-in did not finish. Try again.",
    code: "google",
  };
  for (const bad of [
    { aud: "someone-else.apps.googleusercontent.com" },
    { iss: "https://evil.example.com" },
    { exp: Math.floor(cloud.now() / 1000) - 1 },
    { sub: "" },
    { email: "not an email" },
  ]) {
    extra = bad;
    const res = await signIn(cloud);
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.deepEqual(res.json, unfinished, JSON.stringify(bad));
  }
  extra = { email_verified: false };
  const unverified = await signIn(cloud);
  assert.equal(unverified.status, 400);
  assert.equal(unverified.json.code, "google_email");

  extra = { iss: "accounts.google.com", aud: [CLIENT_ID] };
  assert.equal((await signIn(cloud)).status, 200);
  assert.equal(
    cloud.db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n,
    1,
  );
});

test("google: the redirect URI must be the loopback callback", async () => {
  let cloud;
  const { cloud: c, google } = await setup(() => claimsFor(cloud));
  cloud = c;
  for (const redirectUri of [
    "http://localhost:53682/callback",
    "https://127.0.0.1:53682/callback",
    "http://127.0.0.1/callback",
    "http://127.0.0.1:53682/callback?x=1",
    "http://127.0.0.1:99999/callback",
    "http://127.0.0.1:53682/other",
    "http://127.0.0.1.evil.com:80/callback",
    undefined,
  ]) {
    const res = await signIn(cloud, { redirectUri });
    assert.equal(res.status, 400, String(redirectUri));
    assert.equal(res.json.code, "google");
  }
  for (const body of [{ code: "" }, { code: 5 }, { verifier: "short" }])
    assert.equal((await signIn(cloud, body)).status, 400);
  assert.equal(google.calls.length, 0);
});

test("google: missing secrets give 503 and the config says so", async () => {
  for (const missing of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) {
    const { cloud, google } = await setup({}, { [missing]: undefined });
    const res = await signIn(cloud);
    assert.equal(res.status, 503);
    assert.deepEqual(res.json, {
      error: "Google sign-in is not available yet.",
      code: "google_off",
    });
    assert.equal(google.calls.length, 0);
    const config = await cloud.call("GET", "/api/auth/config");
    assert.equal(config.status, 200);
    assert.deepEqual(config.json, { google: false });
  }
  const { cloud } = await setup({});
  assert.deepEqual((await cloud.call("GET", "/api/auth/config")).json, {
    google: true,
  });
});

test("google: a failing token endpoint is a retry message", async () => {
  for (const reply of [
    new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }),
    new Response("not json", { status: 200 }),
    Response.json({ access_token: "at" }),
    Response.json({ id_token: "only.two" }),
    Response.json({ id_token: "a.!!!.c" }),
  ]) {
    const { cloud } = await setup(() => reply);
    const res = await signIn(cloud);
    assert.equal(res.status, 400);
    assert.deepEqual(res.json, {
      error: "Google sign-in did not finish. Try again.",
      code: "google",
    });
  }
  const { cloud } = await createCloudWithThrowingFetch();
  assert.equal((await signIn(cloud)).status, 400);
  assert.equal(cloud.db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
});

async function createCloudWithThrowingFetch() {
  const cloud = await createCloud({
    ...SECRETS,
    GOOGLE_FETCH: async () => {
      throw new TypeError("network down");
    },
  });
  return { cloud };
}

test("google: the device cap applies and deleting the account removes the identity", async () => {
  let cloud;
  const { cloud: c } = await setup(() => claimsFor(cloud), {
    MAX_DEVICES: "1",
  });
  cloud = c;
  const first = await signIn(cloud);
  assert.equal(first.status, 200);
  const second = await signIn(cloud);
  assert.equal(second.status, 409);
  assert.equal(second.json.code, "devices");

  const res = await cloud.call("POST", "/api/account/delete", {
    token: first.json.token,
    body: { email: "ada@example.com" },
  });
  assert.equal(res.status, 200);
  assert.equal(
    cloud.db.prepare("SELECT COUNT(*) AS n FROM identities").get().n,
    0,
  );
  // Signing in again makes a new account without a second trial.
  const again = await signIn(cloud);
  assert.equal(again.status, 200);
  assert.notEqual(again.json.user.id, first.json.user.id);
  assert.notEqual(again.json.entitlement.state, "trial");
});
