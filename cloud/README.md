# Svara Cloud

Run these commands from the project root. Use Node.js 22.13 or later. Use a separate Cloudflare account or test resources for staging.

## Prepare the service

1. Install the dependencies with `npm ci`.
2. Sign in to Cloudflare with `npx wrangler login`. Create the D1 database with `npx wrangler d1 create svara-cloud`.
3. Copy its ID to `cloud/wrangler.toml`. Set the R2 bucket name there. Create the private bucket with `npx wrangler r2 bucket create <bucket>`. Replace placeholders before use.
4. Apply the database schema with `npx wrangler d1 migrations apply svara-cloud --remote -c cloud/wrangler.toml`. Use `--local` for a local database. Run it again after an update: `0002_passwords_google.sql` adds passwords, Google identities and the "Stay signed in" flag on sessions.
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

A Google account is linked to the Svara account with the same email address. Google has verified that address.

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

Leave `BILLING_PROVIDER` empty until you have tested the integration. Set `PLAN_MONTHLY_PRICE` to the monthly price in whole rupees. An empty value hides the price.

1. Create a monthly INR plan in the Razorpay dashboard. Check that the amount agrees with the website price.
2. Add the webhook URL `https://<domain>/webhooks/razorpay`. Set a separate webhook secret.
3. Enable `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `subscription.paused`, `subscription.resumed` and `subscription.updated`.
4. Run `npx wrangler secret put NAME -c cloud/wrangler.toml` for each of `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` and `RAZORPAY_PLAN_MONTHLY`. Use the plan ID for the last value.
5. Set `BILLING_PROVIDER` to `razorpay`. Test checkout, renewal, cancellation and delivery of duplicate events in test mode before you use live keys.

## Launch checklist

- [ ] Check all resource IDs, DNS records, secrets and the sender address. Review the legal pages and support address.
- [ ] Upload both signed packages to the private R2 bucket at `releases/<version>/Svara-Mac.dmg` and `releases/<version>/Svara-Windows-Setup.exe`. Set `RELEASE` to the same version string. Leave it empty to disable downloads.
- [ ] Run `node --test test/cloud-*.test.mjs`.
- [ ] Deploy with `npx wrangler deploy -c cloud/wrangler.toml`.
- [ ] Test sign-up, password sign-in, password reset, email-code sign-in, Google sign-in, the offline pass, sync on two computers, export, device revocation and both downloads. Delete a test account and confirm that its data is gone.
- [ ] Check the daily cleanup job and webhook delivery in the dashboard.
