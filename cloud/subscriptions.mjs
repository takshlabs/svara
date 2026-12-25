import { entitlement } from "./entitlement.mjs";

export async function getSubscription(DB, userId) {
  return DB.prepare("SELECT * FROM subscriptions WHERE user = ?")
    .bind(userId)
    .first();
}

export async function accountEntitlement(env, user, now) {
  return entitlement(user, await getSubscription(env.DB, user.id), now);
}
