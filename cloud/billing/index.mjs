import { modeOf, razorpay } from "./razorpay.mjs";

export function billing(env) {
  const mode = modeOf(env);
  if (env.BILLING_PROVIDER !== "razorpay" || !mode ||
      (env.RAZORPAY_MODE && env.RAZORPAY_MODE !== mode) ||
      !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET || !env.RAZORPAY_PLAN_MONTHLY)
    return null;
  return razorpay;
}
