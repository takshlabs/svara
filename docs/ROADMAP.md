# Svara roadmap: 0.8.0 → 0.9.0 → 1.0.0

The website is a separate project. The original plans below describe the scope on 2026-12-26. It draws on `docs/research/2026-12-26-market.md`. Those figures come from web-search summaries; check competitor prices on their own pages before quoting them anywhere public.

## Where Svara is going

Svara is where a DJ prepares a set before playing it. It works from the music they already own, on their own computer, and hands the result back to the software they play from (today, Rekordbox).

It is not a DJ performance app, a streaming service or a collaboration tool. It wins on four things the large apps don't do well:

1. **Set preparation as the main job.**
   - Sets with chapters, flow sets that branch, and the energy shape of a night.
   - Next-track suggestions from rules the DJ can read (Classic) and rules learned from their own sets (Learned).
   - Rekordbox, Serato and Traktor are built around playing. Library managers (Lexicon, Mixo) are built around cleaning. DJ.Studio is built around rendering mixes. No one owns preparation.
2. **The library stays the DJ's.**
   - Music never leaves the computer.
   - Metadata syncs per record, with a song identity that makes the same file on two computers one track. Rekordbox Cloud Library Sync users report duplicates for exactly this reason.
   - Backup and export work in every state, including after a plan ends. Subscription fatigue and the fear of a library being held hostage come up again and again in DJ forums. Svara makes the opposite promise and keeps it in code.
3. **Interoperability.** Rekordbox in and out today. OneLibrary (AlphaTheta, Native Instruments and Algoriddim, 2025) is the format to meet next, because it reaches CDJs and other apps without going through Rekordbox.
4. **Priced for where it's made.** No competitor publishes INR prices. Svara is billed in INR from India, at a price set for Indian DJs first, with a route to other markets later.

**Who it's for first:**
- Working and aspiring DJs in India who prepare sets at home from a local collection, many with Rekordbox and a controller or CDJs.
- Then the same people anywhere.

**What success looks like at 1.0.0:** a DJ moves their whole preparation into Svara, trusts it with years of cues and notes, and renews without being chased.

## 0.8.0 desktop preview

Scope (design: `docs/superpowers/specs/2026-12-26-accounts-subscriptions-sync-design.md`):
- email sign-in with a 6-digit code, and a 14-day trial
- one subscription state per account; fully read-only when the plan ends, with no playback
- a 14-day offline pass
- metadata sync with "Not on this device" placeholders
- a Razorpay adapter, switched off until keys are set
- account APIs for a separate website

**Owner actions before 0.8.0 can take money:**
- Cloudflare: D1, R2, Workers Paid and the Email Service sending domain (or Resend).
- Razorpay: KYC, the website review (it checks the legal pages), the Subscriptions plan, and the webhook.
- Fill the legal identity fields on the site (`site/config.mjs`) and set `PLAN_MONTHLY_PRICE`.
- GST: register if required, and file a LUT before taking export payments. Confirm FIRC handling with a CA.

## 0.9.0: public beta, paid

**Theme:** make it safe to charge strangers. Everything here removes a reason a careful DJ would hesitate.

### Must have

1. **Signed, trusted installs and updates.**
   - Mac: Developer ID signing and notarisation.
   - Windows: Authenticode signing (Azure Trusted Signing or an OV certificate).
   - An auto-updater that checks a signed manifest in R2 and installs on quit. An unsigned app is a support burden and a trust problem.
2. **Leave the "Pilot" name behind.**
   - Rename the shells, bundle ids and app-data folders.
   - Migrate pilot libraries in place, with a backup taken first.
3. **The session token in the OS keychain:** Keychain on Mac, Credential Manager with DPAPI on Windows. This replaces the 0600 file.
4. **Payments live.**
   - Razorpay monthly in INR, and a yearly plan (the provider interface takes a second plan id).
   - Receipts, and GST invoices if registered.
   - Dunning email on `pending`.
   - A visible "your plan renews on" reminder, on top of RBI's pre-debit notice (Razorpay sends that one).
5. **Sync you can see and undo.**
   - A sync history per set.
   - Deleted sets and playlists recoverable for 30 days.
   - A compare view for conflicted copies ("Warmup (this computer)"), with "keep this", "keep that" and "keep both".
6. **Relink assistant.** Find moved or renamed files by song id, then by name and size, then by artist, title and duration. Show what will link before linking. This is the next most common DJ library pain after duplicates.
7. **Operations.**
   - Alerts on Worker error rate.
   - D1 Time Travel restores rehearsed once.
   - Durable Object export tested at scale (250k records).
   - Email deliverability: SPF, DKIM and DMARC.
   - A support inbox, and an admin view of account state built on `cloud/admin.mjs`.
8. **Quality gates.**
   - Windows and Mac CI with ffmpeg, so all tests run. The 11 ffmpeg tests are blind today.
   - Playwright UI runs in CI.
   - A sync fuzz test: two or three libraries with random edits, offline periods and conflicts, where nothing is ever lost.

### Should have

- **Opt-in end-to-end encryption for synced data:**
  - a per-account data key wrapped by a passphrase key (Argon2id, or PBKDF2 in Web Crypto) and a printed recovery key
  - XChaCha20-Poly1305 or AES-GCM
  - The research references secsync and Evolu.
  - Without it the trust story has one gap: Svara can read your set names.
- **Traktor NML export**, to sit next to Rekordbox XML and the existing formats.
- **OneLibrary import**, if the specification is available to third parties. Investigate access first.
- **A read-only web view of sets on the account page.** Sync already holds the data. A DJ at a gig can open their set and notes on a phone.

### Won't do in 0.9.0

Mobile apps, streaming services, sharing sets with other users, AI-generated sets.

### Exit criteria

- 50 or more paying beta users.
- No data-loss reports, and the sync fuzz test green for a week of nightly runs.
- Crash-free sessions ≥ 99.5%, counted from opt-in crash reports.
- Trial to paid conversion measured. The aim is to learn, not to hit a number.

## 1.0.0: launch

**Theme:** the version that can be recommended without caveats.

### Product

1. **OneLibrary write**, if 0.9.0's investigation allows. A set prepared in Svara reaches CDJs and Engine or Traktor hardware without a detour.
2. **Rehearsal.** Play through a set's transitions with the transition renders Svara already makes, mark the ones to practise, and keep notes per transition.
3. **Set notes at the gig.** The web view from 0.9.0, made comfortable on a phone in a dark booth: large type, the energy line, the next track and its cues.
4. **Onboarding that finishes the job:**
   - From install to a first prepared set in one sitting.
   - Rekordbox import with a clear report of what came across (cues, grids, playlists) and what didn't.
5. **Accessibility pass on the app:** keyboard-only set building, screen-reader labels on the track table, and contrast in every appearance style.

### Business

**Pricing.** The owner decides; this is guidance.
- The sync tools in the research cost about $10–15 a month (Mixo Gold $15, Lexicon about $10.49, Rekordbox Core $12). DJ.Studio is $29 a month or perpetual.
- For India, price for purchasing power: somewhere around ₹299–₹499 a month, with a yearly plan at about ten months' price.
- For other countries, a merchant of record (Dodo or Paddle) in USD at roughly $7–9 a month, added through the billing provider interface. Razorpay international recurring payments need a registered business.
- DJs who dislike subscriptions value lifetime licences. A yearly "founding" price for pilot and beta users, locked for as long as they stay, rewards the early people without selling a lifetime promise a solo product can't safely make.

**Launch material** (all of it true):
- real testimonials from beta users who agree to be quoted
- a short demo video recorded from the app
- a help centre covering import, sets, sync, offline use and billing
- a press kit

**Support:** a stated reply time, the refund policy in practice, and a status page.

### Launch criteria

- Signed and notarised builds with working auto-update on both platforms, tested from the previous version.
- Sync: no open data-loss issues, conflict copies reviewed with real users, and E2EE available.
- Billing: renewals, failed payments, cancellation and account deletion each tested with real money in Razorpay's live mode.
- Legal: privacy, terms and refunds reviewed against what the software does. Grievance officer named under the DPDP Act, and GST settled.
- Website: every claim checked against the release, and pages checked on phones and desktops.

## Risks and how the plan answers them

| Risk | Answer |
|---|---|
| Rekordbox includes Cloud Library Sync in its plans | Svara doesn't compete on sync; it competes on preparation. Sync is table stakes, done without duplicates. |
| OneLibrary stays closed to third parties | Rekordbox XML stays the path. Traktor NML and the existing export formats cover other apps. |
| Razorpay limits international recurring payments | The billing provider interface; add a merchant of record for non-INR markets. |
| Cloudflare Email Service is in beta | The mail provider switch already supports Resend. |
| A solo developer's support load | Self-serve account page, clear read-only states, a help centre, and admin tools before 1.0.0. |
| Fear of data loss | Backup and export in every state, conflict copies, 30-day recovery, and a sync fuzz test as a release gate. |
| Unsigned builds scare users | Signing and auto-update are the first item in 0.9.0. |

## Measures to watch

- **Activation:** import and first set saved in the first session.
- **Trial to paid**, and **renewal at month 2 and month 6**.
- **Sync health:** failed pushes, conflict copies created per 100 users, placeholder claim rate.
- **Support:** tickets per 100 users, by topic.

Every measure must come from the cloud's own records or opt-in reports. Svara adds no third-party analytics.
