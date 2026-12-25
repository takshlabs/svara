// The Svara Cloud Worker: /api/*, /webhooks/* and /download/* are handled here; everything else is a static asset.

import {
  authenticate,
  listDevices,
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

export { SyncVault } from "./vault.mjs";

const SERVICE_PREFIXES = ["/api/", "/webhooks/", "/download/"];

function publicUser(user) {
  return { id: user.id, email: user.email };
}

// Routes that run without a session.
const open = {
  async "POST /api/auth/start"({ request, env, now }) {
    const body = await readJson(request);
    const ip = request.headers.get("cf-connecting-ip") || "local";
    return json(await startSignIn(env, { email: body.email, ip }, now));
  },

  async "POST /api/auth/verify"({ request, env, url, now }) {
    const body = await readJson(request);
    const { token, user, session } = await verifySignIn(env, body, now);
    const reply = {
      user: publicUser(user),
      entitlement: await accountEntitlement(env, user, now),
    };
    if (session.kind === "app") return json({ token, ...reply });
    return json(reply, 200, {
      "Set-Cookie": sessionCookie(token, url.protocol === "https:"),
    });
  },
};

// Routes that need a session. Each handler also receives `session`, `user` and `via`.
const secured = {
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
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!SERVICE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)))
      return env.ASSETS
        ? env.ASSETS.fetch(request)
        : json({ error: "Not found.", code: "not_found" }, 404);

    try {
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
