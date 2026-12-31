# Srāva Cloud

For the deployed test Worker, see [Srāva staging](STAGING.md).

Run these commands from the project root. Use Node.js 22.13 or later. Use a separate Cloudflare account or test resources for staging.

## Prepare the service

1. Install the dependencies with `npm ci`.
2. Sign in to Cloudflare with `npx wrangler login`. Create the D1 database with `npx wrangler d1 create svara-cloud`.
3. Copy its ID to `cloud/wrangler.toml`. Set the R2 bucket name there. Create the private bucket with `npx wrangler r2 bucket create <bucket>`. Replace placeholders before use.
4. Apply the database schema with `npx wrangler d1 migrations apply svara-cloud --remote -c cloud/wrangler.toml`. Use `--local` for a local database. Run it again after each update. Versions 0003 and 0004 add the desktop refresh credentials, account settings, webhook inbox, and invoice data. Apply both before you deploy the 1.0.0 Worker.
5. To accept pilot codes, enable the optional `PILOT_DB` binding. Use the ID of the existing pilot database. Apply the Svara migrations only to `DB`.
6. Run `node cloud/keys.mjs` once in a private terminal. Store the private key in a secret manager. Set `SVARA_PASS_KEY` to the public key in the desktop build. Set `SVARA_CLOUD_URL` to the service URL.
7. Generate a separate random secret for `AUTH_SECRET`. Enter each secret value at the prompt. Keep the keys out of version control.

```sh
npx wrangler secret put AUTH_SECRET -c cloud/wrangler.toml
npx wrangler secret put PASS_PRIVATE_KEY -c cloud/wrangler.toml
```

## Passwords

Accounts can have a password next to email codes. A code sets the password at sign-up and replaces it on reset. A reset signs out every other session of that account. Passwords are hashed with Argon2id (19 MiB, 2 passes), so use the Workers paid plan for the CPU time. Password sign-in allows 30 tries per IP address and 10 per email address each hour. Wrong passwords and wrong codes share the daily budget of 20 failures per email address.

## Connect Google sign-in

The app signs in with Google through the browser and a loopback address on `127.0.0.1`. Until both secrets are set, `GET /api/auth/config` reports `{"google": false}` and the app hides the Google button.

1. In Google Cloud, configure the OAuth consent screen with the scopes `openid`, `email` and `profile`.
2. Create an OAuth client of type Desktop app.
3. Set `SVARA_GOOGLE_CLIENT_ID` to the client ID in the desktop build.
4. Run `npx wrangler secret put GOOGLE_CLIENT_ID -c cloud/wrangler.toml` and `npx wrangler secret put GOOGLE_CLIENT_SECRET -c cloud/wrangler.toml`. Use the same client.

For an existing email account, sign in to Srāva and select Link Google in Settings. Srāva identifies a linked account by the Google subject. If Google does not manage the new user's email domain, the user first verifies the address with an email code. The Google button in older app builds requires an update after the new Worker deploys. Existing device sessions can upgrade in place.

## Configure email

Verify your sending domain in Cloudflare Email Service. Add the DNS records that the dashboard shows. Enable the `EMAIL` binding and set `MAIL_FROM` to a verified sender.

For Resend, verify your domain there. Set `MAIL_PROVIDER` to `resend` and set `MAIL_FROM`. Run `npx wrangler secret put RESEND_API_KEY -c cloud/wrangler.toml`.

## Manage access

These examples use local data. For a production change, check the account first and use `--remote`. Each grant month adds 30 days. Grant 1 to 36 months or extend a trial by 1 to 90 days. Revoke applies only to manual grants. Cancel a live Razorpay plan with the authenticated `POST /api/billing/cancel` request.

```sh
node cloud/admin.mjs --local status person@example.com
node cloud/admin.mjs --local grant person@example.com 1
node cloud/admin.mjs --local revoke person@example.com
node cloud/admin.mjs --local extend-trial person@example.com 7
```

## Connect Razorpay

1. Create a separate Worker, D1 database, and Razorpay webhook for staging. Use the Razorpay Test Mode dashboard to enable Cards and UPI AutoPay for Subscriptions. Ask Razorpay to enable pause and resume for your merchant account if necessary.
2. Create Monthly and Annual INR plans. Set `RAZORPAY_PLAN_MONTHLY` and `RAZORPAY_PLAN_ANNUAL` to their IDs. Set `PLAN_MONTHLY_PRICE_PAISE` and `PLAN_ANNUAL_PRICE_PAISE` to the same GST-inclusive totals in paise. Keep each total below 1,500,000 paise. The Worker checks the price and cadence with Razorpay before checkout.
3. Add `https://<worker-origin>/webhooks/razorpay` to the dashboard. Enable `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `subscription.paused`, `subscription.resumed`, `subscription.updated`, `subscription.expired`, `payment.failed`, `refund.processed`, and `invoice.paid`.
4. Run `npx wrangler secret put NAME -c cloud/wrangler.toml` for `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`. Use a different secret for the webhook. Set `RAZORPAY_MODE=test` and `BILLING_PROVIDER=razorpay`. Keep a separate Worker, database, webhook secret, and plan IDs when you set `RAZORPAY_MODE=live`.
5. Set `BILLING_CHECKOUT_ORIGIN` to the same HTTPS origin as `SVARA_CLOUD_URL`. Permit that domain in the Razorpay website settings. Srāva opens this checkout page in the system browser. After payment, use Open Srāva on the return page. Srāva checks the subscription with Razorpay. Without this variable the app uses the Razorpay subscription link and checks again when the app regains focus.
6. Verify the first debit and the notice before a renewal with the merchant and issuer. The RBI requires additional authentication on the first debit and issuer notice at least 24 hours before a recurring debit. The provider can restrict subscription changes by payment method and mandate. If Razorpay cannot change an existing mandate, let the customer finish the current cycle and authorize a new subscription.
7. On a test account, check authorization, activation, renewal, a failed renewal, retry, pause, resume, cancellation, and receipt access. Check that duplicate webhook deliveries leave the paid period unchanged. If Razorpay disables the webhook, restore it in the dashboard after you correct the error. The Worker checks stale subscriptions every five minutes.

For supported methods, see the [Razorpay subscription payment methods](https://razorpay.com/docs/payments/subscriptions/supported-banks-apps). For mandate requirements, see the [RBI 2026 E-mandate Framework](https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=13374).

## Build the account app

Use [the variable template](../.env.example). Set the public desktop variables in the build shell, or set them as repository variables for the tag workflow.

| Variable | Value |
| --- | --- |
| `SVARA_CLOUD_URL` | The HTTPS Worker origin |
| `SVARA_SITE_URL` | The HTTPS website origin |
| `SVARA_PASS_KEY` | The public Ed25519 key from the private key setup |
| `SVARA_GOOGLE_CLIENT_ID` | The same Desktop app client ID as the Worker |
| `SVARA_TERMS_URL`, `SVARA_PRIVACY_URL` | The HTTPS URLs for the reviewed legal pages |

At release time, run `npm run mac` on macOS and `npm run windows` on Windows. The standard packagers copy only the public variables into the app. Keep the Worker signing key, email provider credentials, Google client secret, and Razorpay secrets in Cloudflare.

## Desktop release checks

Use a temporary library and import the tracks from `~/Documents/TKZ-Main/TKZ-downloads/ALIX PEREZ - Alix Perez - Sabotage LP`. Keep that library and the audio out of Git. The account interface checks report a blocker when the album is absent from a CI runner.

1. On macOS and Windows, use Continue with Google. Check that Google opens outside the app display. Return from the browser. Test cancellation and Reopen browser.
2. Sign in with Stay signed in selected. Quit and reopen the app in offline mode. Check Welcome back, Open Library, and auto-open. Check that expiry keeps local playback and export available. Sign out and check the same library again.
3. Open a test checkout. Verify the TEST BILLING badge, complete the test transaction, and select Open Srāva in the browser. Check that the installed app opens or regains focus when you open `srava://billing/return`. Use Refresh status and compare the subscription with the dashboard.
4. On Windows, run `dotnet build desktop/windows/Svara.Windows.csproj -c Release` and `npm run windows`. Install the package and repeat the return-link check when the app is open and when it is closed. Uninstall the test build and confirm that its protocol handler is gone.

## Launch checklist

- [ ] Check all resource IDs, DNS records, secrets and the sender address. Review the legal pages and support address.
- [ ] Upload both signed packages to the private R2 bucket at `releases/<version>/Svara-Mac.dmg` and `releases/<version>/Svara-Windows-Setup.exe`. Set `RELEASE` to the same version string. Leave it empty to disable downloads.
- [ ] Run `node --test test/cloud-*.test.mjs`.
- [ ] Deploy with `npx wrangler deploy -c cloud/wrangler.toml`.
- [ ] Test sign-up, password sign-in, password reset, email-code sign-in, Google sign-in, the offline pass, sync on two computers, export, device revocation and both downloads. Delete a test account and confirm that its data is gone.
- [ ] Check the daily cleanup job and webhook delivery in the dashboard.
