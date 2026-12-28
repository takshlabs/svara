import { json, readJson, HttpError, clearCookie, readText } from "./http.mjs";
import { hit } from "./limits.mjs";
import { normalizeEmail } from "./auth.mjs";
import { sha256Hex } from "./crypto.mjs";
import {
  accountEntitlement,
  getSubscription,
  stateStatement,
  applyState,
} from "./subscriptions.mjs";
import { plans } from "./plans.mjs";
import { vaultRequest } from "./vault.mjs";
import { DAY, PILOT_DAYS } from "./entitlement.mjs";
import { billing } from "./billing/index.mjs";

const live = (s) =>
  s?.provider === "razorpay" &&
  s.ref &&
  ["created", "authenticated", "active", "pending"].includes(s.status);

export const publicRoutes = {
  "GET /api/plans": ({ env }) =>
    json({ plans: plans(env), billing: Boolean(billing(env)) }),
  async "POST /webhooks/razorpay"({ env, request, now }) {
    const provider = billing(env);
    if (!provider) throw new HttpError(404, "Not found.", "not_found");
    const raw = await readText(request, 262144),
      id = request.headers.get("x-razorpay-event-id");
    if (
      !(await provider.verify(
        env,
        request.headers.get("x-razorpay-signature"),
        raw,
      ))
    )
      throw new HttpError(400, "Invalid signature.", "signature");
    if (!id) throw new HttpError(400, "Missing event ID.", "event");
    const db = env.DB;
    if (
      await db
        .prepare("SELECT id FROM billing_events WHERE id=?")
        .bind(id)
        .first()
    )
      return json({ ok: true, duplicate: true });
    const events = await provider.events(env, raw);
    const ops = [];
    for (const event of events) {
      const row =
        (await db
          .prepare("SELECT user AS id FROM subscriptions WHERE ref=?")
          .bind(event.ref)
          .first()) ||
        (await db
          .prepare("SELECT id FROM users WHERE id=?")
          .bind(event.user ?? "")
          .first());
      if (row)
        ops.push(
          stateStatement(
            db,
            row.id,
            { ...event, provider: provider.name, plan: "monthly" },
            now,
            id,
          ),
        );
    }
    ops.push(
      db
        .prepare("INSERT OR IGNORE INTO billing_events VALUES (?,?,?,?)")
        .bind(id, provider.name, events[0]?.type ?? null, now),
    );
    const results = await db.batch(ops);
    return json(
      results.at(-1).meta.changes
        ? { ok: true }
        : { ok: true, duplicate: true },
    );
  },
};

export const accountRoutes = {
  async "POST /api/billing/checkout"({ env, user, now }) {
    const provider = billing(env);
    if (!provider) throw new HttpError(503, "Payments open soon.", "billing");
    // Reserve the checkout before reading the plan. Parallel clicks must not create two subscriptions.
    const key = "checkout:" + user.id;
    if (!(await hit(env.DB, key, 1, 60_000, now)))
      throw new HttpError(409, "A payment is already in progress.", "billing");
    try {
      const sub = await getSubscription(env.DB, user.id);
      if (live(sub))
        throw new HttpError(409, "You already have a plan.", "billing");
      const { ref, url } = await provider.checkout(env, user, sub, now);
      await applyState(
        env.DB,
        user.id,
        { provider: provider.name, ref, status: "created", plan: "monthly" },
        now,
      );
      return json({ url });
    } finally {
      await env.DB.prepare("DELETE FROM limits WHERE k=? AND window_start=?")
        .bind(key, now)
        .run();
    }
  },
  async "POST /api/billing/cancel"({ env, user, now }) {
    const sub = await getSubscription(env.DB, user.id);
    const provider = billing(env);
    if (!provider || !live(sub))
      throw new HttpError(409, "There is no plan to cancel.", "billing");
    await provider.cancel(env, sub, false);
    await applyState(env.DB, user.id, { status: "cancelled" }, now);
    return json({ entitlement: await accountEntitlement(env, user, now) });
  },
  async "POST /api/redeem"({ env, user, now, request }) {
    if (!env.PILOT_DB)
      throw new HttpError(404, "Access codes are unavailable.", "redeem");
    const { code } = await readJson(request),
      digest = await sha256Hex(typeof code === "string" ? code.trim() : "");
    const invite = await env.PILOT_DB.prepare(
      "SELECT revoked FROM invites WHERE id=?",
    )
      .bind(digest)
      .first();
    if (!invite || invite.revoked)
      throw new HttpError(400, "That access code is not valid.", "redeem");
    const [updated] = await env.DB.batch([
      env.DB.prepare(
        "UPDATE users SET trial_end=max(?,trial_end)+? WHERE id=? AND NOT EXISTS(SELECT 1 FROM redemptions WHERE code_digest=?) RETURNING *",
      ).bind(now, PILOT_DAYS * DAY, user.id, digest),
      env.DB.prepare("INSERT OR IGNORE INTO redemptions VALUES (?,?,?)").bind(
        digest,
        user.id,
        now,
      ),
    ]);
    if (!updated.results.length)
      throw new HttpError(409, "That access code was already used.", "redeem");
    return json({
      entitlement: await accountEntitlement(env, updated.results[0], now),
    });
  },
  async "POST /api/account/delete"({ env, user, request, url, via }) {
    if (normalizeEmail((await readJson(request)).email) !== user.email)
      throw new HttpError(
        400,
        "Type your account email to confirm.",
        "confirm",
      );
    const sub = await getSubscription(env.DB, user.id);
    if (live(sub)) {
      const provider = billing(env);
      if (!provider)
        throw new HttpError(
          502,
          "Could not cancel your plan. Try again.",
          "billing",
        );
      await provider.cancel(env, sub, true);
    }
    if (!(await vaultRequest(env, user.id, "/destroy")).ok)
      throw new HttpError(502, "Could not delete your data.");
    const db = env.DB;
    await db.batch([
      db.prepare("DELETE FROM sessions WHERE user=?").bind(user.id),
      db.prepare("DELETE FROM subscriptions WHERE user=?").bind(user.id),
      db.prepare("DELETE FROM codes WHERE email=?").bind(user.email),
      db.prepare("DELETE FROM passwords WHERE user=?").bind(user.id),
      db.prepare("DELETE FROM identities WHERE user=?").bind(user.id),
      db.prepare("DELETE FROM users WHERE id=?").bind(user.id),
    ]);
    return json(
      { ok: true },
      200,
      via === "cookie"
        ? { "Set-Cookie": clearCookie(url.protocol === "https:") }
        : {},
    );
  },
};
