// Email-code sign-in, sessions and devices. Every function that depends on time takes `now` (ms since epoch).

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
import { sendCode } from "./mail.mjs";

export const CODE_TTL = 10 * 60_000;
export const CODE_ATTEMPTS = 5;
export const FAIL_BUDGET = 20;
export const MAX_DEVICES = 3;
export const SESSION_IDLE = 180;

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

export async function startSignIn(env, { email, ip }, now) {
  const address = normalizeEmail(email);
  if (!address) throw badEmail();
  const { DB } = env;
  const allowed =
    (await hit(DB, "send:ip:" + ip, 30, HOUR, now)) &&
    (await hit(DB, "send:min:" + address, 1, MINUTE, now)) &&
    (await hit(DB, "send:hour:" + address, 5, HOUR, now));
  if (!allowed)
    throw new HttpError(429, "Wait a minute, then ask for a new code.", "rate");

  const code = sixDigits();
  await DB.prepare(
    "INSERT OR REPLACE INTO codes (email, digest, created, expires, attempts) VALUES (?, ?, ?, ?, 0)",
  )
    .bind(
      address,
      await hmacHex(env.AUTH_SECRET, address + ":" + code),
      now,
      now + CODE_TTL,
    )
    .run();
  await sendCode(env, address, code);
  return { ok: true };
}

function maxDevices(env) {
  const cap = Number(env.MAX_DEVICES);
  return Number.isInteger(cap) && cap > 0 ? cap : MAX_DEVICES;
}

function label(value) {
  return typeof value === "string" ? value.trim().slice(0, 80) || null : null;
}

export async function verifySignIn(
  env,
  { email, code, device, name, platform },
  now,
) {
  const address = normalizeEmail(email);
  if (!address) throw badEmail();
  const { DB } = env;
  const failKey = "fail:" + address;

  if ((await used(DB, failKey, DAY, now)) >= FAIL_BUDGET)
    throw new HttpError(
      429,
      "Too many wrong codes. Try again tomorrow.",
      "rate",
    );

  // The attempt is spent in the same statement that reads the code, so parallel
  // guesses cannot get more than CODE_ATTEMPTS tries between them.
  const stored = await DB.prepare(
    "UPDATE codes SET attempts = attempts + 1 WHERE email = ? AND expires > ? AND attempts < ? RETURNING digest",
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

  const app = device !== undefined && device !== null;
  if (app && !(typeof device === "string" && /^[0-9a-f-]{36}$/.test(device)))
    throw new HttpError(
      400,
      "Svara could not identify this computer. Update Svara and try again.",
      "device",
    );

  let user = await DB.prepare(
    "SELECT id, email, created, trial_end FROM users WHERE email = ?",
  )
    .bind(address)
    .first();
  if (!user) {
    const emailDigest = await sha256Hex(address);
    const seen = await DB.prepare(
      "SELECT 1 AS seen FROM trials WHERE email_digest = ?",
    )
      .bind(emailDigest)
      .first();
    user = {
      id: crypto.randomUUID(),
      email: address,
      created: now,
      trial_end: seen ? now : now + TRIAL_DAYS * DAY,
    };
    await DB.batch([
      DB.prepare(
        "INSERT INTO users (id, email, created, trial_end) VALUES (?, ?, ?, ?)",
      ).bind(user.id, user.email, user.created, user.trial_end),
      DB.prepare(
        "INSERT OR IGNORE INTO trials (email_digest, at) VALUES (?, ?)",
      ).bind(emailDigest, now),
    ]);
  }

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

  const token = randomToken(32);
  const session = {
    id: await sha256Hex(token),
    user: user.id,
    device: app ? device : null,
    name: label(name),
    platform: label(platform),
    kind: app ? "app" : "web",
    created: now,
    last_seen: now,
    revoked: 0,
  };
  const insert = DB.prepare(
    "INSERT INTO sessions (id, user, device, name, platform, kind, created, last_seen, revoked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)",
  ).bind(
    session.id,
    session.user,
    session.device,
    session.name,
    session.platform,
    session.kind,
    session.created,
    session.last_seen,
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
  return { token, user, session };
}

export async function authenticate(env, request, now) {
  const bearer = /^Bearer\s+(\S+)$/i.exec(
    (request.headers.get("Authorization") ?? "").trim(),
  )?.[1];
  const token = bearer || cookie(request, "svara_session");
  if (!token) return null;

  const { DB } = env;
  const session = await DB.prepare(
    "SELECT id, user, device, name, platform, kind, created, last_seen, revoked FROM sessions WHERE id = ? AND revoked = 0 AND last_seen > ?",
  )
    .bind(await sha256Hex(token), now - SESSION_IDLE * DAY)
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
