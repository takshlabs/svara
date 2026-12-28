import { HttpError } from "../http.mjs";
import { hmacHex, sameText } from "../crypto.mjs";

const endpoint = "https://api.razorpay.com/v1/subscriptions";
async function request(env, path, body) {
  const response = await (env.FETCH ?? fetch)(endpoint + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization:
        "Basic " + btoa(env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error("Payment service request failed.");
  return response;
}

export function mapStatus(value) {
  return [
    "active",
    "authenticated",
    "pending",
    "cancelled",
    "created",
  ].includes(value)
    ? value
    : "lapsed";
}

export const razorpay = {
  name: "razorpay",
  async checkout(env, user, sub, now) {
    const covered = Math.max(user.trial_end, sub?.paid_until ?? 0);
    try {
      const response = await request(env, "", {
        plan_id: env.RAZORPAY_PLAN_MONTHLY,
        total_count: 120,
        customer_notify: 1,
        notes: { user: user.id, email: user.email },
        ...(covered > now + 3600000
          ? { start_at: Math.floor(covered / 1000) }
          : {}),
      });
      const { id, short_url } = await response.json();
      if (!id || !short_url?.startsWith("https://"))
        throw Error("Missing checkout details.");
      return { ref: id, url: short_url };
    } catch {
      throw new HttpError(
        502,
        "Could not start the payment. Try again.",
        "billing",
      );
    }
  },
  async cancel(env, sub, immediately) {
    try {
      await request(env, "/" + encodeURIComponent(sub.ref) + "/cancel", {
        cancel_at_cycle_end: immediately ? 0 : 1,
      });
    } catch {
      throw new HttpError(
        502,
        "Could not cancel your plan. Try again.",
        "billing",
      );
    }
  },
  async verify(env, signature, raw) {
    return sameText(
      signature ?? "",
      await hmacHex(env.RAZORPAY_WEBHOOK_SECRET, raw),
    );
  },
  async events(env, raw) {
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "Invalid event.", "body");
    }
    const entity = event?.payload?.subscription?.entity;
    if (
      typeof event?.event !== "string" ||
      !event.event.startsWith("subscription.") ||
      !entity?.id
    )
      return [];
    let current = entity;
    try {
      const latest = await (
        await request(env, "/" + encodeURIComponent(entity.id))
      ).json();
      if (latest?.status) current = latest;
    } catch {
      // The authenticated event is the fallback if the provider is unavailable.
    }
    return [
      {
        type: event.event,
        ref: entity.id,
        user: entity.notes?.user,
        status: mapStatus(current.status),
        periodEnd: current.current_end ? current.current_end * 1000 : undefined,
      },
    ];
  },
};
