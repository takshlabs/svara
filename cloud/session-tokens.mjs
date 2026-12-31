import { randomToken, sha256Hex } from "./crypto.mjs";
import { DAY } from "./entitlement.mjs";
import { HttpError } from "./http.mjs";

export const SESSION_IDLE = 180;
const ACCESS_TTL = 15 * 60_000;

export async function newDesktopTokens(now) {
  const token = randomToken();
  const refreshToken = randomToken();
  return {
    token, refreshToken,
    access: await sha256Hex(token),
    refresh: await sha256Hex(refreshToken),
    expiresAt: now + ACCESS_TTL,
  };
}

function signedOut() {
  return new HttpError(401, "Sign in again.", "auth");
}

export async function rotateDesktopTokens(DB, refreshToken, now) {
  if (typeof refreshToken !== "string" || !/^[\w-]{43}$/.test(refreshToken))
    throw signedOut();
  const old = await sha256Hex(refreshToken);
  const next = await newDesktopTokens(now);
  const [rotated] = await DB.batch([
    DB.prepare(`UPDATE sessions SET access_digest=?, access_until=?, refresh_digest=?, last_seen=?
      WHERE refresh_digest=? AND revoked=0 AND last_seen>? RETURNING id`)
      .bind(next.access, next.expiresAt, next.refresh, now, old, now - SESSION_IDLE * DAY),
    DB.prepare(`INSERT INTO spent_refresh_tokens (digest, session_id, spent)
      SELECT ?, id, ? FROM sessions WHERE refresh_digest=?`)
      .bind(old, now, next.refresh),
    DB.prepare(`INSERT INTO account_audit (id,user,action,created)
      SELECT ?, sessions.user, 'refresh-reuse', ? FROM sessions JOIN spent_refresh_tokens AS spent
        ON spent.session_id=sessions.id WHERE spent.digest=? AND sessions.refresh_digest<>? AND sessions.revoked=0`)
      .bind(crypto.randomUUID(), now, old, next.refresh),
    DB.prepare(`UPDATE sessions SET revoked=1
      WHERE id=(SELECT session_id FROM spent_refresh_tokens WHERE digest=?)
        AND refresh_digest<>?`).bind(old, next.refresh),
  ]);
  if (!rotated.results.length) throw signedOut();
  return { token: next.token, refreshToken: next.refreshToken, expiresAt: next.expiresAt };
}

export async function upgradeDesktopSession(DB, session, now) {
  if (session.kind !== "app") throw signedOut();
  const next = await newDesktopTokens(now);
  const changed = await DB.prepare(`UPDATE sessions SET access_digest=?, access_until=?, refresh_digest=?, last_seen=?
    WHERE id=? AND revoked=0 AND access_digest IS NULL`)
    .bind(next.access, next.expiresAt, next.refresh, now, session.id).run();
  if (!changed.meta.changes) throw signedOut();
  return { token: next.token, refreshToken: next.refreshToken, expiresAt: next.expiresAt };
}
