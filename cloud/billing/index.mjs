import { razorpay } from "./razorpay.mjs";

export function billing(env) {
  if (
    env.BILLING_PROVIDER === "razorpay" &&
    env.RAZORPAY_KEY_ID &&
    env.RAZORPAY_KEY_SECRET &&
    env.RAZORPAY_WEBHOOK_SECRET &&
    env.RAZORPAY_PLAN_MONTHLY
  )
    return razorpay;
  return null;
}
