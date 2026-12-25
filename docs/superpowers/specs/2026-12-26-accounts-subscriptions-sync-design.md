# Svara 0.8.0: accounts, subscriptions, sync and website — design

Status: approved approach (owner, 2026-12-26). Builder-check answers folded in.

## Intent

0.8.0 gets Svara ready to sell. A DJ creates an account with their email, gets a trial, and later pays a monthly plan. Their sets, playlists, cues and edits follow them to every computer they sign in on. Audio files never leave their machines. A website explains the product, shows the plan, signs people in and lets them manage the account. The owner connects Razorpay and a bank account later. Everything up to that point is built and tested.

Svara operates from India. Billing is Razorpay (INR), behind a provider interface.

## Goals

1. Email sign-in with a 6-digit code, in the app and on the website. No passwords, no links that have to open the app.
2. One subscription state per account that controls the app: trial, active, grace, cancelled-until-period-end, lapsed.
3. When the plan has ended (or the device is signed out, or the offline pass ran out), the app is **fully read-only**: the user can browse the library, sets and playlists, open Settings, save a library backup and export. **No audio plays** (no playback, previews or transition renders) and nothing can be edited, imported or analysed.
4. The app keeps working offline for up to 14 days on a signed pass, so a DJ can play a gig without internet.
5. Library metadata syncs through the account: tracks' user data, playlists, sets (including flow sets and canvas layouts), saved mixes, the basket and preferences. Audio, artwork files and file paths stay local.
6. On a second computer, synced tracks appear as "Not on this device" until the user adds their music; matching files then link up automatically.
7. A billing provider interface with a working Razorpay adapter (checkout, cancel, webhook verification and event mapping), switched off until the owner sets keys. A manual grant tool works today.
8. A website: product, pricing, sign-in, account (plan, devices, data export, delete account), download, and the legal pages Razorpay requires.
9. Written plans for 0.9.0 and 1.0.0.

## Non-goals (0.8.0)

- Live payments and the bank connection: the owner adds keys and plan ids.
- Syncing audio, artwork, waveforms, sound vectors or analysis internals.
- Collaboration or sharing sets between users.
- End-to-end encryption (planned as an opt-in for 0.9.0; data is encrypted at rest by Cloudflare).
- Renaming the desktop shells from "Svara Pilot", changing bundle ids or app data folders (0.9.0).
- OS keychain storage for the session token (0.9.0; 0.8.0 stores it in a 0600 file in the app data folder).
- Mobile apps.

## Anti-goals

- Holding a user's library hostage. Backup and export work in every state, including signed out and lapsed.
- Losing user data in a sync. When two devices change the same set structure, both versions survive.
- Deleting user files because of something done on another device.
- A website that looks like a generic AI SaaS template.

## Constraints

- Cloud: Cloudflare Workers + D1 (already used for the pilot). Needs the Workers Paid plan (query limits, Email Service).
- App: Node 22.13+ local server (`server/main.mjs`), React 19 UI, no new runtime dependencies in the app. The cloud worker also takes no npm runtime dependencies (Web Crypto only).
- Tests run in Node with `node --test`. The cloud worker is tested in-process against a D1 shim over `node:sqlite`.
- Builds without a configured cloud (developer runs, `npm test`, the existing pilot packaging) behave exactly as today: no account gate.
- The existing pilot (`licensing/`, `desktop/gate.mjs`) keeps working for the 0.6 line; 0.8.0 does not remove it.
- Aeonik Fono may be used on the website (owner has the licence). The font file stays out of git as today.

## Approaches considered

**Where the account and plan check lives in the app**
- A. In the local Node server, as a route policy next to the existing host/origin checks (chosen). One place sees every request; it is how the pilot gate already works, and the UI only has to render the state.
- B. In the native shells. Two codebases (Swift, C#) that can't be built or tested on the dev machine, and the dev build would have no gate at all.
- C. In the UI only. Trivial to bypass and leaves the HTTP API open.

**Sync model**
- A. Per-record three-way merge on the client with a server-ordered change log and conditional writes (chosen). Small, testable, works with D1, matches what Rekordbox/Figma-style apps do for single-user metadata.
- B. CRDT documents (Automerge/Yjs). Adds a large dependency and history growth for a single-user problem.
- C. Uploading the SQLite file or `.svara` backup. This is exactly what corrupts libraries for Rekordbox users on Dropbox, and it can't merge two devices.

**Finding the same track on two computers**
- A. A deterministic song id from the file name and size, plus fallback matching by artist/title/duration (chosen). Two computers with the same files agree without talking to each other.
- B. An audio fingerprint. Decoder output differs between ffmpeg builds, and fuzzy fingerprints can't be a key.
- C. A random id per track, adopted by matching. Races create duplicates when two devices sync for the first time.

**Billing**
- A. Razorpay adapter behind a provider interface, plus a manual provider (chosen; owner operates from India).
- B. A merchant of record (Paddle/Dodo). Handles foreign tax but the owner picked Razorpay. The interface keeps this open.

## Design

### 1. Cloud service (`cloud/`)

A new Worker `svara-cloud`. It serves the website as static assets and the JSON API under `/api/`, plus `/webhooks/razorpay`. `licensing/` stays as it is.

Accounts, sessions and plans live in one D1 database (queries by email and token need one place). Each user's synced records live in that user's own Durable Object (`SyncVault`, SQLite storage). That gives every user their own 10 GB store instead of one shared 10 GB database, a single writer per user (so sequence numbers need no cross-statement locking), and no D1 per-request query limits on large pushes. The Worker checks the session in D1, then forwards sync calls to `SyncVault` named by the user id.

**D1 tables** (`cloud/migrations/0001_accounts.sql`, applied with `wrangler d1 migrations apply`):
- `users(id, email UNIQUE, created, trial_end)` — `email` stored lower-cased and trimmed.
- `trials(email_digest PRIMARY KEY, at)` — SHA-256 of every email that has had a trial; survives account deletion so a re-created account gets no second trial.
- `codes(email PRIMARY KEY, digest, created, expires, attempts)` — one live code per email.
- `limits(k PRIMARY KEY, window_start, count)` — fixed-window counters for rate limits.
- `sessions(id PRIMARY KEY /* sha256 of token */, user, device, name, platform, kind /* app|web */, created, last_seen, revoked)`.
- `subscriptions(user PRIMARY KEY, plan, provider, ref, status, period_end, paid_until, grace_end, updated)` — `paid_until` is the latest period end the provider has confirmed paid; it never moves backwards, so a new checkout after a cancel can't erase paid days.
- `billing_events(id PRIMARY KEY, provider, type, received)` — webhook idempotency.
- `redemptions(code_digest PRIMARY KEY, user, at)` — pilot codes turned into trial time.

**SyncVault storage** (per user): `meta(k PRIMARY KEY, v)` holding `seq`, and `records(kind, id, seq, data, deleted, device, updated, PRIMARY KEY(kind, id))` with an index on `seq`.

**Sign-in**
- `POST /api/auth/start {email}`. Rate limits: per email 1 per 60 s and 5 per hour; per IP 30 per hour. The six digits come from `crypto.getRandomValues` with rejection sampling. The code is stored as HMAC-SHA256(`AUTH_SECRET`, email + code), expires after 10 minutes and allows 5 wrong tries. The reply is always `{ok:true}`, whether or not the email has an account.
- `POST /api/auth/verify {email, code, device?}`:
  - Each wrong code adds one to the per-email failure budget: 20 per 24 h. A new code does not reset it.
  - On success the code is deleted. The user is created if new, with `trial_end = now + 14 days`.
  - A session is created with a 32-byte random token. Only its SHA-256 is stored.
  - Reply: `{token, user:{id,email}, entitlement}`.
- App sessions carry a device id and name.
  - At most 3 active app sessions per account (`MAX_DEVICES`). A 4th sign-in is refused with a message pointing to the account page.
  - Web sessions are not counted.
- Website sessions use an `HttpOnly; Secure; SameSite=Lax` cookie `svara_session`. The app uses `Authorization: Bearer`.
- Requests that change state with the cookie must carry `X-Svara: 1` and a same-origin `Origin`.
- Sessions expire after 180 days without use.
- Mail goes through `cloud/mail.mjs`:
  - providers `cloudflare` (the `send_email` binding) and `resend` (HTTP API);
  - `log`, allowed only when `DEV=1`, prints the code;
  - a plain-text email with the code on the first line and its expiry.

**Plan state** (`cloud/entitlement.mjs`, pure function `entitlement(user, sub, now)`):

Checked in this order; the first match wins:

| state | when | entitled | until |
|---|---|---|---|
| `active` | `status = active` and `now < period_end + 3 days` (renewal leeway: the charge webhook can arrive late) | yes | `period_end + 7 days`; shown as "renews on <period_end>" |
| `grace` | `status = pending` (a renewal is being retried) and `now < grace_end` (`period_end + 7 days`) | yes | `grace_end` |
| `cancelled` | `now < paid_until` (cancelled, or a new subscription not charged yet) | yes | `paid_until` |
| `trial` | `now < trial_end` | yes | `trial_end` |
| `lapsed` | anything else, including halted, completed, paused, expired | no | — |

- Reply shape: `{state, entitled, until, plan, trialEnd, periodEnd, provider, renews}`.
- **When the first charge happens** (builder call, owner to check): a checkout started while time is still covered (trial days, or paid days after a cancel) starts charging when that time ends (Razorpay `start_at`). Nobody pays twice for the same days.

**Offline pass**
- `POST /api/pass {device}` (app session only) returns `{payload, sig}`.
- `payload` = JSON `{v:1, user, email, device, state, entitled, until, issued, offlineUntil}`:
  - `offlineUntil = min(until, issued + 14 days)` when entitled;
  - `offlineUntil = issued` otherwise.
- Because `until` for a renewing subscription runs to `period_end + 7 days`, a subscriber who is offline over their renewal date keeps working.
- Signed with Ed25519 (`PASS_PRIVATE_KEY` secret, PKCS#8). The app holds the public key.
- A 401 from the cloud (session revoked from the website) signs the device out locally and drops its pass.

**Sync API** (app sessions only; forwarded to the user's `SyncVault`):
- `GET /api/sync?since=<seq>&limit=<≤500>` → `{records:[{kind,id,seq,data|null,deleted,device,updated}], next, more}` in seq order.
- `POST /api/sync {records:[{kind,id,base,data|null,deleted}]}`. At most 200 records and 1 MB per request; each `data` at most 256 KB; at most 250,000 live records per user.
  - Each record is written only if its current `seq` equals `base` (`base = 0` means "must not exist", or exist as a tombstone).
  - Each written record gets the next sequence number.
  - The vault does this in one storage transaction.
  - Reply: `{applied:[{kind,id,seq}], conflicts:[current server record]}`.
- `kind` is one of `track`, `list`, `mix`, `pref`. `id` is at most 200 characters, `[A-Za-z0-9._:|-]`.
- `POST /api/sync/export` (web or app) → every live record as one JSON download.
- Sync requires an entitled account: lapsed accounts can pull but not push. This is consistent with read-only.
- **Library linked to an account:** the first successful sync writes the user id into the local library (`syncAccount` setting). Signing in to a different account on that library still gives entitlement, but sync stays paused with "This library syncs with a@b.com. Sign in with that account, or start a new library to sync with this one."

**Account API**
- `GET /api/me`.
- `GET /api/devices` and `POST /api/devices/revoke {id}`.
- `POST /api/auth/signout`.
- `POST /api/account/delete {email}` (must match) is a hard delete:
  - asks the provider to cancel any live subscription immediately (no further charges);
  - deletes the vault, sessions, codes, subscription and the user row;
  - keeps the `trials` digest so the email gets no second trial;
  - refunds are the owner's policy (`/refunds` page, owner writes it).
- `POST /api/redeem {code}`: a pilot access code that exists and isn't revoked in the pilot D1 (optional `PILOT_DB` binding) adds 30 days of trial, once per code.
- `GET /api/plans` → the public plan list from configuration.

**Billing** (`cloud/billing/`)
- Interface: `{name, checkout(env, user, plan) → {url}, cancel(env, sub), verify(env, request, raw) → boolean, events(env, raw) → [{id, type, ref, user?, status, periodEnd}], fetch(env, ref) → {status, periodEnd} | null}`.
- `manual`: no checkout. `cloud/admin.mjs` runs wrangler commands, like `licensing/invite.mjs`:
  - `grant <email> <months>`: active with `period_end = max(now, period_end) + months`;
  - `revoke <email>`;
  - `status <email>`;
  - `extend-trial <email> <days>`.
- `razorpay`:
  - **checkout:** creates a subscription (`POST /v1/subscriptions`) with `plan_id` from `RAZORPAY_PLAN_MONTHLY`, `total_count: 120`, `customer_notify: 1` and `notes.user`. It stores `ref` and `status=created` and returns the `short_url`.
  - **cancel:** `POST /v1/subscriptions/:id/cancel {cancel_at_cycle_end: 1}`.
  - **webhook verification:** `X-Razorpay-Signature` must equal hex HMAC-SHA256(`RAZORPAY_WEBHOOK_SECRET`, raw body), compared in constant time. Deduplicated on `x-razorpay-event-id`.
  - **events:** for every `subscription.*` event, the adapter re-fetches the subscription when API keys are set; otherwise it uses the payload entity.
  - **status mapping:** `active` → active; `authenticated` → no change to entitlement; `pending` → pending with grace; `halted`, `completed`, `expired` and `paused` → lapsed; `cancelled` → cancelled. `current_end` gives `period_end`.
  - **unknown users:** events for unknown users are stored and acknowledged.
  - **switched off by default:** the adapter is off until `BILLING_PROVIDER=razorpay` and its secrets are set. `POST /api/billing/checkout` and `/cancel` return 503 "Payments open soon." until then.

### 2. App: account client (`server/account.mjs`)

- Active only when the build or environment sets `SVARA_CLOUD_URL` and `SVARA_PASS_KEY` (base64 raw Ed25519 public key). Otherwise `account.enabled = false` and the app is ungated, as today.
- State file `<TAAL_HOME>/account.json`, mode 0600, written atomically like `trial.json`: `{device, token, user, pass, lastClock, cursor}`.
  - `device` is a random UUID created once.
- `lastClock` is a high-water mark of the system clock. If the clock reads more than 1 hour earlier than `lastClock`, the local pass counts as expired until the app is online again.
- Local entitlement:
  - entitled = signed in and the pass verifies and `pass.device === device` and `now < pass.offlineUntil`;
  - the state shown is `pass.state`.
- The pass is refreshed:
  - at start;
  - every 6 hours;
  - after sign-in;
  - when the user asks;
  - after a 402 from the cloud.
- A failed refresh keeps the current pass.
- Local routes, always allowed:
  - `POST /account` → `{enabled, signedIn, email, entitlement, offlineUntil, sync, site}`;
  - `/account/start` and `/account/verify` proxy to the cloud and add the device;
  - `/account/signout`;
  - `/account/refresh`;
  - `/account/sync`;
  - `/account/redeem`;
  - `/account/open {page: "account"|"pricing"|"devices"}`, which opens `SVARA_SITE_URL + path` in the system browser (`open` on macOS, `rundll32 url.dll,FileProtocolHandler` on Windows). It builds the URL only from configuration.

**Read-only policy** (in `server/main.mjs`, after the host/origin checks, only when `account.enabled`). When not entitled:
- **Blocked with `402 {error, code:"plan"}`:**
  - `/audio`, `/preview`, `/transition`;
  - `/edit`, `/save-mix`, `/import`, `/import-control`, `/upload`, `/review`, `/pick`, `/refresh-collection`;
  - `/audio-profiles`, `/sound`, `/learn`, `/library-restore`;
  - `/change` for every action except `appearance` and `layout`, which only change how the library is shown on this device.
  - `/rekordbox-update` and any other route that writes.
- **Allowed:** the UI files, `/library`, `/art`, `/wave`, `/sound-vectors`, `/status`, `/rekordbox-status`, `/rekordbox-exports`, `/export`, `/backup`, `/library-backup`, and every `/account*` route.
- The policy is an allow-list: a route that isn't listed as allowed is blocked, so routes added later are read-only-safe by default.
- Background jobs (import, collection sync, analysis, learn, sound) stop when entitlement ends, as `stopPilotWork` does for the trial.
- **Ending mid-session** (builder call): entitlement is checked per request, but open audio streams are not cut, so the track that is playing finishes. Seeks and the next track are refused. From 24 hours before the offline pass runs out without a connection, the plan bar warns: "Connect to the internet before <time> to keep playing."

### 3. App: sync engine (`server/sync.mjs`)

**Local schema:** migration 2 in `server/library.mjs` adds `sync_state(kind, id, seq, hash, base, PRIMARY KEY(kind, id))`.

**Song id.** `track.sid` is set when a track is first prepared for sync and never changes:
- `"f" + base32(sha256(nfc(lower(basename(path))) + "\0" + size))`, first 26 characters;
- `size` from `stat`. Uploaded copies use their stored `audio/<sha256>.<ext>` name, which is already a content hash;
- built-in sample tracks use `"d" + <demo id>` (the same on every install);
- two local tracks that compute the same sid (the same file in two folders) keep it for the oldest and give the others `<sid>.<n>`;
- tracks without a readable file keep no sid until they have one, except placeholders, which carry the remote sid.

**Portable records**, built by pure functions in `src/portable.mjs` so the UI and tests share them:
- `track` (id = sid):
  - `title, artist, album, genre, year, duration, bpm, bpmSource, key, keySource, energy, dance, mood, rating, fav, tags, notes, cues, chosic, edits`;
  - `hints: {name, size, song}`, where `song` is `songKey(artist, title)`;
  - no path, folder, stamp, art, wave, sound, ml, audioProfile or rekordbox data.
- `list` (id = list id), for every non-demo list except Rekordbox lists the user hasn't edited:
  - `name, kind, folders, canvas, chapters` (track ids → sids; chapter `slots` kept), `flow` (node ids → sids);
  - Rekordbox lists with `localEdits` sync as Svara lists: `origin` and `snapshot` are dropped on the receiving side.
- `mix` (id = `sidA|sidB`): the mix options object.
- `pref`:
  - `matchFork`, `basket` (sids), `learnedRules`, `learnSkip`;
  - per-device settings never sync: appearance, layout, paths, collection, rekordboxXml, recent, import queue, recovery, `syncAccount`.
- Tracks without a sid are left out, along with the lists, mixes and basket entries that point at them, until they have one.

**Cycle** (`sync.run()`):
1. **When it runs:** while signed in. Triggers:
   - 15 s after the library revision changes;
   - every 2 minutes;
   - after sign-in;
   - on request.
   One cycle at a time. A cycle stops when the app shuts down or the account signs out.
2. **Pull** `since=cursor` until `more` is false. For each record:
   - **Three-way merge** with `base` (the last synced version, from `sync_state`) and the local current record:
     - only remote changed → take remote;
     - only local changed → keep local;
     - both changed → merge field by field (local-only field changes kept, the rest from remote). If the same field changed on both sides, remote wins.
     - Exception for `list`: if both sides changed `chapters` or `flow`, the local version is saved as a new list named "<name> (this computer)". Remote takes the original id.
     - **No base yet** (the first sync of a record on this computer, for example a second computer that already had the library, or a restored backup): nothing is overwritten. For each field, a non-empty local value wins and remote fills empty ones; `tags` are the union; cues are combined: local cues kept, remote cues added when no local cue is within 50 ms and the hot-cue slot is free. The merged result is pushed, so both computers converge on the union.
     - **Delete vs edit:** a remote tombstone for a record the local side has edited since `base` loses: the local version is pushed again. A remote edit to a record deleted locally wins over the local delete.
   - **Apply** through `Library` methods:
     - tracks go to an existing local track with that sid;
     - otherwise to a local track whose computed sid matches, or a unique local track with the same `hints.song` and duration within 1.5 s (the local track adopts the sid);
     - otherwise a placeholder is created: a track row with no path, `away: true`, and a new local id.
   - **Field rules for local tracks with a file:**
     - `bpm`, `key`, `energy` and `dance` apply only when the remote source says `Manual`, so one computer's analysis never overwrites another's grid;
     - title, artist, album, genre, mood, notes, rating, fav, tags, cues, chosic and edits always apply.
   - **Tombstones:**
     - a `track` tombstone removes the track from the library exactly as a local remove does: files in the user's own folders are never touched; a copy Svara made in its own `audio/` folder goes with it, as it does today for a local remove;
     - a `list` tombstone deletes the list;
     - `mix` and `pref` tombstones clear the entry.
   - **Unknown sids:** a list naming a sid that hasn't arrived gets a minimal placeholder, filled in when the track record arrives.
   - **Record keeping:** `sync_state` is updated with `seq`, `base` = the remote data, and `hash`. `cursor` advances after each page.
3. **Push** every record whose current hash differs from `sync_state.hash`, plus tombstones for records in `sync_state` that no longer exist locally. Chunks of 100, `base` = `sync_state.seq`.
   - Applied: `sync_state` is set to the new seq and current data.
   - Conflicts are merged as in step 2 and pushed again in the next cycle.
   - A 402 stops pushing until the pass is refreshed.
4. **Status** goes to `/account`:
   - `{state: off|idle|syncing|error|paused, last, pending, error}`;
   - `paused` when lapsed;
   - plain-language errors.
- **Placeholders:**
  - shown with a "Not on this device" mark;
  - never analysed, played, exported to Rekordbox or relinked by path;
  - left out of the "missing files" count.
- **Part of the library on one computer** (a gig laptop with a subset): removing a placeholder hides it on this computer only. It goes into a local `hidden` set (sids) and sends no tombstone. A library filter "On this computer" hides all placeholders from track views; sets still show them in place. Removing a track that has a file on this computer removes it everywhere.
- **When the user imports or adds a folder:**
  - a new file whose computed sid matches a placeholder fills that placeholder (keeps its id, user data and list positions; gets the path) instead of creating a new track;
  - the fallback match (song + duration) is used only when exactly one placeholder fits.

### 4. App: interface (`src/account.jsx` + small hooks in existing views)

- **Settings → Account tab:**
  - signed out: email field → "Send code" → 6-digit code field (paste fills it, resend after 60 s);
  - signed in:
    - email and plan state in words ("Trial — 9 days left", "Active until 12 Feb", "Payment retrying — Svara keeps working until 3 Mar", "Plan ended on 2 Jan");
    - "Manage plan" opens the website, plus a pilot-code field;
    - sync status and last sync, "Sync now";
    - "Sign out of this computer".
- **Plan bar:** a thin bar above the library when the account is enabled and not active or trial:
  - grace: amber;
  - lapsed / signed out: neutral, "Svara is read-only. Sign in or renew to play and edit." with a button;
  - a trial with 3 days or fewer left gets a quiet note in the same bar.
- **Read-only in the interface:**
  - The account endpoint drives a `readOnly` flag in app context.
  - Play controls in the deck are disabled, with the reason in a tooltip.
  - Import, edit and save actions show the plan message instead of failing.
  - The `api()` helper turns a 402 with `code:"plan"` into that message and refreshes account state.
- **First run in a gated build:** the library-setup screen shows "Sign in to start your 14-day trial" above the existing choices. Setup actions need an entitled account.
- **"Not on this device" tracks:**
  - a small mark in rows and the inspector;
  - play is disabled for them;
  - Library → "Add music" fills them.

### 5. Website (`site/`)

- **Serving:** static pages built by `site/build.mjs` into `site/dist`, served by the cloud Worker through Workers static assets. No framework. Vanilla JS only on pages that need it (sign-in, account).
- **Pages:**
  - `/` product;
  - `/pricing`;
  - `/signin`;
  - `/account` (plan, renew/cancel, devices with sign-out, data export, redeem a pilot code, delete account);
  - `/download` (Mac and Windows builds from R2 `releases/<RELEASE>/`, public; the app itself enforces sign-in);
  - `/privacy`, `/terms`, `/refunds`, `/contact`. Razorpay requires these.
  - Legal pages state what the software actually does. Business identity fields (legal name, address, GST number, grievance officer under India's DPDP Act) are marked for the owner to fill in, never invented.
- **Visual identity:**
  - follows the app: dark ground, warm accent, Aeonik Fono for display and UI text (served from the site as the app does, with Outfit as fallback), Geist Mono for numbers, the "S" mark;
  - real screenshots of the app, no stock imagery;
  - design process from pbakaus/impeccable (`PRODUCT.md` + `DESIGN.md`, Persuade mode for product/pricing, Operate mode for account) and Leonxlnx/taste-skill (no eyebrows, no card trios, no glow, no invented claims; verified at phone and desktop sizes).
- **Prices** come from configuration (`/api/plans`). The owner sets them; the site never shows an invented price.
- **Quality bar:**
  - works without JS except sign-in and account;
  - keyboard and screen-reader usable;
  - respects reduced motion;
  - Lighthouse-level performance (no web fonts beyond the two families, images sized).

### 6. Packaging and configuration

- `desktop/stage.mjs`: when `SVARA_CLOUD_URL` is set, define `SVARA_CLOUD_URL`, `SVARA_SITE_URL` and `SVARA_PASS_KEY` in the server bundle, ship `dist/app.js` and do not inject the trial gate. `TRIAL_URL` and `SVARA_CLOUD_URL` together is an error.
- `package.json` version `0.8.0`.
- CI also runs on `release/*` branches.
- `cloud/README.md` covers:
  - setup: D1 create, migrations, secrets (`AUTH_SECRET`, `PASS_PRIVATE_KEY`, mail provider, Razorpay keys), keypair generation (`cloud/keys.mjs`), deploy, and connecting Razorpay later (plan id, webhook URL and events to subscribe);
  - a launch checklist.

### 7. Roadmap documents

- `docs/ROADMAP.md`: direction, 0.9.0 and 1.0.0 scopes with reasons drawn from the research, pricing guidance, risks, and launch criteria.

## Decided by the builder (marked as builder calls)

- Trial length 14 days. Grace 7 days. Renewal leeway 3 days. Offline pass 14 days. Device cap 3.
- `appearance` and `layout` stay changeable when read-only and never sync (view-only, per device).
- Pilot codes redeem for 30 days.
- Remote track removals act like local removals: user files are never touched; Svara's own copies go.
- Removing a "Not on this device" track hides it on that computer only.
- First sync of a record with no base never overwrites: non-empty local values win, remote fills gaps, tags and cues are combined.
- A library is linked to the first account it syncs with; another account on it gets entitlement but no sync.
- A checkout with covered time left starts charging when that time ends. Account deletion cancels the provider subscription immediately; refund policy is the owner's.
- Synced records live in a per-user Durable Object; accounts and plans in D1.
- Open audio streams are not cut when entitlement ends.
- The session token lives in a 0600 file in 0.8.0.
- The account page is on the website, not in the app. The app links to it.

## Research

`docs/research/2026-12-26-market.md` holds the market, payments, email and sync research this design and the roadmap draw on (web-search summaries; prices to be verified on official pages before publishing).

## Left to the builder

Exact component structure, CSS, copy wording within the voice rules (plain, imperative, calm, "Could not X. Try again."), and test organisation.

## Testing

- **Cloud:** `node --test` against the real worker module with a D1 shim over `node:sqlite`, a capturing mail provider, generated Ed25519 keys, and Razorpay signatures computed in the test.
- **App:**
  - account client and read-only policy against an in-process fake cloud, which is the real worker module with the shim, served over loopback HTTP;
  - two-library sync end to end: tracks with the same files, placeholders, conflicts, tombstones, and the merge of list conflicts.
- **Interface:** a Playwright script for sign-in, the lapsed read-only state and placeholders.
- **Website:** a Playwright script for page rendering, phone and desktop screenshots, the sign-in flow against the in-process worker, and keyboard focus.
