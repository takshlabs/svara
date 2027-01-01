import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../server/account.mjs";
import { startLoopback } from "../server/google.mjs";
import { googleKeys, googleToken } from "./helpers/google-token.mjs";
import { createCloud } from "./helpers/cloud.mjs";
process.env.TAAL_VAULT = "memory";

const CLIENT_ID = "client-123.apps.googleusercontent.com";
const email = "signin@example.org";
const password = "correct horse battery";

async function setup(t, { google = true, clientId = CLIENT_ID, answer, timeoutMs, googleReturnUrl } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "svara-signin-"));
  let cloud;
  const tokenCalls = [];
  let nonce;
  const googleFetch = async (url, init) => {
    tokenCalls.push(Object.fromEntries(new URLSearchParams(init.body)));
    const claims = {
      iss: "https://accounts.google.com",
      aud: CLIENT_ID,
      sub: "42",
      email: "Google@Example.org",
      email_verified: true,
      hd: "example.org",
      nonce,
      exp: Math.floor(cloud.now() / 1000) + 3600,
    };
    return Response.json({ id_token: googleToken(claims) });
  };
  cloud = await createCloud(
    google
      ? { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", GOOGLE_FETCH: googleFetch, GOOGLE_KEYS: googleKeys }
      : {},
  );
  const server = await cloud.serve();
  const opened = [];
  const callbacks = [];
  // The fake browser: Google sends the user back to the loopback address with a code.
  const launch = async (u) => {
    opened.push(u);
    const url = new URL(u);
    if (url.origin !== "https://accounts.google.com") return;
    const params = url.searchParams;
    nonce = params.get("nonce");
    const back = new URL(params.get("redirect_uri"));
    const reply = answer ? answer(params) : { code: "google-code", state: params.get("state") };
    if (reply === null) return;
    for (const [k, v] of Object.entries(reply)) back.searchParams.set(k, v);
    setTimeout(() => fetch(back, { redirect: "manual" }).then((response) => callbacks.push(response), () => {}), 10);
  };
  t.after(async () => {
    await server.close();
    cloud.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const account = new Account({
    dir,
    cloud: server.url,
    site: "https://svara.test",
    passKey: cloud.publicKey,
    launch,
    googleClientId: clientId,
    ...(timeoutMs ? { googleTimeoutMs: timeoutMs } : {}),
    ...(googleReturnUrl ? { googleReturnUrl } : {}),
  });
  return { dir, cloud, account, opened, tokenCalls, callbacks };
}

test("sign up with a password, then sign in with it", async (t) => {
  const { cloud, account, dir } = await setup(t);
  await account.signUpStart(email);
  await account.signUpFinish(email, cloud.lastCode(email), password, true);
  assert.equal(account.status().email ?? account.user.email, email);
  assert(account.persistent);
  const saved = readFileSync(join(dir, "account.json"), "utf8");
  assert(!saved.includes(password), "the password is never written locally");
  assert(!saved.includes(account.token), "the token lives in the vault, not in account.json");
  account.signOutLocal();
  assert.equal(account.token, undefined);
  await account.signIn(email, password, true);
  assert(account.token);
  account.signOutLocal();
  await assert.rejects(account.signIn(email, "wrong password!!", true), /Email or password is incorrect/);
});

test("reset a forgotten password", async (t) => {
  const { cloud, account } = await setup(t);
  await account.signUpStart(email);
  await account.signUpFinish(email, cloud.lastCode(email), password, true);
  account.signOutLocal();
  cloud.advance(60_000);
  await account.resetStart(email);
  await account.resetFinish(email, cloud.lastCode(email), "a brand new password", true);
  account.signOutLocal();
  await assert.rejects(account.signIn(email, password, true), /incorrect/);
  await account.signIn(email, "a brand new password", true);
  assert(account.token);
});

test("Google sign-in through the system browser and loopback", async (t) => {
  const { account, opened, tokenCalls } = await setup(t);
  assert.deepEqual(await account.config(), { google: true, vault: true, online: true });
  await account.google(true);
  assert.equal(account.user.email, "google@example.org");
  const auth = new URL(opened[0]);
  assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
  assert.match(auth.searchParams.get("redirect_uri"), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.equal(tokenCalls[0].code, "google-code");
  assert.equal(tokenCalls[0].redirect_uri, auth.searchParams.get("redirect_uri"));
  assert.match(tokenCalls[0].code_verifier, /^[A-Za-z0-9_-]{43,128}$/);
});

test("Google: a callback with the wrong state is ignored", async (t) => {
  const flow = startLoopback({ clientId: CLIENT_ID, launch: () => {}, timeoutMs: 5000 });
  await flow.ready;
  t.after(() => flow.cancel());
  const bad = await fetch(flow.redirectUri + "?code=x&state=forged");
  assert.equal(bad.status, 400);
  assert.equal((await fetch(flow.redirectUri.replace("/callback", "/other"))).status, 404);
  const good = await fetch(flow.redirectUri + "?code=real&state=" + flow.state);
  assert.equal(good.status, 200);
  assert.deepEqual(await flow.result, { code: "real" });
});

test("Google: the Windows app link brings the window back after the browser sign-in", async (t) => {
  const { account, callbacks } = await setup(t, { googleReturnUrl: "srava://auth/return" });
  await account.google(true);
  assert.equal(account.user.email, "google@example.org");
  while (!callbacks.length) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(callbacks[0].status, 303);
  assert.equal(callbacks[0].headers.get("location"), "srava://auth/return");
  assert.equal(callbacks[0].headers.get("cache-control"), "no-store");

  // A cancelled sign-in also returns to the window, and the native macOS session keeps its own link.
  const cancelled = startLoopback({ clientId: CLIENT_ID, launch: () => {}, timeoutMs: 5000, returnUrl: "srava://auth/return" });
  await cancelled.ready;
  const denied = await fetch(cancelled.redirectUri + "?error=access_denied&state=" + cancelled.state, { redirect: "manual" });
  assert.equal(denied.status, 303);
  assert.equal(denied.headers.get("location"), "srava://auth/return");
  await assert.rejects(cancelled.result, /cancelled/);
  const native = startLoopback({ clientId: CLIENT_ID, launch: () => {}, nativeLaunch: () => {}, timeoutMs: 5000, returnUrl: "srava://auth/return" });
  await native.ready;
  t.after(() => native.cancel());
  const finished = await fetch(native.redirectUri + "?code=real&state=" + native.state, { redirect: "manual" });
  assert.equal(finished.headers.get("location"), "srava-google-auth://finished");
  assert.deepEqual(await native.result, { code: "real" });
});

test("Google: cancelled, timed out and unavailable", async (t) => {
  const denied = await setup(t, { answer: (p) => ({ error: "access_denied", state: p.get("state") }) });
  await assert.rejects(denied.account.google(true), /cancelled/);
  assert.equal(denied.account.token, undefined);

  const silent = await setup(t, { answer: () => null, timeoutMs: 150 });
  await assert.rejects(silent.account.google(true), /timed out/);

  const pending = await setup(t, { answer: () => null });
  const running = pending.account.google(true);
  await new Promise((r) => setTimeout(r, 50));
  pending.account.cancelGoogle();
  await assert.rejects(running, /cancelled/);

  const none = await setup(t, { clientId: "" });
  assert.deepEqual(await none.account.config(), { google: false, vault: true, online: true });
  await assert.rejects(none.account.google(true), /not available/);

  const off = await setup(t, { google: false });
  assert.equal((await off.account.config()).google, false);
});

test("a session the user chose not to keep ends at quit", async (t) => {
  const { cloud, account, dir } = await setup(t);
  await account.signUpStart(email);
  await account.signUpFinish(email, cloud.lastCode(email), password, false);
  assert.equal(account.persistent, false);
  const token = account.token;
  assert(token);
  // A restart before quit (a crash) finds no session to resume.
  const again = new Account({ dir, cloud: account.cloud, passKey: cloud.publicKey, site: "https://svara.test" });
  assert.equal(again.token, undefined);
  await account.shutdown();
  assert.equal(account.token, undefined);
  const me = await cloud.call("GET", "/api/me", { token });
  assert.equal(me.status, 401, "the cloud session is revoked too");
});

test("config reports an unreachable account service", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "svara-offline-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const account = new Account({
    dir,
    cloud: "http://127.0.0.1:9",
    site: "https://svara.test",
    passKey: Buffer.alloc(32).toString("base64"),
    googleClientId: CLIENT_ID,
  });
  assert.deepEqual(await account.config(), { google: false, vault: true, online: false });
  await assert.rejects(account.signIn(email, password, true), /internet|reach/i);
});

test("a remembered desktop session opens offline until grace expires", async (t) => {
  const { cloud, account, dir } = await setup(t);
  account.releaseSessions = true;
  await account.signUpStart(email);
  await account.signUpFinish(email, cloud.lastCode(email), password, true);
  const local = readFileSync(join(dir, "account.json"), "utf8");
  assert.equal(JSON.parse(local).v, 3);
  assert(!local.includes(account.refreshToken));
  assert.equal(JSON.parse(local).pass, undefined);
  const options = {
    dir, cloud: account.cloud, passKey: cloud.publicKey, releaseSessions: true,
    fetch: async () => { throw Error("offline"); },
  };
  const offline = new Account(options);
  assert.equal(offline.signedIn, true);
  assert.equal(offline.token, undefined);
  assert.equal((await offline.refresh()).entitled, true);
  const expired = new Account({ ...options, now: () => offline.status().offlineUntil + 1000 });
  assert.equal(expired.signedIn, true);
  assert.deepEqual(expired.status().features, []);
  assert.equal(expired.status().entitled, false);
  expired.signOutLocal();
  assert.equal(new Account(options).signedIn, false);
});
