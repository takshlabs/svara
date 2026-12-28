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
import { googleConfigured, googleSignIn } from "./google.mjs";

import { publicRoutes, accountRoutes } from "./billing.mjs";
import { download } from "./download.mjs";
import { cleanup } from "./cleanup.mjs";
import { issuePass } from "./pass.mjs";

import { vaultRequest } from "./vault.mjs";
export { SyncVault } from "./vault.mjs";

const SERVICE_PREFIXES = ["/api/", "/webhooks/", "/download/"];

function publicUser(user) {
  return { id: user.id, email: user.email };
}

// Routes that run without a session.
const open = {
  ...publicRoutes,
  "GET /download/mac": ({ env }) => download(env, true),
  "GET /download/windows": ({ env }) => download(env, false),
  async "POST /api/auth/start"({ request, env, now }) {
    const body = await readJson(request);
    return json(
      await startSignIn(
        env,
        { email: body.email, ip: clientIp(request), purpose: body.purpose },
        now,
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

  async "POST /api/auth/google"({ request, env, url, now }) {
    const body = await readJson(request);
    return signedIn(env, url, now, await googleSignIn(env, body, now));
  },

  "GET /api/auth/config"({ env }) {
    return json({ google: googleConfigured(env) });
  },
};

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || "local";
}

// The app gets the token in the reply; the website gets it as a cookie.
async function signedIn(env, url, now, { token, user, session }) {
  const reply = {
    user: publicUser(user),
    entitlement: await accountEntitlement(env, user, now),
  };
  if (session.kind === "app") return json({ token, ...reply });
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
  async "GET /api/sync"(context) {
    requireApp(context);
    const { url, env, user } = context;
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
    return json({
      pass: await issuePass(env, context, entitlement, now),
      entitlement,
    });
  },
  async "POST /api/auth/signout"({ env, url, session, user, via }) {
    await revokeSession(env, user.id, session.id);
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

  async "POST /api/devices/revoke"({ request, env, user }) {
    const { id } = await readJson(request);
    if (typeof id !== "string" || !(await revokeSession(env, user.id, id)))
      throw new HttpError(404, "That device is not signed in.", "device");
    return json({ ok: true });
  },
};

async function route(request, env, ctx, url, now) {
  const key = `${request.method} ${url.pathname}`;
  if (request.method === "POST" && url.pathname.startsWith("/api/")) {
    if (request.headers.get("X-Svara") !== "1")
      throw new HttpError(
        403,
        "This request did not come from Svara.",
        "header",
      );
  }

  const context = { request, env, ctx, url, now };
  if (Object.hasOwn(open, key)) return open[key](context);
  if (!Object.hasOwn(secured, key))
    throw new HttpError(404, "Not found.", "not_found");

  const auth = await authenticate(env, request, now);
  if (!auth) throw new HttpError(401, "Sign in again.", "auth");
  if (
    request.method === "POST" &&
    auth.via === "cookie" &&
    !sameOrigin(request)
  )
    throw new HttpError(403, "This request came from another site.", "origin");
  return secured[key]({ ...context, ...auth });
}

export default {
  scheduled(event, env, ctx) {
    ctx.waitUntil(cleanup(env, Date.now()));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (
        url.pathname === "/download/" ||
        !SERVICE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
      )
        return env.ASSETS
          ? await env.ASSETS.fetch(request)
          : json({ error: "Not found.", code: "not_found" }, 404);

      const now = env.CLOCK ? env.CLOCK() : Date.now();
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
