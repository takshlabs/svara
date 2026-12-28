import { TRIAL_DAYS } from "./entitlement.mjs";
export function plans(env) {
  const price = Number(env.PLAN_MONTHLY_PRICE);
  return [
    {
      id: "monthly",
      name: "Svara",
      period: "month",
      currency: "INR",
      price: Number.isFinite(price) && price > 0 ? price : null,
      trialDays: TRIAL_DAYS,
    },
  ];
}
