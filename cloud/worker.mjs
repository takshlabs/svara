// The Svara Cloud Worker: /api/*, /webhooks/* and /download/* are handled here; everything else is a static asset.

import {
  authenticate,
  listDevices,
  passwordSignIn,
  revokeSession,
  startSignIn,
  verifySignIn,
} from "./auth.mjs";
import {
  HttpError,
  clearCookie,
  json,
  readJson,
  sameOrigin,
  sessionCookie,
} from "./http.mjs";
import { accountEntitlement } from "./subscriptions.mjs";
import { googleConfigured, googleSignIn, startGoogle } from "./google.mjs";

import { browserBilling } from "./billing/checkout-page.mjs";
import { reconcileRazorpay } from "./billing/events.mjs";
import { publicRoutes, accountRoutes } from "./billing.mjs";
import { rotateDesktopTokens, upgradeDesktopSession } from "./session-tokens.mjs";
import { hit } from "./limits.mjs";
import { download } from "./download.mjs";
import { audit, profile, profileRoutes } from "./profile.mjs";
import { cleanup } from "./cleanup.mjs";
import { issuePass } from "./pass.mjs";

import { vaultRequest } from "./vault.mjs";
export { SyncVault } from "./vault.mjs";

const SERVICE_PREFIXES = ["/api/", "/webhooks/", "/download/"];

function publicUser(user) {
  return { id: user.id, email: user.email };
}

// Routes that run without a session.
function sendEmail(purpose) {
  return async ({ request, env, now, ctx }) => {
    const body = await readJson(request);
    return json(await startSignIn(env, { email: body.email, ip: clientIp(request), purpose }, now, task => ctx.waitUntil(task)));
  };
}

const open = {
  ...publicRoutes,
  "POST /api/auth/signup": sendEmail("signup"),
  "POST /api/auth/forgot-password": sendEmail("reset"),
  "GET /download/mac": ({ env }) => download(env, true),
  "GET /download/windows": ({ env }) => download(env, false),
  async "POST /api/auth/start"({ request, env, now, ctx }) {
    const body = await readJson(request);
    return json(
      await startSignIn(
        env,
        { email: body.email, ip: clientIp(request), purpose: body.purpose },
        now, task => ctx.waitUntil(task),
      ),
    );
  },

  async "POST /api/auth/verify"({ request, env, url, now }) {
    const body = await readJson(request);
    return signedIn(env, url, now, await verifySignIn(env, body, now));
  },

  async "POST /api/auth/password"({ request, env, url, now }) {
    const body = await readJson(request);
    return signedIn(
      env,
      url,
      now,
      await passwordSignIn(env, { ...body, ip: clientIp(request) }, now),
    );
  },

  async "POST /api/auth/oauth/google/start"({ request, env, now }) {
    if (!(await hit(env.DB, "oauth:" + clientIp(request), 30, 300_000, now)))
      throw new HttpError(429, "Wait five minutes and try again.", "rate");
    const body = await readJson(request);
    const active = body.link === true ? await authenticate(env, request, now) : null;
    if (body.link === true && !active) throw new HttpError(401, "Sign in again.", "auth");
    if (active && active.via !== "bearer") throw new HttpError(403, "Use the desktop app.", "app");
    return json(await startGoogle(env, body, active?.user.id ?? null, now));
  },
  async "POST /api/auth/oauth/google/exchange"({ request, env, url, now }) {
    const body = await readJson(request);
    const active = body.link === true ? await authenticate(env, request, now) : null;
    if (body.link === true && !active) throw new HttpError(401, "Sign in again.", "auth");
    if (active && active.via !== "bearer") throw new HttpError(403, "Use the desktop app.", "app");
    const result = await googleSignIn(env, body, now, active?.user);
    return result.linked ? json(result) : signedIn(env, url, now, result);
  },
  "POST /api/auth/google"() {
    throw new HttpError(426, "Update Srāva to sign in with Google.", "upgrade");
  },

  async "POST /api/auth/refresh"({ request, env, now }) {
    if (!(await hit(env.DB, "refresh:" + clientIp(request), 120, 60_000, now)))
      throw new HttpError(429, "Wait a minute and try again.", "rate");
    const { refreshToken } = await readJson(request);
    return json(await rotateDesktopTokens(env.DB, refreshToken, now));
  },

  "GET /api/auth/config"({ env }) {
    return json({ google: googleConfigured(env) });
  },
};

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || "local";
}

// The app gets the token in the reply; the website gets it as a cookie.
async function signedIn(env, url, now, { token, user, session, refreshToken, expiresAt }) {
  const reply = {
    user: refreshToken ? await profile(env.DB, user) : publicUser(user),
    entitlement: await accountEntitlement(env, user, now),
  };
  if (session.kind === "app")
    return json({ token, ...reply, ...(refreshToken ? { refreshToken, expiresAt } : {}) });
  return json(reply, 200, {
    "Set-Cookie": sessionCookie(token, url.protocol === "https:"),
  });
}

function requireApp({ session, via }) {
  if (session.kind !== "app" || via !== "bearer")
    throw new HttpError(403, "Sign in from the Svara app.", "app");
}

// Routes that need a session. Each handler also receives `session`, `user` and `via`.
const secured = {
  ...accountRoutes,
  ...profileRoutes,
  async "POST /api/auth/upgrade"(context) {
    requireApp(context);
    return json(await upgradeDesktopSession(context.env.DB, context.session, context.now));
  },
  async "GET /api/sync"(context) {
    requireApp(context);
    const { url, env, user, session, now } = context;
    if (session.access_until && !(await accountEntitlement(env, user, now)).entitled)
      throw new HttpError(402, "Cloud sync requires Pro.", "plan");
    const since = Number(url.searchParams.get("since"));
    const limit = Number(url.searchParams.get("limit") ?? 500);
    const params = new URLSearchParams({
      since: Number.isSafeInteger(since) && since >= 0 ? since : 0,
      limit: Number.isInteger(limit) ? Math.max(1, Math.min(500, limit)) : 500,
    });
    return vaultRequest(env, user.id, "/pull?" + params, "GET");
  },
  async "POST /api/sync"(context) {
    requireApp(context);
    const { env, user, session, request, now } = context;
    if (!(await accountEntitlement(env, user, now)).entitled)
      throw new HttpError(
        402,
        "Your Svara plan has ended. Renew to sync changes.",
        "plan",
      );
    const { records } = await readJson(request, 1048576);
    if (Array.isArray(records) && records.length > 200)
      throw new HttpError(413, "This request is too large.", "size");
    return vaultRequest(env, user.id, "/push", "POST", {
      records,
      device: session.device,
      now,
    });
  },
  async "POST /api/sync/export"({ env, user }) {
    return vaultRequest(env, user.id, "/export");
  },
  async "POST /api/pass"(context) {
    requireApp(context);
    const { env, user, now } = context;
    const entitlement = await accountEntitlement(env, user, now);
    const { format } = context.request.body ? await readJson(context.request) : {};
    return json({
      pass: await issuePass(env, context, entitlement, now, format),
      entitlement,
    });
  },
  async "POST /api/auth/signout"({ env, url, session, user, via, now }) {
    await revokeSession(env, user.id, session.id);
    await audit(env.DB, user.id, "signout", now).run();
    return json(
      { ok: true },
      200,
      via === "cookie"
        ? { "Set-Cookie": clearCookie(url.protocol === "https:") }
        : {},
    );
  },

  async "GET /api/me"({ env, user, now }) {
    return json({
      user: publicUser(user),
      entitlement: await accountEntitlement(env, user, now),
    });
  },

  async "GET /api/devices"({ env, session, user, now }) {
    return json({ devices: await listDevices(env, user.id, session.id, now) });
  },

  async "POST /api/devices/revoke"({ request, env, user, now }) {
    const { id } = await readJson(request);
    if (typeof id !== "string" || !(await revokeSession(env, user.id, id)))
      throw new HttpError(404, "That device is not signed in.", "device");
    await audit(env.DB, user.id, "revoke-device", now).run();
    return json({ ok: true });
  },
};

const aliases = {
  "POST /api/auth/verify-email": "POST /api/auth/verify",
  "POST /api/auth/login": "POST /api/auth/password",
  "POST /api/auth/reset-password": "POST /api/auth/verify",
  "POST /api/auth/logout": "POST /api/auth/signout",
  "GET /api/auth/sessions": "GET /api/devices",
  "DELETE /api/me": "POST /api/account/delete",
};

async function route(request, env, ctx, url, now) {
  const requested = `${request.method} ${url.pathname}`;
  const key = Object.hasOwn(aliases, requested) ? aliases[requested] : requested;
  const revoke = request.method === "POST" && /^\/api\/auth\/sessions\/([\w-]{1,80})\/revoke$/.exec(url.pathname);
  if (!["GET", "HEAD"].includes(request.method) && url.pathname.startsWith("/api/")) {
    if (request.headers.get("X-Svara") !== "1")
      throw new HttpError(
        403,
        "This request did not come from Svara.",
        "header",
      );
  }

  const context = { request, env, ctx, url, now };
  if (Object.hasOwn(open, key)) return open[key](context);
  if (!revoke && !Object.hasOwn(secured, key))
    throw new HttpError(404, "Not found.", "not_found");

  const auth = await authenticate(env, request, now);
  if (!auth) throw new HttpError(401, "Sign in again.", "auth");
  if (
    !["GET", "HEAD"].includes(request.method) &&
    auth.via === "cookie" &&
    !sameOrigin(request)
  )
    throw new HttpError(403, "This request came from another site.", "origin");
  if (revoke) {
    if (!(await revokeSession(env, auth.user.id, revoke[1])))
      throw new HttpError(404, "That device is not signed in.", "device");
    await audit(env.DB, auth.user.id, "revoke-device", now).run();
    return json({ ok: true });
  }
  return secured[key]({ ...context, ...auth });
}

export default {
  scheduled(event, env, ctx) {
    if (event.cron === "17 3 * * *") ctx.waitUntil(cleanup(env, Date.now()));
    ctx.waitUntil(reconcileRazorpay(env, Date.now()));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      const now = env.CLOCK ? env.CLOCK() : Date.now();
      if (url.pathname.startsWith("/billing/")) return await browserBilling(request, env, url, now);
      if (
        url.pathname === "/download/" ||
        !SERVICE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
      )
        return env.ASSETS
          ? await env.ASSETS.fetch(request)
          : json({ error: "Not found.", code: "not_found" }, 404);

      return await route(request, env, ctx, url, now);
    } catch (error) {
      if (error instanceof HttpError)
        return json({ error: error.message, code: error.code }, error.status);
      console.error(error);
      return json(
        { error: "Svara Cloud hit a problem. Try again.", code: "server" },
        500,
      );
    }
  },
};
