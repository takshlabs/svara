import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createCloud } from "./helpers/cloud.mjs";
import { setupBilling } from "./helpers/cloud-billing.mjs";
import { DAY } from "../cloud/entitlement.mjs";
import { sha256Hex } from "../cloud/crypto.mjs";
import { d1 } from "./helpers/d1.mjs";

test("billing: payments stay closed without complete settings", async () => {
  const c = await createCloud({ BILLING_PROVIDER: "razorpay" });
  const auth = await c.signIn("buyer@example.com");
  const { json } = await c.call("GET", "/api/plans");
  assert.equal(json.billing, false);
  assert.equal(json.plans[0].price, null);
  const res = await c.call("POST", "/api/billing/checkout", auth);
  assert.equal(res.status, 503);
  assert.equal(res.json.code, "billing");
  assert.equal((await c.call("POST", "/api/billing/cancel", auth)).status, 409);
  assert.equal((await c.call("POST", "/api/redeem", auth)).status, 404);
});
test("billing: checkout waits for the trial to end", async () => {
  const { cloud, checkout, me, sub, calls, auth } = await setupBilling();
  const { json } = await cloud.call("GET", "/api/plans");
  assert.equal(json.billing, true);
  assert.equal(json.plans[0].price, 499);
  assert.deepEqual((await checkout()).json, { url: "https://pay.test/start" });
  assert.equal(calls[0].url, "https://api.razorpay.com/v1/subscriptions");
  assert.equal(calls[0].headers.Authorization, "Basic " + btoa("key:secret"));
  assert.deepEqual(calls[0].body, {
    plan_id: "plan",
    total_count: 120,
    customer_notify: 1,
    notes: { user: auth.user.id, email: auth.user.email },
    start_at: Math.floor((await me()).trialEnd / 1000),
  });
  assert.equal(sub().status, "created");
  assert.equal(sub().ref, "sub_1");
});
test("billing: reject unsigned, oversized or unidentified webhooks", async () => {
  const { cloud, webhook, sub } = await setupBilling();
  const bad = await webhook("active", cloud.now() + DAY, { secret: "other" });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, "signature");
  assert.equal((await webhook("active", 0, { id: null })).status, 400);
  assert.equal(
    (await webhook("active", 0, { ref: "a".repeat(262144) })).status,
    413,
  );
  assert.equal((await webhook("active", 0, { user: "unknown" })).status, 200);
  assert.equal(sub(), undefined);
});
test("billing: one event grants paid time once and late events preserve paid time", async () => {
  const { cloud, webhook, me, sub } = await setupBilling();
  const end = cloud.now() + 30 * DAY;
  const first = await webhook("active", end, { id: "event" });
  assert.equal(first.status, 200);
  assert.equal((await me()).state, "active");
  assert.equal(sub().paid_until, end);
  assert.equal(
    (await webhook("halted", end - DAY, { id: "event" })).json.duplicate,
    true,
  );
  assert.equal((await me()).state, "active");
  await webhook("halted", end - DAY);
  assert.equal(sub().paid_until, end);
  assert.equal((await me()).state, "cancelled");
  cloud.setNow(end);
  assert.equal((await me()).state, "lapsed");
});
test("billing: allow grace, then prefer the provider state to the event", async () => {
  const { cloud, webhook, fake, me } = await setupBilling();
  const end = cloud.now() + DAY;
  await webhook("pending", end);
  assert.equal((await me()).state, "grace");
  assert.equal((await me()).until, end + 7 * DAY);
  fake.current = { status: "active", current_end: end / 1000 };
  await webhook("pending", end);
  assert.equal((await me()).state, "active");
});
test("billing: cancellation and a new checkout keep the paid days", async () => {
  const { cloud, auth, webhook, checkout, calls, me } = await setupBilling();
  const end = cloud.now() + 30 * DAY;
  await webhook("active", end);
  const result = await cloud.call("POST", "/api/billing/cancel", auth);
  assert.equal(result.json.entitlement.state, "cancelled");
  assert.deepEqual(calls.at(-1).body, { cancel_at_cycle_end: 1 });
  await checkout();
  assert.equal(calls.at(-1).body.start_at, end / 1000);
  assert.equal((await me()).until, end);
});
test("billing: redeem a pilot code once", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(new URL("../licensing/schema.sql", import.meta.url), "utf8"),
  );
  for (const code of ["good", "revoked"])
    db.prepare("INSERT INTO invites(id,revoked) VALUES (?,?)").run(
      await sha256Hex(code),
      Number(code === "revoked"),
    );
  const c = await createCloud({ PILOT_DB: d1(db) });
  const auth = await c.signIn("pilot@example.com");
  const redeem = (code) =>
    c.call("POST", "/api/redeem", { ...auth, body: { code } });
  const reply = await redeem("good");
  assert.equal(reply.json.entitlement.trialEnd, c.now() + 44 * DAY);
  assert.equal((await redeem("good")).status, 409);
  assert.equal((await redeem("revoked")).status, 400);
  assert.equal((await redeem("unknown")).status, 400);
  assert.equal(
    (await c.call("GET", "/api/me", auth)).json.entitlement.trialEnd,
    c.now() + 44 * DAY,
  );
});

test("billing: concurrent deliveries of the same event update the plan only once", async () => {
  const { cloud, webhook } = await setupBilling();
  const send = () => webhook("active", cloud.now() + DAY, { id: "repeated" });
  const deliveries = await Promise.all([send(), send()]);
  assert.equal(deliveries.filter((r) => r.json.duplicate).length, 1);
  assert.ok(deliveries.every((r) => r.status === 200 && r.json.ok));
  assert.equal(
    cloud.db.prepare("SELECT count(*) AS n FROM billing_events").get().n,
    1,
  );
});

test("billing: match the subscription before the notes and ignore stale references", async () => {
  const { cloud, webhook, auth, sub } = await setupBilling();
  const other = await cloud.signIn("other@example.com");
  const end = cloud.now() + 30 * DAY;
  await webhook("active", end);
  await webhook("cancelled", end, { user: other.user.id });
  assert.equal(sub().user, auth.user.id);
  assert.equal(sub().status, "cancelled");
  assert.equal(
    (await cloud.call("GET", "/api/me", other)).json.entitlement.state,
    "trial",
  );
  await webhook("active", end + DAY, { ref: "sub_old" });
  assert.equal(sub().ref, "sub_1");
  assert.equal(sub().paid_until, end);
});

test("billing: a short remaining trial does not delay checkout", async () => {
  const { cloud, checkout, calls } = await setupBilling();
  cloud.advance(14 * DAY - 3600000);
  assert.equal((await checkout()).status, 200);
  assert.equal(calls[0].body.start_at, undefined);
});

test("billing: parallel checkouts create only one subscription", async () => {
  const { checkout, calls } = await setupBilling();
  const responses = await Promise.all([checkout(), checkout()]);
  assert.deepEqual(responses.map((res) => res.status).sort(), [200, 409]);
  assert.equal(calls.length, 1);
});

test("billing: failed checkout allows another attempt", async () => {
  const { checkout, fake } = await setupBilling();
  fake.fail = true;
  assert.equal((await checkout()).status, 502);
  fake.fail = false;
  assert.equal((await checkout()).status, 200);
});
