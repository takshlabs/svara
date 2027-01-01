import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createCloud } from "./helpers/cloud.mjs";

test("desktop refresh rotates the credential and replay revokes the device", async () => {
  const cloud = await createCloud();
  const signed = await cloud.signIn("rotation@example.com", {
    device: randomUUID(), sessionVersion: 2,
  });
  assert.ok(signed.refreshToken);
  const refresh = (refreshToken) => cloud.call("POST", "/api/auth/refresh", {
    body: { refreshToken },
  });
  const first = await refresh(signed.refreshToken);
  assert.equal(first.status, 200);
  assert.notEqual(first.json.refreshToken, signed.refreshToken);
  assert.equal((await cloud.call("GET", "/api/me", { token: first.json.token })).status, 200);
  assert.equal((await cloud.call("GET", "/api/me", { token: signed.token })).status, 401);
  assert.equal((await refresh(signed.refreshToken)).status, 401);
  assert.equal((await cloud.call("GET", "/api/me", { token: first.json.token })).status, 401);
});

test("the offline JWS contains its device and detects payload changes", async () => {
  const { verifyPass } = await import("../server/pass.mjs");
  const cloud = await createCloud();
  const device = randomUUID();
  const { token, user } = await cloud.signIn("offline@example.com", { device, sessionVersion: 2 });
  const result = await cloud.call("POST", "/api/pass", { token, body: { format: "jws" } });
  const pass = result.json.pass;
  assert.equal(typeof pass, "string");
  const claims = verifyPass(cloud.publicKey, pass);
  assert.equal(claims.sub, user.id);
  assert.equal(claims.device, device);
  assert.ok(claims.offlineGraceUntil > cloud.now());
  const [header, payload, signature] = pass.split(".");
  const altered = Buffer.from(JSON.stringify({ ...claims, device: "another" })).toString("base64url");
  assert.notEqual(altered, payload);
  assert.equal(verifyPass(cloud.publicKey, [header, altered, signature].join(".")), null);
});

test("Google requires a server transaction and rejects state or PKCE changes", async () => {
  const { createHash } = await import("node:crypto");
  let exchanges = 0;
  const cloud = await createCloud({
    GOOGLE_CLIENT_ID: "test.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "test",
    GOOGLE_FETCH: async () => { exchanges++; return new Response(null, { status: 400 }); },
  });
  const state = "s".repeat(43);
  const verifier = "v".repeat(43);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const redirectUri = "http://127.0.0.1:53682/callback";
  assert.equal((await cloud.call("POST", "/api/auth/oauth/google/start", {
    body: { state, challenge, redirectUri },
  })).status, 200);
  const exchange = (body) => cloud.call("POST", "/api/auth/oauth/google/exchange", {
    body: { state, verifier, redirectUri, device: randomUUID(), code: "code", ...body },
  });
  assert.equal((await exchange({ state: "a".repeat(43) })).status, 400);
  assert.equal((await exchange({ verifier: "p".repeat(43) })).status, 400);
  assert.equal(exchanges, 0);
  assert.equal((await exchange()).status, 400);
  assert.equal((await exchange()).status, 400);
  assert.equal(exchanges, 1);
});

test("account deletion requires a code sent to the verified address", async () => {
  const cloud = await createCloud();
  const email = "delete@example.com";
  const auth = await cloud.signIn(email, { device: randomUUID(), sessionVersion: 2 });
  const remove = (code) => cloud.call("POST", "/api/account/delete", {
    ...auth, body: { email, code },
  });
  assert.equal((await remove()).status, 400);
  assert.equal((await cloud.call("POST", "/api/account/challenge", {
    ...auth, body: { purpose: "delete" },
  })).status, 200);
  assert.equal((await remove(cloud.lastCode(email))).status, 200);
  assert.equal((await cloud.call("GET", "/api/me", auth)).status, 401);
});
