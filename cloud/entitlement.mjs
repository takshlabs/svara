// Plan state: what a user may do right now, from their trial and their subscription row.
// Pure and time-explicit: the caller passes `now` (ms since epoch).

export const DAY = 86_400_000;
export const TRIAL_DAYS = 14;
export const GRACE_DAYS = 7;
export const LEEWAY_DAYS = 3;
export const OFFLINE_DAYS = 14;
export const PILOT_DAYS = 30;

export function entitlement(user, sub, now) {
  const paidUntil = sub?.paid_until ?? 0;
  let state = "lapsed";
  let until = null;
  let renews = null;

  if (sub?.cancel_end && now < paidUntil) {
    state = "cancelled";
    until = paidUntil;
  } else if (sub?.status === "active" && sub.period_end && now < sub.period_end + LEEWAY_DAYS * DAY) {
    state = "active";
    until = sub.period_end + GRACE_DAYS * DAY;
    renews = sub.period_end;
  } else if (sub?.status === "authenticated" && now < sub.paid_until) {
    state = "active";
    until = sub.paid_until + GRACE_DAYS * DAY;
    renews = sub.paid_until;
  } else if (["pending", "halted"].includes(sub?.status) && now < sub.grace_end) {
    state = "grace";
    until = sub.grace_end;
  } else if (now < paidUntil) {
    state = "cancelled";
    until = paidUntil;
  } else if (now < user.trial_end) {
    state = "trial";
    until = user.trial_end;
  }

  return {
    state,
    entitled: state !== "lapsed",
    until,
    plan: sub?.plan ?? null,
    trialEnd: user.trial_end,
    periodEnd: sub?.period_end ?? null,
    provider: sub?.provider ?? null,
    renews,
    subscription: sub?.status ?? null,
  };
}
