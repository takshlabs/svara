import test from "node:test";
import assert from "node:assert/strict";
import { DAY, entitlement } from "../cloud/entitlement.mjs";
import {
  fromB64,
  generatePassKeys,
  hmacHex,
  sameText,
  signEd25519,
  sixDigits,
} from "../cloud/crypto.mjs";

test("entitlement: trial then lapsed", () => {
  const user = { trial_end: 1000 };
  const before = entitlement(user, null, 999);
  assert.equal(before.state, "trial");
  assert.equal(before.entitled, true);
  assert.equal(before.until, 1000);
  const after = entitlement(user, null, 1000);
  assert.equal(after.state, "lapsed");
  assert.equal(after.entitled, false);
  assert.equal(after.until, null);
});

test("entitlement: active keeps three days of leeway and a week of offline time", () => {
  const user = { trial_end: 0 };
  const sub = {
    status: "active",
    period_end: 10 * DAY,
    paid_until: 10 * DAY,
    plan: "monthly",
    provider: "razorpay",
  };
  const live = entitlement(user, sub, 10 * DAY + 3 * DAY - 1);
  assert.equal(live.state, "active");
  assert.equal(live.entitled, true);
  assert.equal(live.until, 17 * DAY);
  assert.equal(live.renews, 10 * DAY);
  assert.equal(live.plan, "monthly");
  assert.equal(live.provider, "razorpay");
  assert.equal(live.periodEnd, 10 * DAY);
  assert.equal(live.subscription, "active");
  const late = entitlement(user, sub, 13 * DAY);
  assert.equal(late.state, "lapsed");
  assert.equal(late.entitled, false);
  assert.equal(late.until, null);
  assert.equal(late.renews, null);
});

test("entitlement: pending uses grace_end", () => {
  const user = { trial_end: 0 };
  const sub = {
    status: "pending",
    period_end: 10 * DAY,
    grace_end: 17 * DAY,
    paid_until: 10 * DAY,
  };
  const inGrace = entitlement(user, sub, 16 * DAY);
  assert.equal(inGrace.state, "grace");
  assert.equal(inGrace.entitled, true);
  assert.equal(inGrace.until, 17 * DAY);
  assert.equal(inGrace.renews, null);
  assert.equal(entitlement(user, sub, 17 * DAY).state, "lapsed");
});

test("entitlement: cancelled keeps paid days", () => {
  const user = { trial_end: 0 };
  const sub = {
    status: "cancelled",
    period_end: 10 * DAY,
    paid_until: 10 * DAY,
  };
  const e = entitlement(user, sub, 9 * DAY);
  assert.equal(e.state, "cancelled");
  assert.equal(e.entitled, true);
  assert.equal(e.until, 10 * DAY);
  assert.equal(e.renews, null);
  assert.equal(entitlement(user, sub, 10 * DAY).state, "lapsed");
});

test("entitlement: a new checkout after cancel keeps paid days", () => {
  const user = { trial_end: 0 };
  const sub = { status: "created", paid_until: 10 * DAY };
  assert.equal(entitlement(user, sub, 9 * DAY).state, "cancelled");
});

test("entitlement: authenticated renews at paid_until", () => {
  const user = { trial_end: 0 };
  const sub = { status: "authenticated", paid_until: 10 * DAY };
  const e = entitlement(user, sub, 9 * DAY);
  assert.equal(e.state, "active");
  assert.equal(e.renews, 10 * DAY);
  assert.equal(e.until, 17 * DAY);
});

test("entitlement: trial with a scheduled plan", () => {
  const user = { trial_end: 5 * DAY };
  const sub = { status: "authenticated", paid_until: 0 };
  const e = entitlement(user, sub, DAY);
  assert.equal(e.state, "trial");
  assert.equal(e.entitled, true);
  assert.equal(e.until, 5 * DAY);
  assert.equal(e.trialEnd, 5 * DAY);
  assert.equal(e.subscription, "authenticated");
  assert.equal(e.renews, null);
});

test("crypto: sixDigits is six digits", () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const code = sixDigits();
    assert.match(code, /^\d{6}$/);
    seen.add(code);
  }
  assert.ok(seen.size >= 1500, `only ${seen.size} distinct codes`);
});

test("crypto: hmacHex is HMAC-SHA256", async () => {
  assert.equal(
    await hmacHex("key", "The quick brown fox jumps over the lazy dog"),
    "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
  );
});

test("crypto: sameText", () => {
  assert.equal(sameText("abc", "abc"), true);
  assert.equal(sameText("abc", "abd"), false);
  assert.equal(sameText("abc", "ab"), false);
});

test("crypto: Ed25519 round trip", async () => {
  const { privateKey, publicKey } = await generatePassKeys();
  assert.equal(fromB64(publicKey).length, 32);
  const data = new TextEncoder().encode("x");
  const sig = await signEd25519(privateKey, data);
  const pub = await crypto.subtle.importKey(
    "raw",
    fromB64(publicKey),
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  assert.equal(
    await crypto.subtle.verify({ name: "Ed25519" }, pub, fromB64(sig), data),
    true,
  );
  assert.equal(
    await crypto.subtle.verify(
      { name: "Ed25519" },
      pub,
      fromB64(sig),
      new TextEncoder().encode("y"),
    ),
    false,
  );
});
