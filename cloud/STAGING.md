# Srāva staging

The staging Worker is `svara-cloud-staging`. It uses its own D1 database and Durable Object for library sync.

| Item | Value |
| --- | --- |
| Worker origin | https://svara-cloud-staging.lowkal-audio-737a.workers.dev |
| Razorpay webhook URL | https://svara-cloud-staging.lowkal-audio-737a.workers.dev/webhooks/razorpay |
| Browser checkout and return | https://svara-cloud-staging.lowkal-audio-737a.workers.dev/billing/return |
| Configuration file | `cloud/wrangler.staging.toml` |

The Worker configuration sets `RAZORPAY_MODE=test`, `BILLING_PROVIDER=razorpay`, and `BILLING_CHECKOUT_ORIGIN`. Keep the provider keys and the signing key in **Workers & Pages → svara-cloud-staging → Settings → Variables and Secrets**.

## Google Cloud

Use a separate Google Cloud project for staging. Google OAuth audience and publishing settings apply to the project.

1. In **Google Auth Platform → Branding**, set the app name to **Srāva Staging**. Add the support email and developer contact.
2. In **Audience**, select **External** and **Testing** for this staging client. Add the Google account that will sign in under **Test users**. A new Gmail address can sign in with Google before email delivery is configured.
3. In **Data Access**, use `openid`, `https://www.googleapis.com/auth/userinfo.email`, and `https://www.googleapis.com/auth/userinfo.profile`.
4. In **Clients**, create a **Desktop app** OAuth client. Srāva uses a loopback redirect to `127.0.0.1` with a port assigned at launch. A **Web application** OAuth client has a different redirect configuration. [Google desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)
5. Add the Client ID as `GOOGLE_CLIENT_ID` and the Client Secret as `GOOGLE_CLIENT_SECRET` on the staging Worker. Set the same public ID as `SVARA_GOOGLE_CLIENT_ID` in the local desktop build.

## Razorpay Test Mode

Use your existing test keys and plans. In the staging Worker settings, add these values.

| Type | Name | Value |
| --- | --- | --- |
| Secret | `RAZORPAY_KEY_ID` | Your existing `rzp_test_…` key ID |
| Secret | `RAZORPAY_KEY_SECRET` | The secret for that test key |
| Secret | `RAZORPAY_WEBHOOK_SECRET` | The separate signing secret you enter when you add the test webhook |
| Text | `RAZORPAY_PLAN_MONTHLY` | Your monthly INR subscription plan ID |
| Text | `RAZORPAY_PLAN_ANNUAL` | Your annual INR subscription plan ID |
| Text | `PLAN_MONTHLY_PRICE_PAISE` | The monthly plan's GST-inclusive charge in paise |
| Text | `PLAN_ANNUAL_PRICE_PAISE` | The annual plan's GST-inclusive charge in paise |

Razorpay must report the same amounts, currency, and cadence as these settings. The cadence is every one month and every one year. Srāva accepts a charge below 1,500,000 paise for each plan. [Razorpay Subscriptions API](https://razorpay.com/docs/api/payments/subscriptions)

In **Test Mode → Account & Settings → Webhooks**, add the staging webhook URL with the same signing secret. Select:

- `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`
- `subscription.paused`, `subscription.resumed`, `subscription.cancelled`, `subscription.completed`, `subscription.updated`, `subscription.expired` if offered
- `payment.failed`, `refund.processed`, `invoice.paid`

In the Razorpay website settings, allow the staging hostname for Checkout. In **Subscriptions**, check that the intended test payment methods are available. [Razorpay Test Mode](https://razorpay.com/docs/api/sandbox-setup) · [Razorpay webhook setup](https://razorpay.com/docs/webhooks/setup-edit-payments/)

Razorpay's hosted OAuth MCP serves Live Mode. Its local MCP accepts Test Mode keys. [Razorpay MCP modes](https://razorpay.com/docs/mcp-server/faqs)

## Optional email testing

For password reset and sign-in by email, set `MAIL_PROVIDER=resend`, `MAIL_FROM` to an address on a verified domain, and the Worker secret `RESEND_API_KEY`.

## Verify the integration

Use the ignored `.env.staging-desktop` file for the public build settings. Set `SVARA_GOOGLE_CLIENT_ID` to the Google Desktop app client ID before building. Keep the public key paired with the private key installed on staging.

After configuration, check that `/api/auth/config` returns `google: true` and that `/api/plans` returns `billing: true`, mode `test`, and both paid plans as available. Then run the account app with a temporary library imported from the required test album.

1. Select Continue with Google. Complete consent in the system browser and verify that Srāva opens the library. Quit and reopen to check that the saved session returns to the welcome screen.
2. For an immediate first charge, end the free trial on a dedicated staging account before opening checkout. An active trial otherwise delays the first debit.
3. Open **Subscription & Billing**. Look for **TEST BILLING** before checkout. Make a simulated payment, return to Srāva, and check that the signed Razorpay webhook reaches staging and updates the subscription.
