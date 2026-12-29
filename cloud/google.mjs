// Google sign-in for the app: it opens the browser with PKCE and a loopback redirect, then sends the code
// here. The Worker exchanges it with GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. The id_token comes straight
// from Google's token endpoint over TLS, so OIDC allows using it without checking its signature.
// Codes and tokens are never logged.

import { createSession, findOrCreateUser, normalizeEmail } from "./auth.mjs";
import { fromB64 } from "./crypto.mjs";
import { HttpError } from "./http.mjs";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const REDIRECT = /^http:\/\/127\.0\.0\.1:\d{1,5}\/callback$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

export function googleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function unfinished() {
  return new HttpError(
    400,
    "Google sign-in did not finish. Try again.",
    "google",
  );
}

function claims(idToken) {
  const parts = typeof idToken === "string" ? idToken.split(".") : [];
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      new TextDecoder().decode(
        fromB64(base64 + "=".repeat((4 - (base64.length % 4)) % 4)),
      ),
    );
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
}

async function exchange(env, { code, verifier, redirectUri }) {
  const send = env.GOOGLE_FETCH ?? fetch;
  let res;
  try {
    res = await send(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
      }).toString(),
    });
  } catch {
    throw unfinished();
  }
  if (!res.ok) throw unfinished();
  let body;
  try {
    body = await res.json();
  } catch {
    throw unfinished();
  }
  return claims(body?.id_token);
}

export async function googleSignIn(
  env,
  { code, verifier, redirectUri, device, name, platform, persistent },
  now,
) {
  if (!googleConfigured(env))
    throw new HttpError(
      503,
      "Google sign-in is not available yet.",
      "google_off",
    );
  if (
    typeof code !== "string" ||
    !code ||
    code.length > 2048 ||
    typeof verifier !== "string" ||
    !VERIFIER.test(verifier) ||
    typeof redirectUri !== "string" ||
    !REDIRECT.test(redirectUri) ||
    Number(redirectUri.split(":")[2].split("/")[0]) > 65535
  )
    throw unfinished();

  const token = await exchange(env, { code, verifier, redirectUri });
  if (!token) throw unfinished();
  const audience = Array.isArray(token.aud) ? token.aud : [token.aud];
  if (
    !ISSUERS.includes(token.iss) ||
    !audience.includes(env.GOOGLE_CLIENT_ID) ||
    !(Number(token.exp) * 1000 > now) ||
    typeof token.sub !== "string" ||
    !token.sub
  )
    throw unfinished();
  const email = normalizeEmail(token.email);
  if (!email) throw unfinished();
  if (token.email_verified !== true && token.email_verified !== "true")
    throw new HttpError(
      400,
      "Your Google account email is not verified. Sign in with your email instead.",
      "google_email",
    );

  const { DB } = env;
  const known = await DB.prepare(
    "SELECT users.id, users.email, users.created, users.trial_end FROM identities JOIN users ON users.id = identities.user WHERE identities.provider = 'google' AND identities.subject = ?",
  )
    .bind(token.sub)
    .first();
  let user = known;
  if (known) {
    await DB.prepare(
      "UPDATE identities SET email = ? WHERE provider = 'google' AND subject = ? AND email IS NOT ?",
    )
      .bind(email, token.sub, email)
      .run();
  } else {
    // Google verified the address, so it is linked to the account with the same email.
    user = await findOrCreateUser(env, email, now);
    await DB.prepare(
      "INSERT INTO identities (provider, subject, user, email, created) VALUES ('google', ?, ?, ?, ?) ON CONFLICT(provider, subject) DO UPDATE SET user = excluded.user, email = excluded.email",
    )
      .bind(token.sub, user.id, email, now)
      .run();
  }

  return createSession(env, user, { device, name, platform, persistent }, now);
}
