import { json, readJson, HttpError, clearCookie } from "./http.mjs";
import { hit } from "./limits.mjs";
import { normalizeEmail } from "./auth.mjs";
import { sha256Hex } from "./crypto.mjs";
import { accountEntitlement, getSubscription } from "./subscriptions.mjs";
import { planCatalog, plans } from "./plans.mjs";
import { vaultRequest } from "./vault.mjs";
import { DAY, PILOT_DAYS } from "./entitlement.mjs";
import { audit, confirmAccount } from "./profile.mjs";
import { checkoutLink } from "./billing/checkout-page.mjs";
import { billing } from "./billing/index.mjs";
import { modeOf, providerUrl } from "./billing/razorpay.mjs";
import { receiveRazorpay, subscriptionDetails, subscriptionUpdate, syncInvoices, syncSubscription } from "./billing/events.mjs";

const openStates = new Set(["created", "authenticated", "active", "pending", "halted", "paused"]);
const openSubscription = (sub) => sub?.provider === "razorpay" && sub.ref && openStates.has(sub.status);

function checkBilling(env) {
  const provider = billing(env);
  if (!provider) throw new HttpError(503, "Billing is unavailable.", "billing");
  return provider;
}

function canUseSubscription(env, row) {
  if (!openSubscription(row) || (row.billing_mode && row.billing_mode !== modeOf(env)))
    throw new HttpError(409, "There is no subscription for this action.", "billing");
  return row;
}

function getPlan(env, id) {
  const plan = planCatalog(env).find(plan => plan.id === id);
  if (!plan?.ref || !plan.amount) throw new HttpError(400, "Select an available plan.", "plan");
  return plan;
}

function invoiceRows(DB, mode, user) {
  return DB.prepare(`SELECT id, number, amount, status, issued, url FROM billing_invoices
    WHERE mode=? AND user=? ORDER BY issued DESC LIMIT 100`).bind(mode, user).all();
}

async function billingInfo(env, user, now) {
  const row = await getSubscription(env.DB, user.id);
  const mode = modeOf(env);
  const sub = row?.provider === "razorpay" && (!row.billing_mode || row.billing_mode === mode) ? row : null;
  const invoices = mode ? await invoiceRows(env.DB, mode, user.id) : { results: [] };
  return {
    enabled: Boolean(billing(env)), mode, plans: plans(env),
    entitlement: await accountEntitlement(env, user, now),
    subscription: sub && { status: sub.status, plan: sub.plan, periodEnd: sub.period_end,
      cancelAtPeriodEnd: Boolean(sub.cancel_end), nextPlan: sub.next_plan },
    invoices: invoices.results.map(invoice => ({ ...invoice, url: Boolean(invoice.url) })),
  };
}

export const publicRoutes = {
  "GET /api/plans": ({ env }) => json({ plans: plans(env), billing: Boolean(billing(env)), mode: modeOf(env) }),
  "POST /webhooks/razorpay": receiveRazorpay,
};

async function checkout({ env, user, now, request }) {
  const provider = checkBilling(env);
  const { planId = "monthly" } = request.headers.get("Content-Type")?.includes("application/json")
    ? await readJson(request) : {};
  const plan = getPlan(env, planId);
  const key = "checkout:" + user.id;
  if (!(await hit(env.DB, key, 1, 60_000, now)))
    throw new HttpError(409, "A checkout is in progress.", "billing");
  try {
    const sub = await getSubscription(env.DB, user.id);
    if (openSubscription(sub)) {
      canUseSubscription(env, sub);
      if (sub.plan === plan.id && sub.status === "created" && providerUrl(sub.checkout_url))
        return json({ url: await checkoutLink(env, user, sub.ref, sub.checkout_url, now) });
      throw new HttpError(409, "Manage your current subscription first.", "billing");
    }
    const { ref, url } = await provider.checkout(env, user, sub, now, plan);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO subscriptions (user,provider,ref,plan,status,updated,billing_mode,checkout_url)
        VALUES (?,'razorpay',?,?,'created',?,?,?)
        ON CONFLICT(user) DO UPDATE SET provider=excluded.provider, ref=excluded.ref, plan=excluded.plan,
        status='created', updated=excluded.updated, billing_mode=excluded.billing_mode, checkout_url=excluded.checkout_url,
        period_end=NULL, grace_end=NULL, checked=0, event_at=0, cancel_end=0, next_plan=NULL`)
        .bind(user.id, ref, plan.id, now, modeOf(env), url),
      audit(env.DB, user.id, "billing-checkout", now),
    ]);
    return json({ url: await checkoutLink(env, user, ref, url, now) });
  } finally {
    await env.DB.prepare("DELETE FROM limits WHERE k=? AND window_start=?").bind(key, now).run();
  }
}

async function subscriptionAction({ env, request, user, now }, action) {
  const provider = checkBilling(env);
  const key = "billing-action:" + user.id;
  if (!(await hit(env.DB, key, 1, 60_000, now)))
    throw new HttpError(409, "A subscription change is in progress.", "billing");
  try {
    const sub = canUseSubscription(env, await getSubscription(env.DB, user.id));
    let result;
    if (action === "cancel") {
      if (sub.cancel_end) return json(await billingInfo(env, user, now));
      const immediate = sub.status === "created";
      result = await provider.cancel(env, sub, immediate);
      await env.DB.prepare("UPDATE subscriptions SET cancel_end=? WHERE user=? AND ref=?")
        .bind(immediate ? 0 : 1, user.id, sub.ref).run();
    } else if (action === "change-plan") {
      const plan = getPlan(env, (await readJson(request)).planId);
      if (sub.status !== "active" || sub.cancel_end || sub.plan === plan.id)
        throw new HttpError(409, "This subscription cannot switch to that plan.", "plan");
      result = await provider.change(env, sub.ref, plan);
      await env.DB.prepare("UPDATE subscriptions SET next_plan=? WHERE user=? AND ref=?")
        .bind(plan.id, user.id, sub.ref).run();
    } else if (action === "resume" && sub.cancel_end) {
      result = await provider.action(env, sub.ref, "cancel_scheduled_changes", {});
      await env.DB.prepare("UPDATE subscriptions SET cancel_end=0, next_plan=NULL WHERE user=? AND ref=?")
        .bind(user.id, sub.ref).run();
    } else {
      if ((action === "pause" && sub.status !== "active") || (action === "resume" && sub.status !== "paused"))
        throw new HttpError(409, "This subscription does not support that action now.", "billing");
      result = await provider.action(env, sub.ref, action,
        action === "pause" ? { pause_at: "now" } : { resume_at: "now" });
    }
    const fresh = await getSubscription(env.DB, user.id);
    const details = subscriptionDetails(result);
    if (fresh?.ref === sub.ref && details?.ref === sub.ref)
      await subscriptionUpdate(env, fresh, details, now, Math.max(now, fresh.event_at)).run();
    await audit(env.DB, user.id, "billing-" + action, now).run();
    return json(await billingInfo(env, user, now));
  } finally {
    await env.DB.prepare("DELETE FROM limits WHERE k=? AND window_start=?").bind(key, now).run();
  }
}

export const accountRoutes = {
  "POST /api/billing/checkout": checkout,
  "POST /api/billing/create-subscription": checkout,
  "POST /api/billing/cancel": (context) => subscriptionAction(context, "cancel"),
  "POST /api/billing/subscription/cancel": (context) => subscriptionAction(context, "cancel"),
  "POST /api/billing/subscription/pause": (context) => subscriptionAction(context, "pause"),
  "POST /api/billing/subscription/resume": (context) => subscriptionAction(context, "resume"),
  "POST /api/billing/subscription/change-plan": (context) => subscriptionAction(context, "change-plan"),
  async "GET /api/billing"({ env, user, now }) {
    return json(await billingInfo(env, user, now));
  },
  async "POST /api/billing/sync"({ env, user, now }) {
    if (await hit(env.DB, "billing-sync:" + user.id, 1, 15_000, now)) {
      await syncSubscription(env, user.id, now);
      await syncInvoices(env, user.id, now).catch(() => {});
    }
    return json(await billingInfo(env, user, now));
  },
  async "GET /api/billing/invoices"({ env, user }) {
    const rows = await invoiceRows(env.DB, modeOf(env), user.id);
    return json({ invoices: rows.results.map(({ url, ...invoice }) => ({ ...invoice, url: Boolean(url) })) });
  },
  async "POST /api/billing/open-receipt"({ env, user, request }) {
    const { id } = await readJson(request);
    if (typeof id !== "string") throw new HttpError(400, "Select an invoice.", "invoice");
    const row = await env.DB.prepare("SELECT url FROM billing_invoices WHERE id=? AND user=? AND mode=?")
      .bind(id, user.id, modeOf(env)).first();
    const url = providerUrl(row?.url);
    if (!url) throw new HttpError(404, "This invoice has no receipt link.", "invoice");
    return json({ url });
  },
  async "POST /api/billing/retry"({ env, user }) {
    checkBilling(env);
    const sub = canUseSubscription(env, await getSubscription(env.DB, user.id));
    if (sub.status === "created" && providerUrl(sub.checkout_url)) return json({ url: sub.checkout_url });
    if (!["pending", "halted"].includes(sub.status))
      throw new HttpError(409, "This subscription has no payment to retry.", "billing");
    const invoice = await env.DB.prepare(`SELECT url FROM billing_invoices WHERE mode=? AND user=? AND subscription=?
      AND status IN ('issued','partially_paid') AND url IS NOT NULL ORDER BY issued DESC LIMIT 1`)
      .bind(modeOf(env), user.id, sub.ref).first();
    const url = providerUrl(invoice?.url);
    if (!url) throw new HttpError(409, "A payment link is not ready. Refresh your subscription and try again.", "billing");
    return json({ url });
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
  async "POST /api/account/delete"(context) {
    const { env, user, request, url, via } = context;
    const { email, code } = await readJson(request);
    if (normalizeEmail(email) !== user.email)
      throw new HttpError(
        400,
        "Type your account email to confirm.",
        "confirm",
      );
    await confirmAccount(context, "delete", code);
    const sub = await getSubscription(env.DB, user.id);
    if (openSubscription(sub)) {
      const provider = billing(env);
      if (!provider)
        throw new HttpError(
          502,
          "Could not cancel your plan. Try again.",
          "billing",
        );
      if (sub.billing_mode && sub.billing_mode !== modeOf(env))
        throw new HttpError(409, "Contact support to close this subscription.", "billing_mode");
      try {
        await provider.cancel(env, sub, true);
      } catch (error) {
        const latest = await provider.fetch(env, sub.ref).catch(() => null);
        if (latest?.id !== sub.ref || !["cancelled", "completed", "expired"].includes(latest.status)) throw error;
      }
    }
    if (!(await vaultRequest(env, user.id, "/destroy")).ok)
      throw new HttpError(502, "Could not delete your data.");
    const db = env.DB;
    await db.batch([
      db.prepare("DELETE FROM spent_refresh_tokens WHERE session_id IN (SELECT id FROM sessions WHERE user=?)").bind(user.id),
      db.prepare("DELETE FROM account_challenges WHERE user=?").bind(user.id),
      db.prepare("DELETE FROM google_flows WHERE link_user=?").bind(user.id),
      db.prepare("DELETE FROM account_audit WHERE user=?").bind(user.id),
      db.prepare("DELETE FROM redemptions WHERE user=?").bind(user.id),
      db.prepare("DELETE FROM sessions WHERE user=?").bind(user.id),
      db.prepare("DELETE FROM billing_checkout_links WHERE user=?").bind(user.id),
      db.prepare("DELETE FROM billing_invoices WHERE user=?").bind(user.id),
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
