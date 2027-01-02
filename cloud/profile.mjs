import { hmacHex, sameText, sixDigits } from "./crypto.mjs";
import { HttpError, json, readJson } from "./http.mjs";
import { hit } from "./limits.mjs";
import { sendCode } from "./mail.mjs";
import { checkPassword, hashPassword, verifyPassword, PASSWORD_MAX } from "./password.mjs";
import { getSubscription } from "./subscriptions.mjs";
import { vaultRequest } from "./vault.mjs";

export function audit(DB, user, action, now) {
  return DB.prepare("INSERT INTO account_audit VALUES (?,?,?,?)")
    .bind(crypto.randomUUID(), user, action, now);
}

const presets = ["ice", "mint", "orchid", "cue"];
const actions = new Set(["delete", "set-password"]);
const expires = 10 * 60_000;

export async function profile(DB, user) {
  const row = await DB.prepare(`SELECT id, email, display_name AS displayName, avatar,
    EXISTS(SELECT 1 FROM identities WHERE user=users.id AND provider='google') AS google,
    EXISTS(SELECT 1 FROM passwords WHERE user=users.id) AS password
    FROM users WHERE id=?`).bind(user.id).first();
  if (!row) throw new HttpError(401, "Sign in again.", "auth");
  return { ...row, google: Boolean(row.google), password: Boolean(row.password), emailVerified: true };
}

function confirmationError() {
  return new HttpError(400, "Enter a valid code. Ask for a new code if it expired.", "confirm");
}

export async function confirmAccount({ env, user, session, now }, purpose, code) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) throw confirmationError();
  const { DB } = env;
  const found = await DB.prepare(`UPDATE account_challenges SET attempts=attempts+1
    WHERE user=? AND purpose=? AND session_id=? AND expires>? AND attempts<5 RETURNING digest`)
    .bind(user.id, purpose, session.id, now).first();
  if (!found || !sameText(found.digest, await hmacHex(env.AUTH_SECRET, [user.id, purpose, session.id, code].join(":"))))
    throw confirmationError();
  const deleted = await DB.prepare("DELETE FROM account_challenges WHERE user=? AND purpose=? AND digest=?")
    .bind(user.id, purpose, found.digest).run();
  if (!deleted.meta.changes) throw confirmationError();
}

async function savePassword(context, add) {
  const { env, user, session, request, now } = context;
  const { DB } = env;
  const body = await readJson(request);
  const purpose = add ? "set-password" : "change-password";
  if (!(await hit(DB, purpose + ":" + user.id, 5, 3600_000, now)))
    throw new HttpError(429, "Wait one hour and try again.", "rate");
  const problem = checkPassword(body.password, user.email);
  if (problem) throw new HttpError(400, problem, "weak");
  const row = await DB.prepare("SELECT hash FROM passwords WHERE user=?").bind(user.id).first();
  if (add && row) throw new HttpError(409, "Use Change password.", "password");
  if (add) await confirmAccount(context, purpose, body.code);
  else if (!row || typeof body.currentPassword !== "string" || body.currentPassword.length > PASSWORD_MAX * 2 ||
      !(await verifyPassword(row.hash, body.currentPassword)).ok)
    throw new HttpError(400, "Your current password is incorrect.", "password");
  const hash = await hashPassword(body.password);
  const change = add
    ? DB.prepare("INSERT INTO passwords (user, hash, updated) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(user.id, hash, now)
    : DB.prepare("UPDATE passwords SET hash=?, updated=? WHERE user=? AND hash=?").bind(hash, now, user.id, row.hash);
  const result = await change.run();
  if (!result.meta.changes) throw new HttpError(409, "Your password changed. Refresh and try again.", "password");
  await DB.batch([
    DB.prepare("UPDATE sessions SET revoked=1 WHERE user=? AND id<>?").bind(user.id, session.id),
    audit(DB, user.id, purpose, now),
  ]);
  return json({ profile: await profile(DB, user) });
}

export const profileRoutes = {
  async "GET /api/me/profile"({ env, user }) {
    return json({ profile: await profile(env.DB, user) });
  },
  async "PATCH /api/me"({ env, user, request, now }) {
    const { displayName, avatar } = await readJson(request);
    if (typeof displayName !== "string" || displayName.trim().length > 80 ||
        /[\p{Cc}]/u.test(displayName) || (avatar !== null && !presets.includes(avatar)))
      throw new HttpError(400, "Enter a display name of up to 80 characters and select an avatar.", "profile");
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET display_name=?, avatar=? WHERE id=?").bind(displayName.trim(), avatar, user.id),
      audit(env.DB, user.id, "profile", now),
    ]);
    return json({ profile: await profile(env.DB, user) });
  },
  async "POST /api/account/challenge"({ env, user, session, request, now }) {
    const { purpose } = await readJson(request);
    if (!actions.has(purpose)) throw confirmationError();
    if (!(await hit(env.DB, "challenge:" + user.id, 1, 60_000, now)) ||
        !(await hit(env.DB, "challenge/hour:" + user.id, 5, 3600_000, now)))
      throw new HttpError(429, "Wait before you request a new code.", "rate");
    const code = sixDigits();
    const digest = await hmacHex(env.AUTH_SECRET, [user.id, purpose, session.id, code].join(":"));
    await env.DB.prepare(`INSERT OR REPLACE INTO account_challenges
      (user, purpose, session_id, digest, expires) VALUES (?,?,?,?,?)`)
      .bind(user.id, purpose, session.id, digest, now + expires).run();
    await sendCode(env, user.email, code, purpose);
    return json({ ok: true });
  },
  "POST /api/me/set-password": (context) => savePassword(context, true),
  "POST /api/me/change-password": (context) => savePassword(context, false),
  async "POST /api/account/export"({ env, user }) {
    const sync = await vaultRequest(env, user.id, "/export");
    if (!sync.ok) throw new HttpError(502, "Could not export your account data. Try again.", "export");
    return json({
      profile: await profile(env.DB, user),
      subscription: await getSubscription(env.DB, user.id),
      librarySync: await sync.json(),
    });
  },
};
