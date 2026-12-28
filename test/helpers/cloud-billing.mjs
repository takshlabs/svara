import { createCloud } from "./cloud.mjs";
import { hmacHex } from "../../cloud/crypto.mjs";

export async function setupBilling() {
  const calls = [];
  const config = {
    BILLING_PROVIDER: "razorpay",
    RAZORPAY_KEY_ID: "key",
    RAZORPAY_KEY_SECRET: "secret",
    RAZORPAY_WEBHOOK_SECRET: "hook",
    RAZORPAY_PLAN_MONTHLY: "plan",
    PLAN_MONTHLY_PRICE: "499",
  };
  const fake = { current: null, fail: false };
  const cloud = await createCloud({
    ...config,
    async FETCH(url, options) {
      calls.push({
        url,
        method: options.method,
        body: options.body ? JSON.parse(options.body) : null,
        headers: options.headers,
      });
      if (fake.fail) return new Response(null, { status: 500 });
      if (options.method === "GET")
        return fake.current
          ? Response.json(fake.current)
          : new Response(null, { status: 503 });
      return Response.json({
        id: "sub_1",
        short_url: "https://pay.test/start",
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
      event: "subscription." + status,
      payload: {
        subscription: {
          entity: { id: ref, notes: { user }, status, current_end: end / 1000 },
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
