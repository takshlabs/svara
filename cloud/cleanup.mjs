import { SESSION_IDLE } from "./auth.mjs";
import { DAY } from "./entitlement.mjs";
export async function cleanup({ DB }, now) {
  const result = await DB.batch([
    DB.prepare("DELETE FROM codes WHERE expires<?").bind(now - DAY),
    DB.prepare("DELETE FROM google_flows WHERE expires<?").bind(now),
    DB.prepare("DELETE FROM account_challenges WHERE expires<?").bind(now),
    DB.prepare("DELETE FROM spent_refresh_tokens WHERE spent<?").bind(now - (SESSION_IDLE + 30) * DAY),
    DB.prepare("DELETE FROM billing_checkout_links WHERE expires<?").bind(now),
    DB.prepare("DELETE FROM limits WHERE window_start<?").bind(now - 2 * DAY),
    DB.prepare(
      "DELETE FROM sessions WHERE (revoked=1 AND last_seen<?) OR last_seen<?",
    ).bind(now - 30 * DAY, now - (SESSION_IDLE + 30) * DAY),
  ]);
  return Object.fromEntries(
    ["codes", "googleFlows", "challenges", "refreshTokens", "checkoutLinks", "limits", "sessions"].map((k, i) => [k, result[i].meta.changes]),
  );
}
