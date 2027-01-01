import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import worker from "../cloud/worker.mjs";
import { createCloud } from "./helpers/cloud.mjs";

test("Razorpay durably accepts the exact webhook bytes once", async () => {
  const cloud = await createCloud({
    BILLING_PROVIDER: "razorpay", RAZORPAY_KEY_ID: "rzp_test_example",
    RAZORPAY_KEY_SECRET: "test", RAZORPAY_WEBHOOK_SECRET: "webhook",
    RAZORPAY_PLAN_MONTHLY: "plan_monthly", PLAN_MONTHLY_PRICE_PAISE: "49900",
  });
  const send = (body, signature) => worker.fetch(new Request("https://svara.test/webhooks/razorpay", {
    method: "POST", body, headers: { "x-razorpay-signature": signature, "x-razorpay-event-id": "event" },
  }), cloud.env, { waitUntil() {} });
  const body = '{ "event": "subscription.activated", "payload": {} }\n';
  const signature = createHmac("sha256", "webhook").update(body).digest("hex");
  assert.equal((await send(body.trim(), signature)).status, 400);
  assert.equal((await send(body, signature)).status, 200);
  assert.equal((await send(body, signature)).status, 200);
  const item = cloud.db.prepare("SELECT * FROM razorpay_inbox WHERE id=?").get("event");
  assert.equal(item.mode, "test");
  assert.equal(cloud.db.prepare("SELECT count(*) AS n FROM razorpay_inbox").get().n, 1);
});

test("hosted checkout returns to Srāva and a browser reply cannot activate a plan", async () => {
  const { setupBilling } = await import("./helpers/cloud-billing.mjs");
  const { cloud, checkout, sub } = await setupBilling({ BILLING_CHECKOUT_ORIGIN: "https://svara.test" });
  const { json } = await checkout();
  const url = new URL(json.url);
  assert.match(url.pathname, /^\/billing\/checkout\/[\w-]{43}$/);
  const get = path => worker.fetch(new Request(new URL(path, url)), cloud.env, { waitUntil() {} });
  const browser = await (await get(url.pathname)).text();
  assert.match(browser, /https:\/\/checkout.razorpay.com/);
  assert.match(browser, /location.replace\("\/billing\/return"\)/);
  assert.doesNotMatch(browser, /RAZORPAY_KEY_SECRET/);
  const returned = await (await get("/billing/return?subscription=active")).text();
  assert.match(returned, /srava:\/\/billing\/return/);
  assert.equal(sub().status, "created");
  cloud.advance(31 * 60_000);
  assert.match(await (await get(url.pathname)).text(), /Checkout link expired/);
});
