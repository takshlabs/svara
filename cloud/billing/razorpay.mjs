import { HttpError } from "../http.mjs";

const endpoint = "https://api.razorpay.com/v1";
const encoder = new TextEncoder();
export const subscriptionStates = new Set([
  "created", "authenticated", "active", "pending", "halted", "paused", "cancelled", "completed", "expired",
]);

export function providerUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const { hostname } = url;
    if (url.protocol === "https:" && !url.port && !url.username && !url.password &&
        (["rzp.io", "rzp.link", "razorpay.com"].includes(hostname) || hostname.endsWith(".razorpay.com")))
      return url.href;
  } catch { /* Invalid provider URL. */ }
  return null;
}

export function modeOf(env) {
  return /^rzp_(test|live)_[A-Za-z0-9]+$/.exec(env.RAZORPAY_KEY_ID ?? "")?.[1] ?? null;
}

export async function requestProvider(env, path, method = "GET", body) {
  let response;
  try {
    response = await (env.FETCH ?? fetch)(endpoint + path, {
      method, redirect: "manual", signal: AbortSignal.timeout(7000),
      headers: {
        Authorization: "Basic " + btoa(env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET),
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.ok) return await response.json();
  } catch { /* A provider timeout or an invalid response can be retried. */ }
  if (response?.status === 400 && method !== "GET")
    throw new HttpError(409, "Razorpay cannot make this change for the current payment method or status.", "billing_action");
  throw new HttpError(502, "Could not reach Razorpay. Try again.", "billing");
}

export async function verifyWebhook(env, signature, raw) {
  if (!/^[a-f\d]{64}$/i.test(signature ?? "")) return false;
  const bytes = Uint8Array.from(signature.match(/../g), hex => Number.parseInt(hex, 16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.RAZORPAY_WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, bytes, raw);
}

export async function verifyPlan(env, plan) {
  const remote = await requestProvider(env, "/plans/" + encodeURIComponent(plan.ref));
  const cadence = plan.period === "month" ? "monthly" : "yearly";
  if (remote.id !== plan.ref || remote.period !== cadence || remote.interval !== 1 ||
      remote.item?.currency !== "INR" || remote.item?.amount !== plan.amount)
    throw new HttpError(503, "This plan has a billing configuration error.", "billing_plan");
}

const subscriptionPath = (ref) => "/subscriptions/" + encodeURIComponent(ref);
export const razorpay = {
  name: "razorpay",
  async checkout(env, user, sub, now, plan) {
    await verifyPlan(env, plan);
    const covered = Math.max(user.trial_end, sub?.paid_until ?? 0);
    const result = await requestProvider(env, "/subscriptions", "POST", {
      plan_id: plan.ref, total_count: plan.count, customer_notify: 1,
      notes: { user: user.id, planId: plan.id },
      ...(covered > now + 3600000 ? { start_at: Math.floor(covered / 1000) } : {}),
    });
    const url = providerUrl(result.short_url);
    if (!/^sub_[\w]+$/.test(result.id ?? "") || !url)
      throw new HttpError(502, "Razorpay did not send a checkout link.", "billing");
    return { ref: result.id, url };
  },
  fetch(env, ref) {
    return requestProvider(env, subscriptionPath(ref));
  },
  cancel(env, sub, immediately) {
    return requestProvider(env, subscriptionPath(sub.ref) + "/cancel", "POST",
      { cancel_at_cycle_end: immediately ? 0 : 1 });
  },
  action(env, ref, action, body) {
    return requestProvider(env, subscriptionPath(ref) + "/" + action, "POST", body);
  },
  async change(env, ref, plan) {
    await verifyPlan(env, plan);
    return requestProvider(env, subscriptionPath(ref), "PATCH",
      { plan_id: plan.ref, schedule_change_at: "cycle_end", customer_notify: 1 });
  },
  invoices(env, ref) {
    return requestProvider(env, "/invoices?subscription_id=" + encodeURIComponent(ref) + "&count=100");
  },
};
