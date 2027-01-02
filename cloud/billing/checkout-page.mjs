import { randomToken, sha256Hex } from "../crypto.mjs";
import { HttpError } from "../http.mjs";
import { billing } from "./index.mjs";
import { modeOf } from "./razorpay.mjs";

export async function checkoutLink(env, user, ref, fallback, now) {
  if (!env.BILLING_CHECKOUT_ORIGIN) return fallback;
  const origin = new URL(env.BILLING_CHECKOUT_ORIGIN);
  if (origin.protocol !== "https:" || origin.origin !== env.BILLING_CHECKOUT_ORIGIN)
    throw new HttpError(503, "Billing checkout is unavailable.", "billing");
  const ticket = randomToken();
  await env.DB.prepare("INSERT INTO billing_checkout_links VALUES (?,?,?,?,?)")
    .bind(await sha256Hex(ticket), user.id, ref, modeOf(env), now + 30 * 60_000).run();
  return origin.origin + "/billing/checkout/" + ticket;
}

function page(title, body, nonce = "") {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title}</title><main><h1>${title}</h1>${body}</main></html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": nonce ? `default-src 'none'; script-src 'nonce-${nonce}' https://checkout.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; connect-src https://api.razorpay.com https://checkout.razorpay.com; style-src 'unsafe-inline'; img-src https: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
        : "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}

export async function browserBilling(request, env, url, now) {
  if (request.method !== "GET") throw new HttpError(404, "Not found.", "not_found");
  if (url.pathname === "/billing/return")
    return page("Return to Srāva", `<p>Srāva checks your subscription when you return.</p>
      <p><a href="srava://billing/return">Open Srāva</a></p>`);
  const match = /^\/billing\/checkout\/([\w-]{43})$/.exec(url.pathname);
  if (!match || !billing(env) || url.origin !== env.BILLING_CHECKOUT_ORIGIN)
    throw new HttpError(404, "Not found.", "not_found");
  const record = await env.DB.prepare(`SELECT subscriptions.ref FROM billing_checkout_links AS link
    JOIN subscriptions ON subscriptions.user=link.user AND subscriptions.ref=link.subscription
    WHERE link.digest=? AND link.mode=? AND link.expires>? AND subscriptions.status='created'`)
    .bind(await sha256Hex(match[1]), modeOf(env), now).first();
  if (!record) return page("Checkout link expired", "<p>Return to Srāva and open checkout again.</p>");
  if (!/^sub_\w+$/.test(record.ref)) throw new HttpError(404, "Not found.", "not_found");
  const nonce = randomToken();
  const data = JSON.stringify({ key: env.RAZORPAY_KEY_ID, subscription_id: record.ref, name: "Srāva" });
  return page("Srāva subscription", `<p>Pay with Razorpay to activate your subscription.</p>
    <button id="open" type="button">Open secure checkout</button>
    <p id="status" role="status"></p>
    <p><a href="/billing/return">Return to Srāva</a></p>
    <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
    <script nonce="${nonce}">
      document.getElementById("open").addEventListener("click", () => {
        const status = document.getElementById("status");
        if (typeof Razorpay !== "function") {
          status.textContent = "Razorpay could not load. Reload this page and try again.";
          return;
        }
        new Razorpay({ ...${data}, handler: () => location.replace("/billing/return") }).open();
      });
    </script>`, nonce);
}
