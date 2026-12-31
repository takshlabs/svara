import { TRIAL_DAYS } from "./entitlement.mjs";

export function planCatalog(env) {
  const paid = [
    {
      id: "monthly", name: "Pro Monthly", period: "month", count: 120,
      ref: env.RAZORPAY_PLAN_MONTHLY,
      value: env.PLAN_MONTHLY_PRICE_PAISE || Number(env.PLAN_MONTHLY_PRICE) * 100,
    },
    {
      id: "annual", name: "Pro Annual", period: "year", count: 10,
      ref: env.RAZORPAY_PLAN_ANNUAL, value: env.PLAN_ANNUAL_PRICE_PAISE,
    },
  ];
  return paid.map(({ value, ...plan }) => {
    const amount = Number(value);
    return {
      ...plan,
      amount: Number.isSafeInteger(amount) && amount > 0 && amount < 1_500_000 ? amount : null,
      currency: "INR", trialDays: TRIAL_DAYS, features: ["cloudSync"],
    };
  });
}

export function plans(env) {
  return [
    ...planCatalog(env).filter(plan => plan.id === "monthly" || plan.ref)
      .map(({ ref, count: _count, amount, ...plan }) => ({
        ...plan, amount, price: amount === null ? null : amount / 100, available: Boolean(ref && amount),
      })),
    { id: "free", name: "Free", amount: 0, price: 0, currency: "INR", features: [] },
  ];
}
