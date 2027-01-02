import { modeOf } from "./billing/razorpay.mjs";
import { entitlement, DAY, GRACE_DAYS } from "./entitlement.mjs";

export async function getSubscription(DB, userId) {
  return DB.prepare("SELECT * FROM subscriptions WHERE user = ?")
    .bind(userId)
    .first();
}

export async function accountEntitlement(env, user, now) {
  const sub = await getSubscription(env.DB, user.id);
  const compatible = !sub?.billing_mode || sub.billing_mode === modeOf(env);
  return entitlement(user, compatible ? sub : null, now);
}

// If an event is present, guard the update and record its ID in the same D1 batch.
// A second delivery can finish its provider request before the first batch commits.
export function stateStatement(
  DB,
  userId,
  { provider, ref, plan, status, periodEnd },
  now,
  eventId = null,
) {
  const paidUntil = ["active", "cancelled"].includes(status)
    ? (periodEnd ?? 0)
    : 0;
  const graceEnd =
    status === "pending" && periodEnd ? periodEnd + GRACE_DAYS * DAY : null;
  return DB.prepare(
    `INSERT INTO subscriptions(user,provider,ref,plan,status,period_end,paid_until,grace_end,updated)
 SELECT ?,?,?,?,?,?,?,?,?
 WHERE ? IS NULL OR (
  NOT EXISTS(SELECT 1 FROM billing_events WHERE id=?)
  AND EXISTS(SELECT 1 FROM users WHERE id=?)
  AND NOT EXISTS(SELECT 1 FROM subscriptions WHERE user=? AND (provider='manual' OR ref<>?))
 )
 ON CONFLICT(user) DO UPDATE SET
 provider=coalesce(excluded.provider,subscriptions.provider),
 ref=coalesce(excluded.ref,subscriptions.ref),
 plan=coalesce(excluded.plan,subscriptions.plan),
 status=coalesce(excluded.status,subscriptions.status),
 period_end=coalesce(excluded.period_end,subscriptions.period_end),
 paid_until=max(subscriptions.paid_until,excluded.paid_until),
 grace_end=coalesce(excluded.grace_end,subscriptions.grace_end),
 updated=excluded.updated RETURNING *`,
  ).bind(
    userId,
    provider ?? null,
    ref ?? null,
    plan ?? null,
    status ?? null,
    periodEnd ?? null,
    paidUntil,
    graceEnd,
    now,
    eventId,
    eventId,
    userId,
    userId,
    ref ?? null,
  );
}

export function applyState(DB, userId, changes, now) {
  return stateStatement(DB, userId, changes, now).first();
}
