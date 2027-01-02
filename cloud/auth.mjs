// Email-code and password sign-in, sessions and devices. Every function that depends on time takes `now` (ms since epoch).

import {
  hmacHex,
  randomToken,
  sameText,
  sha256Hex,
  sixDigits,
} from "./crypto.mjs";
import { DAY, TRIAL_DAYS } from "./entitlement.mjs";
import { HttpError, cookie } from "./http.mjs";
import { hit, used } from "./limits.mjs";
import { SIGN_IN_PURPOSES, sendCode } from "./mail.mjs";
import {
  DUMMY_HASH,
  PASSWORD_MAX,
  checkPassword,
  hashPassword,
  verifyPassword,
} from "./password.mjs";

export const CODE_TTL = 10 * 60_000;
export const CODE_ATTEMPTS = 5;
export const FAIL_BUDGET = 20;
export const MAX_DEVICES = 3;
import { newDesktopTokens, SESSION_IDLE } from "./session-tokens.mjs";
export { SESSION_IDLE };

const MINUTE = 60_000;
const HOUR = 3_600_000;

export function normalizeEmail(s) {
  if (typeof s !== "string") return null;
  const email = s.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return null;
  return email;
}

function badEmail() {
  return new HttpError(400, "Enter a valid email address.", "email");
}

function expired() {
  return new HttpError(
    400,
    "That code has expired. Ask for a new one.",
    "expired",
  );
}

// `purpose` (signin, signup or reset) only changes the wording of the email.
export async function startSignIn(env, { email, ip, purpose }, now, defer) {
  const address = normalizeEmail(email);
  if (!address) throw badEmail();
  const { DB } = env;
  const allowed =
    (await hit(DB, "send:ip:" + ip, 30, HOUR, now)) &&
    (await hit(DB, "send:min:" + address, 1, MINUTE, now)) &&
    (await hit(DB, "send:hour:" + address, 5, HOUR, now));
  if (!allowed)
    throw new HttpError(429, "Wait a minute, then ask for a new code.", "rate");

  const send = async () => {
    if (purpose === "reset" && !(await DB.prepare("SELECT 1 FROM users WHERE email=?").bind(address).first()))
      return;
    const code = sixDigits();
    await DB.prepare(
      "INSERT OR REPLACE INTO codes (email, digest, created, expires, attempts, purpose) VALUES (?, ?, ?, ?, 0, ?)",
    )
      .bind(
        address,
        await hmacHex(env.AUTH_SECRET, address + ":" + code),
        now,
        now + CODE_TTL,
        SIGN_IN_PURPOSES.includes(purpose) ? purpose : null,
      )
      .run();
    await sendCode(
      env,
      address,
      code,
      SIGN_IN_PURPOSES.includes(purpose) ? purpose : "signin",
    );
  };
  if (purpose === "reset" && defer) {
    defer(send().catch(() => console.warn("Could not send the password reset email.")));
  } else {
    await send();
  }
  return { ok: true };
}

function maxDevices(env) {
  const cap = Number(env.MAX_DEVICES);
  return Number.isInteger(cap) && cap > 0 ? cap : MAX_DEVICES;
}

function label(value) {
  return typeof value === "string" ? value.trim().slice(0, 80) || null : null;
}

function badDevice() {
  return new HttpError(
    400,
    "Svara could not identify this computer. Update Svara and try again.",
    "device",
  );
}

function wrongPassword() {
  return new HttpError(400, "Email or password is incorrect.", "password");
}

// The user with this (normalized) email, created with a trial when there is none. A trial is
// given once per email address, even after the account was deleted.
export async function findOrCreateUser(env, address, now) {
  const { DB } = env;
  const user = await DB.prepare(
    "SELECT id, email, created, trial_end FROM users WHERE email = ?",
  )
    .bind(address)
    .first();
  if (user) return user;

  const emailDigest = await sha256Hex(address);
  const seen = await DB.prepare(
    "SELECT 1 AS seen FROM trials WHERE email_digest = ?",
  )
    .bind(emailDigest)
    .first();
  const created = {
    id: crypto.randomUUID(),
    email: address,
    created: now,
    trial_end: seen ? now : now + TRIAL_DAYS * DAY,
  };
  await DB.batch([
    DB.prepare(
      "INSERT OR IGNORE INTO users (id, email, created, trial_end) VALUES (?, ?, ?, ?)",
    ).bind(created.id, created.email, created.created, created.trial_end),
    DB.prepare(
      "INSERT OR IGNORE INTO trials (email_digest, at) VALUES (?, ?)",
    ).bind(emailDigest, now),
  ]);
  return DB.prepare("SELECT id, email, created, trial_end FROM users WHERE email=?").bind(address).first();
}

// A new session for `user`. With a device id it is an app session: the device cap applies and
// signing in again from the same device replaces its session. Without one it is a web session.
export async function createSession(
  env,
  user,
  { device, name, platform, persistent, sessionVersion } = {},
  now,
) {
  const { DB } = env;
  const app = device !== undefined && device !== null;
  if (app && !isDevice(device)) throw badDevice();

  if (app) {
    // Another computer, not this one: signing in again from the same device replaces its session.
    const others = await DB.prepare(
      "SELECT COUNT(*) AS n FROM sessions WHERE user = ? AND kind = 'app' AND revoked = 0 AND last_seen > ? AND device != ?",
    )
      .bind(user.id, now - SESSION_IDLE * DAY, device)
      .first("n");
    const cap = maxDevices(env);
    if (others >= cap)
      throw new HttpError(
        409,
        `Svara is signed in on ${cap} ${cap === 1 ? "computer" : "computers"}. Sign one out on your account page, then try again.`,
        "devices",
      );
  }

  const tokens = app && sessionVersion === 2 ? await newDesktopTokens(now) : null;
  const token = tokens?.token ?? randomToken(32);
  const session = {
    id: tokens ? crypto.randomUUID() : await sha256Hex(token),
    user: user.id,
    device: app ? device : null,
    name: label(name),
    platform: label(platform),
    kind: app ? "app" : "web",
    created: now,
    last_seen: now,
    revoked: 0,
    persistent: persistent === false ? 0 : 1,
  };
  const insert = DB.prepare(
    "INSERT INTO sessions (id, user, device, name, platform, kind, created, last_seen, revoked, persistent, access_digest, access_until, refresh_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)",
  ).bind(
    session.id,
    session.user,
    session.device,
    session.name,
    session.platform,
    session.kind,
    session.created,
    session.last_seen,
    session.persistent,
    tokens?.access ?? null, tokens?.expiresAt ?? null, tokens?.refresh ?? null,
  );
  await DB.batch(
    app
      ? [
          DB.prepare(
            "UPDATE sessions SET revoked = 1 WHERE user = ? AND device = ? AND revoked = 0",
          ).bind(user.id, device),
          insert,
        ]
      : [insert],
  );
  return { token, user, session, ...(tokens ? { refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt } : {}) };
}

// With `password`, a verified code also sets the password (sign-up) or replaces it (reset).
// A reset signs out every other session of the user.
export async function verifySignIn(
  env,
  { email, code, password, device, name, platform, persistent, sessionVersion },
  now,
) {
  const address = normalizeEmail(email);
  if (!address) throw badEmail();
  const { DB } = env;
  const failKey = "fail:" + address;

  // Checked before the code is spent, so a weak password does not cost the code.
  if (password !== undefined && password !== null) {
    const problem = checkPassword(password, address);
    if (problem) throw new HttpError(400, problem, "weak");
  }

  if ((await used(DB, failKey, DAY, now)) >= FAIL_BUDGET)
    throw new HttpError(
      429,
      "Too many wrong codes. Try again tomorrow.",
      "rate",
    );

  // The attempt is spent in the same statement that reads the code, so parallel
  // guesses cannot get more than CODE_ATTEMPTS tries between them.
  const stored = await DB.prepare(
    "UPDATE codes SET attempts = attempts + 1 WHERE email = ? AND expires > ? AND attempts < ? RETURNING digest, purpose",
  )
    .bind(address, now, CODE_ATTEMPTS)
    .first();
  if (!stored) throw expired();

  const typed = String(code ?? "").replace(/\s+/g, "");
  if (
    !sameText(
      stored.digest,
      await hmacHex(env.AUTH_SECRET, address + ":" + typed),
    )
  ) {
    await hit(DB, failKey, FAIL_BUDGET, DAY, now);
    throw new HttpError(
      400,
      "That code is not right. Check it and try again.",
      "code",
    );
  }

  // Only one of two parallel requests with the right code gets the row back.
  const spent = await DB.prepare(
    "DELETE FROM codes WHERE email = ? AND digest = ? RETURNING email",
  )
    .bind(address, stored.digest)
    .first();
  if (!spent) throw expired();

  if (device !== undefined && device !== null && !isDevice(device))
    throw badDevice();

  if (stored.purpose === "reset" && !(await DB.prepare("SELECT 1 FROM users WHERE email=?").bind(address).first()))
    throw expired();
  const user = await findOrCreateUser(env, address, now);

  if (password !== undefined && password !== null) {
    const hash = await hashPassword(password);
    const had = await DB.prepare(
      "SELECT 1 AS had FROM passwords WHERE user = ?",
    )
      .bind(user.id)
      .first();
    const save = DB.prepare(
      "INSERT INTO passwords (user, hash, updated) VALUES (?, ?, ?) ON CONFLICT(user) DO UPDATE SET hash = excluded.hash, updated = excluded.updated",
    ).bind(user.id, hash, now);
    // Revoking first means a reset is never blocked by the device cap.
    await DB.batch(
      had
        ? [
            save,
            DB.prepare(
              "UPDATE sessions SET revoked = 1 WHERE user = ? AND revoked = 0",
            ).bind(user.id),
          ]
        : [save],
    );
  }

  return createSession(env, user, { device, name, platform, persistent, sessionVersion }, now);
}

function isDevice(device) {
  return typeof device === "string" && /^[0-9a-f-]{36}$/.test(device);
}

// Unknown email, an account without a password and a wrong password give the same error and
// take the same time: each runs one Argon2id check.
export async function passwordSignIn(
  env,
  { email, password, ip, device, name, platform, persistent, sessionVersion },
  now,
) {
  const address = normalizeEmail(email);
  if (!address) throw badEmail();
  const { DB } = env;
  const failKey = "fail:" + address;

  if ((await used(DB, failKey, DAY, now)) >= FAIL_BUDGET)
    throw new HttpError(
      429,
      "Too many wrong tries. Try again tomorrow, or sign in with a code.",
      "rate",
    );
  const allowed =
    (await hit(DB, "pw:ip:" + (ip || "local"), 30, HOUR, now)) &&
    (await hit(DB, "pw:hour:" + address, 10, HOUR, now));
  if (!allowed)
    throw new HttpError(
      429,
      "Too many tries. Wait an hour, or sign in with a code.",
      "rate",
    );

  if (device !== undefined && device !== null && !isDevice(device))
    throw badDevice();

  const row = await DB.prepare(
    "SELECT users.id, users.email, users.created, users.trial_end, passwords.hash FROM users JOIN passwords ON passwords.user = users.id WHERE users.email = ?",
  )
    .bind(address)
    .first();
  const usable =
    typeof password === "string" &&
    password.length > 0 &&
    Array.from(password).length <= PASSWORD_MAX;
  const { ok, rehash } = await verifyPassword(
    row?.hash ?? DUMMY_HASH,
    usable ? password : "",
  );
  if (!row || !usable || !ok) {
    await hit(DB, failKey, FAIL_BUDGET, DAY, now);
    throw wrongPassword();
  }

  if (rehash)
    await DB.prepare(
      "UPDATE passwords SET hash = ?, updated = ? WHERE user = ? AND hash = ?",
    )
      .bind(await hashPassword(password), now, row.id, row.hash)
      .run();

  const { hash: _hash, ...user } = row;
  return createSession(env, user, { device, name, platform, persistent, sessionVersion }, now);
}

export async function authenticate(env, request, now) {
  const bearer = /^Bearer\s+(\S+)$/i.exec(
    (request.headers.get("Authorization") ?? "").trim(),
  )?.[1];
  const token = bearer || cookie(request, "svara_session");
  if (!token) return null;

  const { DB } = env;
  const digest = await sha256Hex(token);
  const session = await DB.prepare(
    "SELECT id, user, device, name, platform, kind, created, last_seen, revoked, access_until FROM sessions WHERE revoked = 0 AND last_seen > ? AND ((access_digest IS NULL AND id = ?) OR (access_digest = ? AND access_until > ?))",
  )
    .bind(now - SESSION_IDLE * DAY, digest, digest, now)
    .first();
  if (!session) return null;
  const user = await DB.prepare(
    "SELECT id, email, created, trial_end FROM users WHERE id = ?",
  )
    .bind(session.user)
    .first();
  if (!user) return null;

  if (session.last_seen < now - HOUR) {
    await DB.prepare("UPDATE sessions SET last_seen = ? WHERE id = ?")
      .bind(now, session.id)
      .run();
    session.last_seen = now;
  }
  return { session, user, via: bearer ? "bearer" : "cookie" };
}

export async function listDevices(
  env,
  userId,
  currentSessionId,
  now = env.CLOCK ? env.CLOCK() : Date.now(),
) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, platform, kind, created, last_seen FROM sessions WHERE user = ? AND revoked = 0 AND last_seen > ? ORDER BY last_seen DESC, created DESC, id",
  )
    .bind(userId, now - SESSION_IDLE * DAY)
    .all();
  return results.map((row) => ({
    id: row.id,
    name: row.name,
    platform: row.platform,
    kind: row.kind,
    created: row.created,
    lastSeen: row.last_seen,
    current: row.id === currentSessionId,
  }));
}

export async function revokeSession(env, userId, sessionId) {
  const result = await env.DB.prepare(
    "UPDATE sessions SET revoked = 1 WHERE id = ? AND user = ? AND revoked = 0",
  )
    .bind(sessionId, userId)
    .run();
  return result.meta.changes > 0;
}
