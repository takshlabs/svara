import { createCloud } from "./cloud.mjs";
import { hmacHex } from "../../cloud/crypto.mjs";

export async function setupBilling(overrides = {}) {
  const calls = [];
  const config = {
    BILLING_PROVIDER: "razorpay",
    RAZORPAY_KEY_ID: "rzp_test_key",
    RAZORPAY_KEY_SECRET: "secret",
    RAZORPAY_WEBHOOK_SECRET: "hook",
    RAZORPAY_PLAN_MONTHLY: "plan_monthly",
    RAZORPAY_PLAN_ANNUAL: "plan_annual", PLAN_ANNUAL_PRICE_PAISE: "499900",
    PLAN_MONTHLY_PRICE: "499",
  };
  const fake = { current: null, fail: false };
  const cloud = await createCloud({
    ...config,
    ...overrides,
    async FETCH(url, options) {
      calls.push({
        url,
        method: options.method,
        body: options.body ? JSON.parse(options.body) : null,
        headers: options.headers,
      });
      if (fake.fail) return new Response(null, { status: 500 });
      if (url.includes("/plans/")) {
        const id = url.split("/").at(-1);
        const annual = id === config.RAZORPAY_PLAN_ANNUAL;
        return Response.json({ id, period: annual ? "yearly" : "monthly", interval: 1,
          item: { amount: annual ? 499900 : 49900, currency: "INR" } });
      }
      if (options.method === "GET")
        return fake.current
          ? Response.json(fake.current)
          : new Response(null, { status: 503 });
      if (url.endsWith("/cancel")) {
        return Response.json({ id: "sub_1", status: "cancelled" });
      }
      return Response.json({
        id: "sub_1",
        short_url: "https://rzp.io/i/test",
      });
    },
  });
  const auth = await cloud.signIn("buyer@example.com");
  const checkout = () => cloud.call("POST", "/api/billing/checkout", auth);
  const me = async () =>
    (await cloud.call("GET", "/api/me", auth)).json.entitlement;
  const sub = () =>
    cloud.db
      .prepare("SELECT * FROM subscriptions WHERE user=?")
      .get(auth.user.id);
  async function webhook(
    status,
    end,
    {
      id = crypto.randomUUID(),
      secret = "hook",
      user = auth.user.id,
      ref = "sub_1",
    } = {},
  ) {
    const body = {
      event: "subscription." + (status === "active" ? "activated" : status),
      created_at: Math.floor(cloud.now() / 1000),
      payload: {
        subscription: {
          entity: { id: ref, notes: { user }, status: status === "charged" ? "active" : status, current_end: end / 1000 },
        },
      },
    };
    return cloud.call("POST", "/webhooks/razorpay", {
      body,
      headers: {
        "X-Svara": null,
        "x-razorpay-event-id": id,
        "x-razorpay-signature": await hmacHex(secret, JSON.stringify(body)),
      },
    });
  }
  return { cloud, auth, calls, fake, checkout, webhook, me, sub };
}
