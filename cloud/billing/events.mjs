import { billing } from "./index.mjs";
import { modeOf, providerUrl, subscriptionStates, verifyWebhook } from "./razorpay.mjs";
import { getSubscription } from "../subscriptions.mjs";
import { planCatalog } from "../plans.mjs";
import { DAY, GRACE_DAYS } from "../entitlement.mjs";
import { HttpError, json, readBytes } from "../http.mjs";

const id = (value, prefix) => typeof value === "string" && value.startsWith(prefix) &&
  /^[\w]{4,80}$/.test(value) ? value : null;
const millis = (value) => Number.isSafeInteger(value) && value > 0 ? value * 1000 : null;

export function subscriptionDetails(entity) {
  if (!entity || !id(entity.id, "sub_") || !subscriptionStates.has(entity.status)) return null;
  return {
    ref: entity.id, status: entity.status, plan: id(entity.plan_id, "plan_"),
    user: typeof entity.notes?.user === "string" ? entity.notes.user.slice(0, 80) : null,
    periodEnd: millis(entity.current_end),
    url: providerUrl(entity.short_url),
    paidCount: Number.isSafeInteger(entity.paid_count) ? entity.paid_count : 0,
    customer: id(entity.customer_id, "cust_"),
  };
}

function invoiceDetails(entity, ref) {
  if (!entity || !id(entity.id, "inv_") || !Number.isSafeInteger(entity.amount) || entity.amount < 0 ||
      entity.currency !== "INR") return null;
  return {
    id: entity.id, ref: id(entity.subscription_id, "sub_") || ref,
    payment: id(entity.payment_id, "pay_"),
    number: typeof entity.invoice_number === "string" ? entity.invoice_number.slice(0, 80) : null,
    amount: entity.amount, status: String(entity.status ?? "").slice(0, 24),
    url: providerUrl(entity.short_url), issued: millis(entity.issued_at ?? entity.created_at) ?? 0,
  };
}

export function subscriptionUpdate(env, row, details, now, eventAt) {
  const plan = planCatalog(env).find(plan => plan.ref && plan.ref === details.plan)?.id ?? row.plan;
  const end = details.periodEnd ?? row.period_end;
  const paid = details.status === "active" ||
    (details.paidCount > 0 && ["cancelled", "completed", "paused"].includes(details.status)) ? (end ?? 0) : 0;
  const grace = ["pending", "halted"].includes(details.status) && (row.paid_until || 0) > 0
    ? (row.paid_until + GRACE_DAYS * DAY) : null;
  const cancelEnd = ["cancelled", "completed", "expired"].includes(details.status) ? 0 : row.cancel_end;
  return env.DB.prepare(`UPDATE subscriptions SET status=?, period_end=?, paid_until=max(paid_until,?),
    grace_end=?, plan=?, updated=?, event_at=max(event_at,?), checkout_url=coalesce(?,checkout_url),
    cancel_end=?, checked=?, billing_mode=coalesce(billing_mode,?), customer_ref=coalesce(?,customer_ref),
    next_plan=CASE WHEN next_plan=? THEN NULL ELSE next_plan END
    WHERE user=? AND ref=? AND (billing_mode IS NULL OR billing_mode=?)
      AND updated=? AND event_at<=?`)
    .bind(details.status, end, paid, grace, plan, now, eventAt, details.url, cancelEnd, now, modeOf(env), details.customer,
      plan, row.user, row.ref, modeOf(env), row.updated, eventAt);
}

function saveInvoice(DB, mode, user, invoice, now) {
  return DB.prepare(`INSERT INTO billing_invoices
    (mode,id,user,subscription,payment,number,amount,status,url,issued,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(mode,id) DO UPDATE SET payment=coalesce(excluded.payment,billing_invoices.payment),
      number=coalesce(excluded.number,billing_invoices.number), amount=excluded.amount,
      status=CASE WHEN billing_invoices.status='refund processed' THEN billing_invoices.status ELSE excluded.status END,
      url=coalesce(excluded.url,billing_invoices.url), updated=excluded.updated
    WHERE billing_invoices.user=excluded.user AND billing_invoices.updated<=excluded.updated`)
    .bind(mode, invoice.id, user, invoice.ref, invoice.payment, invoice.number,
      invoice.amount, invoice.status, invoice.url, invoice.issued, now);
}

const accepted = new Set([
  "subscription.authenticated", "subscription.activated", "subscription.charged", "subscription.pending",
  "subscription.halted", "subscription.paused", "subscription.resumed", "subscription.cancelled",
  "subscription.completed", "subscription.updated", "subscription.expired", "payment.failed",
  "refund.processed", "invoice.paid",
]);

export async function receiveRazorpay({ env, request, ctx, now }) {
  const provider = billing(env);
  if (!provider) throw new HttpError(404, "Not found.", "not_found");
  const bytes = await readBytes(request, 262144);
  if (!(await verifyWebhook(env, request.headers.get("x-razorpay-signature"), bytes)))
    throw new HttpError(400, "Invalid signature.", "signature");
  const eventId = request.headers.get("x-razorpay-event-id");
  if (!eventId || eventId.length > 128) throw new HttpError(400, "Invalid event ID.", "event");
  let event;
  try { event = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new HttpError(400, "Invalid event.", "body"); }
  if (!accepted.has(event?.event)) return json({ ok: true });

  const sub = subscriptionDetails(event.payload?.subscription?.entity);
  const invoice = invoiceDetails(event.payload?.invoice?.entity, sub?.ref);
  const payment = id(event.payload?.refund?.entity?.payment_id ?? event.payload?.payment?.entity?.id, "pay_");
  const invoiceId = id(event.payload?.payment?.entity?.invoice_id, "inv_");
  const mode = modeOf(env);
  const written = await env.DB.prepare(`INSERT OR IGNORE INTO razorpay_inbox
    (mode,id,type,received,event_at,details) VALUES (?,?,?,?,?,?)`)
    .bind(mode, eventId, event.event, now, millis(event.created_at) ?? now,
      JSON.stringify({ sub, invoice, payment, invoiceId })).run();
  if (!written.meta.changes) return json({ ok: true, duplicate: true });
  ctx.waitUntil(processRazorpay(env, now, eventId).catch(() => {}));
  return json({ ok: true });
}

export async function processRazorpay(env, now, onlyId = null) {
  if (!billing(env)) return;
  const mode = modeOf(env);
  const { DB } = env;
  const { results } = await DB.prepare(`SELECT * FROM razorpay_inbox
    WHERE mode=? AND processed IS NULL AND (? IS NULL OR id=?) ORDER BY event_at, received, id LIMIT 30`)
    .bind(mode, onlyId, onlyId).all();
  for (const event of results) {
    const { sub, invoice, payment, invoiceId } = JSON.parse(event.details);
    const existingInvoice = payment || invoiceId ? await DB.prepare(`SELECT * FROM billing_invoices
      WHERE mode=? AND ((? IS NOT NULL AND payment=?) OR id=?) LIMIT 1`)
      .bind(mode, payment, payment, invoiceId).first() : null;
    const ref = sub?.ref ?? invoice?.ref ?? existingInvoice?.subscription ?? null;
    const row = ref ? await DB.prepare("SELECT * FROM subscriptions WHERE ref=? AND (billing_mode IS NULL OR billing_mode=?)")
      .bind(ref, mode).first() : null;
    const writes = [];
    if (row && sub && event.event_at >= row.event_at) {
      writes.push(subscriptionUpdate(env, row, sub, now, event.event_at));
    }
    const buyer = row?.user ?? existingInvoice?.user;
    if (buyer && invoice?.ref) writes.push(saveInvoice(DB, mode, buyer, invoice, event.event_at));
    if (row && ["payment.failed", "refund.processed", "invoice.paid"].includes(event.type)) {
      writes.push(DB.prepare("UPDATE subscriptions SET checked=0 WHERE ref=?").bind(row.ref));
    }
    if (existingInvoice && event.type === "refund.processed") {
      writes.push(DB.prepare("UPDATE billing_invoices SET status='refund processed', updated=? WHERE mode=? AND id=? AND updated<=?")
        .bind(event.event_at, mode, existingInvoice.id, event.event_at));
    }
    // A webhook can arrive while checkout is saving the new provider reference.
    if (!buyer && ref && event.received + 600_000 > now) continue;
    writes.push(DB.prepare("UPDATE razorpay_inbox SET processed=?, details=NULL WHERE mode=? AND id=? AND processed IS NULL")
      .bind(now, mode, event.id));
    await DB.batch(writes);
  }
}

export async function syncSubscription(env, userId, now) {
  const provider = billing(env);
  const row = await getSubscription(env.DB, userId);
  const mode = modeOf(env);
  if (!provider || row?.provider !== "razorpay" || !row.ref || (row.billing_mode && row.billing_mode !== mode))
    return;
  const details = subscriptionDetails(await provider.fetch(env, row.ref));
  if (!details || details.ref !== row.ref) throw new HttpError(502, "Razorpay sent an invalid subscription.", "billing");
  await subscriptionUpdate(env, row, details, now, Math.max(row.event_at, now)).run();
}

export async function syncInvoices(env, userId, now) {
  const provider = billing(env);
  const row = await getSubscription(env.DB, userId);
  const mode = modeOf(env);
  if (!provider || row?.provider !== "razorpay" || !row.ref || (row.billing_mode && row.billing_mode !== mode)) return;
  const result = await provider.invoices(env, row.ref);
  const entries = Array.isArray(result.items) ? result.items : [];
  const writes = entries.map(item => invoiceDetails(item, row.ref))
    .filter(invoice => invoice?.ref === row.ref)
    .map(invoice => saveInvoice(env.DB, mode, userId, invoice, now));
  if (writes.length) await env.DB.batch(writes);
}

export async function reconcileRazorpay(env, now) {
  if (!billing(env)) return;
  await processRazorpay(env, now);
  const { results } = await env.DB.prepare(`SELECT user FROM subscriptions WHERE provider='razorpay'
    AND (billing_mode IS NULL OR billing_mode=?) AND status NOT IN ('cancelled','completed','expired')
    AND checked<=? ORDER BY checked LIMIT 20`).bind(modeOf(env), now - 15 * 60_000).all();
  await Promise.allSettled(results.map(async ({ user }) => {
    try {
      await syncSubscription(env, user, now);
      await syncInvoices(env, user, now);
    } catch {
      await env.DB.prepare("UPDATE subscriptions SET checked=? WHERE user=? AND checked<=?")
        .bind(now, user, now).run();
      console.warn("Razorpay reconciliation needs another attempt.");
    }
  }));
}
