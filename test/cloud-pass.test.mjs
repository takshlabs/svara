import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePassKeys, signEd25519 } from "../cloud/crypto.mjs";
import { DAY } from "../cloud/entitlement.mjs";
import { verifyPass } from "../server/pass.mjs";
import { createCloud } from "./helpers/cloud.mjs";

const device = crypto.randomUUID();
const email = "pass@example.com";
async function setup() {
  const cloud = await createCloud();
  const app = await cloud.signIn(email, { device });
  const issue = () =>
    cloud.call("POST", "/api/pass", {
      ...app,
      body: { device: crypto.randomUUID() },
    });
  return { cloud, app, issue };
}

test("pass: the app verifies the signed pass for the session device", async () => {
  const { cloud, app, issue } = await setup();
  const {
    json: { pass, entitlement },
  } = await issue();
  assert.deepEqual(verifyPass(cloud.publicKey, pass), {
    v: 1,
    user: app.user.id,
    email,
    device,
    state: "trial",
    entitled: true,
    until: entitlement.trialEnd,
    trialEnd: entitlement.trialEnd,
    renews: null,
    issued: cloud.now(),
    offlineUntil: cloud.now() + 14 * DAY,
  });
  cloud.advance(12 * DAY);
  assert.equal(
    verifyPass(cloud.publicKey, (await issue()).json.pass).offlineUntil,
    entitlement.trialEnd,
  );
});
test("pass: a paid plan has at most 14 days of offline use", async () => {
  const { cloud, app, issue } = await setup();
  cloud.db
    .prepare(
      "INSERT INTO subscriptions(user,status,period_end,updated) VALUES (?,'active',?,?)",
    )
    .run(app.user.id, cloud.now() + 30 * DAY, cloud.now());
  const pass = verifyPass(cloud.publicKey, (await issue()).json.pass);
  assert.equal(pass.state, "active");
  assert.equal(pass.offlineUntil, cloud.now() + 14 * DAY);
});
test("pass: a lapsed plan has no offline time", async () => {
  const { cloud, issue } = await setup();
  cloud.advance(15 * DAY);
  const pass = verifyPass(cloud.publicKey, (await issue()).json.pass);
  assert.equal(pass.entitled, false);
  assert.equal(pass.offlineUntil, pass.issued);
});
test("pass: reject tampering, bad encoding and unknown versions", async () => {
  const { cloud, issue } = await setup();
  const {
    json: { pass },
  } = await issue();
  for (const bad of [
    null,
    {},
    { ...pass, payload: pass.payload.replace("trial", "active") },
    { ...pass, sig: "bad" },
    { ...pass, sig: pass.sig + "!" },
  ]) {
    assert.equal(verifyPass(cloud.publicKey, bad), null);
  }
  const { privateKey, publicKey } = await generatePassKeys();
  assert.equal(verifyPass(publicKey, pass), null);
  assert.equal(verifyPass("bad", pass), null);
  for (const payload of ["invalid", '{"v":2}']) {
    const sig = await signEd25519(
      privateKey,
      new TextEncoder().encode(payload),
    );
    assert.equal(verifyPass(publicKey, { payload, sig }), null);
  }
});
test("pass: only a live app bearer can get a pass", async () => {
  const { cloud, issue, app } = await setup();
  cloud.advance(60_000);
  const web = await cloud.signIn(email);
  for (const auth of [web, { token: web.cookie }, { cookie: app.token }]) {
    const result = await cloud.call("POST", "/api/pass", auth);
    assert.equal(result.status, 403);
    assert.equal(result.json.code, "app");
  }
  await cloud.call("POST", "/api/auth/signout", app);
  assert.equal((await issue()).status, 401);
  const second = await setup();
  second.cloud.advance(180 * DAY);
  assert.equal((await second.issue()).status, 401);
});
