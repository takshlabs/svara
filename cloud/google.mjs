import { createSession, findOrCreateUser, normalizeEmail } from "./auth.mjs";
import { b64url, fromB64, randomToken, sha256Hex } from "./crypto.mjs";
import { HttpError } from "./http.mjs";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const REDIRECT = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/callback$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const RANDOM = /^[A-Za-z0-9_-]{43}$/;
const encoder = new TextEncoder();
let keyCache;

export function googleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function unfinished() {
  return new HttpError(400, "Google sign-in did not finish. Try again.", "google");
}

function requireGoogle(env) {
  if (!googleConfigured(env))
    throw new HttpError(503, "Google sign-in is not available yet.", "google_off");
}

function redirectAllowed(value) {
  const match = typeof value === "string" && REDIRECT.exec(value);
  return match && Number(match[1]) <= 65535;
}

export async function startGoogle(env, { state, challenge, redirectUri }, linkUser, now) {
  requireGoogle(env);
  if (!RANDOM.test(state ?? "") || !RANDOM.test(challenge ?? "") || !redirectAllowed(redirectUri))
    throw unfinished();
  const nonce = randomToken();
  const result = await env.DB.prepare(`INSERT OR IGNORE INTO google_flows
    (state_digest, challenge, redirect_uri, nonce, link_user, expires) VALUES (?,?,?,?,?,?)`)
    .bind(await sha256Hex(state), challenge, redirectUri, nonce, linkUser, now + 300_000).run();
  if (!result.meta.changes) throw unfinished();
  return { nonce };
}

function decode(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return fromB64(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
}

async function keysFor(env, kid, now) {
  if (env.GOOGLE_KEYS) return env.GOOGLE_KEYS;
  if (keyCache?.until > now && keyCache.keys.some(key => key.kid === kid))
    return keyCache.keys;
  const response = await fetch(GOOGLE_KEYS_URL, { redirect: "manual", signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw unfinished();
  const { keys } = await response.json();
  if (!Array.isArray(keys)) throw unfinished();
  const seconds = Number(/max-age=(\d+)/.exec(response.headers.get("Cache-Control") ?? "")?.[1] ?? 300);
  keyCache = { keys, until: now + Math.min(seconds, 86400) * 1000 };
  return keys;
}

async function verifyGoogleToken(env, value, now) {
  const parts = typeof value === "string" && value.length < 32768 ? value.split(".") : [];
  if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) throw unfinished();
  try {
    const [head, body, sig] = parts;
    const decoder = new TextDecoder();
    const { alg, kid } = JSON.parse(decoder.decode(decode(head)));
    if (alg !== "RS256" || typeof kid !== "string") throw unfinished();
    const jwk = (await keysFor(env, kid, now)).find(key => key.kid === kid && key.kty === "RSA");
    if (!jwk) throw unfinished();
    const key = await crypto.subtle.importKey(
      "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"],
    );
    if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decode(sig), encoder.encode(head + "." + body))))
      throw unfinished();
    return JSON.parse(decoder.decode(decode(body)));
  } catch {
    throw unfinished();
  }
}

async function exchange(env, { code, verifier, redirectUri }, now) {
  const send = env.GOOGLE_FETCH ?? fetch;
  let body;
  try {
    const response = await send(GOOGLE_TOKEN_URL, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code", code, code_verifier: verifier,
        redirect_uri: redirectUri, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      }).toString(),
    });
    if (!response.ok) throw unfinished();
    body = await response.json();
  } catch {
    throw unfinished();
  }
  return verifyGoogleToken(env, body?.id_token, now);
}

export async function googleSignIn(env, body, now, activeUser = null) {
  requireGoogle(env);
  const { code, verifier, redirectUri, state } = body;
  if (typeof code !== "string" || !code || code.length > 2048 ||
      typeof verifier !== "string" || !VERIFIER.test(verifier) ||
      typeof state !== "string" || !RANDOM.test(state) || !redirectAllowed(redirectUri))
    throw unfinished();

  const { DB } = env;
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))));
  const flow = await DB.prepare(`DELETE FROM google_flows WHERE state_digest=? AND challenge=?
    AND redirect_uri=? AND link_user IS ? AND expires>? RETURNING nonce, link_user`)
    .bind(await sha256Hex(state), challenge, redirectUri, activeUser?.id ?? null, now).first();
  if (!flow) throw unfinished();
  const token = await exchange(env, body, now);
  const audience = Array.isArray(token?.aud) ? token.aud : [token?.aud];
  if (!ISSUERS.includes(token?.iss) || !audience.includes(env.GOOGLE_CLIENT_ID) ||
      ((token.azp != null || audience.length > 1) && token.azp !== env.GOOGLE_CLIENT_ID) ||
      !Number.isFinite(token.exp) || token.exp * 1000 <= now ||
      typeof token.sub !== "string" || !token.sub || token.sub.length > 255 || token.nonce !== flow.nonce)
    throw unfinished();
  const email = normalizeEmail(token.email);
  if (!email) throw unfinished();
  if (token.email_verified !== true && token.email_verified !== "true")
    throw new HttpError(400, "Google has not verified this email. Sign in with your email.", "google_email");

  const known = await DB.prepare(`SELECT users.* FROM identities JOIN users ON users.id=identities.user
    WHERE identities.provider='google' AND identities.subject=?`).bind(token.sub).first();
  let user = known;
  if (activeUser && (email !== activeUser.email || (known && known.id !== activeUser.id)))
    throw new HttpError(409, "Select a Google account with your Srāva email address.", "google_link");

  if (!user) {
    const existing = await DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
    const authoritative = email.endsWith("@gmail.com") || token.hd === email.split("@")[1];
    if (!activeUser && (existing || !authoritative))
      throw new HttpError(409, "Sign in with your email. Then link Google in Settings.", "google_link");
    user = activeUser ?? await findOrCreateUser(env, email, now);
    await DB.prepare(`INSERT OR IGNORE INTO identities (provider, subject, user, email, created)
      VALUES ('google', ?, ?, ?, ?)`).bind(token.sub, user.id, email, now).run();
    const linked = await DB.prepare("SELECT user FROM identities WHERE provider='google' AND subject=?")
      .bind(token.sub).first();
    if (linked?.user !== user.id) throw unfinished();
  }
  await DB.prepare("UPDATE identities SET email=? WHERE provider='google' AND subject=? AND user=?")
    .bind(email, token.sub, user.id).run();
  if (activeUser) return { linked: true };
  if (!known && typeof token.name === "string") {
    const name = token.name.replace(/\p{Cc}/gu, "").trim().slice(0, 80);
    if (name) await DB.prepare("UPDATE users SET display_name=? WHERE id=? AND display_name IS NULL")
      .bind(name, user.id).run();
  }
  return createSession(env, user, body, now);
}
