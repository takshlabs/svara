# Plan A: Svara cloud service (accounts, plans, pass, sync vault, billing)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `cloud/`, a Cloudflare Worker, with email-code sign-in, sessions and devices, plan state, signed offline passes, a per-user sync vault, a Razorpay-ready billing layer, account deletion and download routes. All of it is tested in Node.

**Architecture:**
- A single Worker module (`cloud/worker.mjs`) routes `/api/*`, `/webhooks/razorpay` and `/download/*`. Everything else goes to static assets.
- D1 holds users, codes, limits, sessions, subscriptions, billing events and redemptions.
- Each user's sync records live in a Durable Object, `SyncVault`, which uses SQLite storage through the classic `fetch` interface, so no `cloudflare:` imports are needed.
- Tests drive `worker.fetch(Request, env)` directly with a D1 shim and a Durable Object storage shim, both over `node:sqlite`.

**Tech Stack:** Cloudflare Workers (ES modules), D1, Durable Objects (SQLite storage), Web Crypto (HMAC-SHA256, SHA-256, Ed25519), `node:test`, `node:sqlite`.

**Spec:** `docs/superpowers/specs/2026-12-26-accounts-subscriptions-sync-design.md` (section 1).

## Global Constraints

- No npm runtime dependencies in `cloud/`. Use only Web Platform APIs available in both Workers and Node 22.13+: `fetch`, `Request`, `Response`, `crypto.subtle`, `crypto.getRandomValues`, `crypto.randomUUID`, `TextEncoder`, `btoa`/`atob`.
- SQL uses only anonymous `?` parameters, never `?1` or `:name`. Node 22's `node:sqlite` and D1 differ on numbered parameters.
- Every function that depends on time takes `now` (ms since epoch) as a parameter. The router reads `const now = env.CLOCK ? env.CLOCK() : Date.now()`.
- Times in D1 and in API JSON are integer milliseconds since epoch, except Razorpay fields (seconds), which are converted at the adapter boundary.
- Constants (exact values):
  - `TRIAL_DAYS = 14`, `GRACE_DAYS = 7`, `LEEWAY_DAYS = 3`, `OFFLINE_DAYS = 14`, `PILOT_DAYS = 30`
  - `CODE_TTL = 10 * 60_000`, `CODE_ATTEMPTS = 5`, `FAIL_BUDGET = 20` per 24 h
  - send limits: per email 1 per 60 s and 5 per hour; per IP 30 per hour
  - `MAX_DEVICES = 3` (overridable by `env.MAX_DEVICES`), `SESSION_IDLE = 180` days
  - sync: push ≤ 200 records and ≤ 1 MB body; record `data` ≤ 256 KB (JSON length); ≤ 250,000 live records per user; pull `limit` ≤ 500 (default 500)
  - record `kind` ∈ `track | list | mix | pref`; record `id` matches `/^[A-Za-z0-9._:|-]{1,200}$/`
- Every POST to `/api/*` must carry the header `X-Svara: 1`, otherwise 403. Requests authenticated by cookie must also pass `sameOrigin(request)`, otherwise 403.
- Error JSON is always `{error: "<plain sentence>", code: "<machine code>"}`. Copy voice: plain, calm, imperative, no exclamation marks.
- JSON responses carry `Cache-Control: no-store`.
- Commits: on branch `release/0.8.0`. Every commit message ends with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Use the repo's configured identity (`takshlabs`).
- Node on this machine is `$HOME/.local/bin/node` (v22.16). Run tests as `$HOME/.local/bin/node --test <files>`. There is no npm.
- Format every new or changed `.mjs` file with `$HOME/.local/bin/node node_modules/prettier/bin/prettier.cjs --write <files>` before committing (Prettier defaults: 2 spaces, double quotes).
- A test file is named `test/cloud-*.test.mjs`. Shared helpers live in `test/helpers/`. `npm test` runs `node --test test/*.test.mjs` and must stay green.

## Review Focus

1. Replaying or brute-forcing a sign-in code (wrong codes past 5, a new code requested after failures, an expired code) must never sign in. Pinned in Task 3.
2. Two pushes from two devices with the same `base` for one record: exactly one applies and the other gets a conflict carrying the current server record. Pinned in Task 5.
3. A Razorpay webhook with a bad signature, a replayed event id, or events arriving out of order must not grant or remove access wrongly. `paid_until` never moves backwards. Pinned in Task 6.
4. A revoked or idle session is rejected everywhere, including by sync and pass. Pinned in Tasks 3–5.
5. Deleting an account must remove the vault and sessions, and must not grant a second trial when the same email signs up again. Pinned in Task 7.

---

### Task 1: Crypto helpers and the plan-state function

**Files:**
- Create: `cloud/crypto.mjs`, `cloud/entitlement.mjs`
- Test: `test/cloud-entitlement.test.mjs`

**Interfaces:**
- Produces (`cloud/crypto.mjs`):
  - `b64(bytes: Uint8Array): string`, `fromB64(s: string): Uint8Array`
  - `b64url(bytes: Uint8Array): string` (no padding)
  - `sha256Hex(text: string): Promise<string>`
  - `hmacHex(secret: string, text: string): Promise<string>`
  - `randomToken(bytes = 32): string` (base64url)
  - `sixDigits(): string`, using rejection sampling over `Uint32Array`, so the result is always 6 characters and zero-padded
  - `sameText(a: string, b: string): boolean`: constant-time over equal lengths, false when the lengths differ
  - `signEd25519(pkcs8B64: string, bytes: Uint8Array): Promise<string>` (base64 signature)
  - `generatePassKeys(): Promise<{privateKey: string /* pkcs8 base64 */, publicKey: string /* raw 32-byte base64 */}>`
- Produces (`cloud/entitlement.mjs`):
  - `DAY = 86_400_000`
  - `TRIAL_DAYS`, `GRACE_DAYS`, `LEEWAY_DAYS`, `OFFLINE_DAYS`, `PILOT_DAYS`
  - `entitlement(user: {trial_end:number}, sub: null | {plan, provider, status, period_end, paid_until, grace_end}, now: number) → {state, entitled, until, plan, trialEnd, periodEnd, provider, renews, subscription}`

**Rules for `entitlement`.** The first match wins.
1. `sub.status === "active"` and `now < period_end + LEEWAY_DAYS*DAY`:
   - `state "active"`, `until = period_end + GRACE_DAYS*DAY`, `renews = period_end`
2. `sub.status === "authenticated"` and `now < paid_until`:
   - `state "active"`, `until = paid_until + GRACE_DAYS*DAY`, `renews = paid_until`
3. `sub.status === "pending"` and `now < grace_end`:
   - `state "grace"`, `until = grace_end`
4. `now < (sub?.paid_until ?? 0)`:
   - `state "cancelled"`, `until = paid_until`
5. `now < user.trial_end`:
   - `state "trial"`, `until = trial_end`
6. Otherwise:
   - `state "lapsed"`, `entitled false`, `until null`

Defaults for every state:
- `entitled` is true except for `lapsed`.
- `renews` is null except in rules 1–2.
- `plan`, `periodEnd` and `provider` come from `sub` (null without one).
- `subscription = sub?.status ?? null`.
- `trialEnd = user.trial_end`.

- [ ] **Step 1: Write the failing tests** in `test/cloud-entitlement.test.mjs`:
  - `entitlement: trial then lapsed`
    - `user={trial_end: 1000}`, `sub=null`
    - at `now=999`: `{state:"trial", entitled:true, until:1000}`
    - at `now=1000`: `{state:"lapsed", entitled:false, until:null}`
  - `entitlement: active keeps three days of leeway and a week of offline time`
    - `sub={status:"active", period_end: 10*DAY, paid_until: 10*DAY, plan:"monthly", provider:"razorpay"}`
    - at `now = 10*DAY + 3*DAY - 1`: `state "active"`, `until = 17*DAY`, `renews = 10*DAY`
    - at `now = 13*DAY`, with `paid_until` set to `10*DAY`: `state "lapsed"`
  - `entitlement: pending uses grace_end`
    - `{status:"pending", period_end: 10*DAY, grace_end: 17*DAY, paid_until: 10*DAY}`
    - at `now = 16*DAY`: `state "grace"`, `until = 17*DAY`
    - at `now = 17*DAY`: `state "lapsed"`
  - `entitlement: cancelled keeps paid days`
    - `{status:"cancelled", period_end: 10*DAY, paid_until: 10*DAY}`
    - at `now = 9*DAY`: `state "cancelled"`, `until = 10*DAY`
  - `entitlement: a new checkout after cancel keeps paid days`
    - `{status:"created", paid_until: 10*DAY}`
    - at `9*DAY`: `state "cancelled"`
  - `entitlement: authenticated renews at paid_until`
    - `{status:"authenticated", paid_until: 10*DAY}`
    - at `9*DAY`: `state "active"`, `renews = 10*DAY`
  - `entitlement: trial with a scheduled plan`
    - `user.trial_end = 5*DAY`, `{status:"authenticated", paid_until: 0}`
    - at `DAY`: `state "trial"`, `subscription "authenticated"`
  - `crypto: sixDigits is six digits`
    - 2000 calls, all match `/^\d{6}$/`
    - there are at least 1500 distinct values
  - `crypto: hmacHex is HMAC-SHA256`
    - `hmacHex("key", "The quick brown fox jumps over the lazy dog")` must equal `f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8`
  - `crypto: sameText`
    - `sameText("abc","abc")` is true
    - `sameText("abc","abd")` is false
    - `sameText("abc","ab")` is false
  - `crypto: Ed25519 round trip`
    - generate keys
    - sign `new TextEncoder().encode("x")`
    - verify with `crypto.subtle.verify({name:"Ed25519"}, importedRawPublicKey, sig, data)`, which must be true

- [ ] **Step 2: Run them to see them fail**
  - Run: `node --test test/cloud-entitlement.test.mjs`
  - Expected: FAIL with "Cannot find module".
- [ ] **Step 3: Implement** `cloud/crypto.mjs` and `cloud/entitlement.mjs` with the signatures above. Ed25519 uses `crypto.subtle.importKey("pkcs8", fromB64(pkcs8B64), {name:"Ed25519"}, false, ["sign"])`.
- [ ] **Step 4: Run the tests and see them pass**
  - Run: `node --test test/cloud-entitlement.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add cloud/crypto.mjs cloud/entitlement.mjs test/cloud-entitlement.test.mjs`
  - `git commit -m "feat(cloud): crypto helpers and plan state"`

### Task 2: Schema, D1 shim, rate limits and mail

**Files:**
- Create:
  - `cloud/migrations/0001_accounts.sql`
  - `cloud/http.mjs`
  - `cloud/limits.mjs`
  - `cloud/mail.mjs`
  - `test/helpers/d1.mjs`
- Test: `test/cloud-limits.test.mjs`

**Interfaces:**
- Produces (`cloud/migrations/0001_accounts.sql`). Exactly these tables, with `IF NOT EXISTS`:
  - `users(id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, trial_end INTEGER NOT NULL)`
  - `trials(email_digest TEXT PRIMARY KEY, at INTEGER NOT NULL)`
  - `codes(email TEXT PRIMARY KEY, digest TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)`
  - `limits(k TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL)`
  - `sessions(id TEXT PRIMARY KEY, user TEXT NOT NULL, device TEXT, name TEXT, platform TEXT, kind TEXT NOT NULL, created INTEGER NOT NULL, last_seen INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0)`, plus an index on `sessions(user)`
  - `subscriptions(user TEXT PRIMARY KEY, plan TEXT, provider TEXT, ref TEXT, status TEXT, period_end INTEGER, paid_until INTEGER NOT NULL DEFAULT 0, grace_end INTEGER, updated INTEGER NOT NULL)`, plus an index on `subscriptions(ref)`
  - `billing_events(id TEXT PRIMARY KEY, provider TEXT NOT NULL, type TEXT, received INTEGER NOT NULL)`
  - `redemptions(code_digest TEXT PRIMARY KEY, user TEXT NOT NULL, at INTEGER NOT NULL)`
- Produces (`test/helpers/d1.mjs`): `d1(db: DatabaseSync)` returns `{prepare(sql) → {bind(...args) → stmt}, batch(stmts) → Promise<results[]>, exec(sql)}`.
  - A bound or unbound stmt has async `first(column?)`, `all() → {results, success:true}` and `run() → {success:true, meta:{changes, last_row_id}}`.
  - Rows are copied into plain objects (`{...row}`).
  - `batch` runs inside `BEGIN`…`COMMIT`, with `ROLLBACK` on error. It uses `all()` for statements that start with `SELECT` or contain `RETURNING`, and `run()` otherwise.
- Produces (`cloud/http.mjs`):
  - `class HttpError extends Error { constructor(status: number, message: string, code = "error") }`
  - `json(value, status = 200, headers = {}) → Response`, with `Content-Type: application/json` and `Cache-Control: no-store`
  - `readJson(request, limit = 65536) → Promise<object>`
    - throws `HttpError(413, "This request is too large.", "size")` when `Content-Length` or the body text exceeds `limit`
    - throws `HttpError(400, "Svara sent an unreadable request.", "body")` when the body isn't JSON or isn't an object
  - `cookie(request, name) → string|null`
  - `sessionCookie(token, secure: boolean) → string`, which is `svara_session=<token>; Path=/; HttpOnly; SameSite=Lax; Max-Age=15552000`, plus `; Secure` when `secure`
  - `clearCookie(secure) → string`, the same with `Max-Age=0`
  - `sameOrigin(request) → boolean`: true when there is no `Origin` header or it equals `new URL(request.url).origin`
- Produces (`cloud/limits.mjs`):
  - `hit(DB, key: string, max: number, windowMs: number, now: number) → Promise<boolean>`
    - one fixed-window counter per key, counted in a single upsert with `RETURNING count`
    - true when the call is within `max`
  - `used(DB, key, windowMs, now) → Promise<number>`: the current count, or 0 when the window has passed or the key is missing
- Produces (`cloud/mail.mjs`): `sendCode(env, email: string, code: string) → Promise<void>`, using provider `env.MAIL_PROVIDER`:
  - `"memory"`: pushes `{to, subject, text}` onto `env.MAILBOX`, which must be an array
  - `"log"`: only when `env.DEV === "1"`; does `console.log`
  - `"cloudflare"`: `await env.EMAIL.send({to: email, from: env.MAIL_FROM, subject, text})`
  - `"resend"`: `POST https://api.resend.com/emails` with `Authorization: Bearer ${env.RESEND_API_KEY}`, body `{from: env.MAIL_FROM, to: [email], subject, text}`. A non-2xx reply throws `HttpError(502, "Could not send the email. Try again.", "mail")`.
  - anything else: throws `HttpError(503, "Sign-in email is not set up yet.", "mail")`
  - `subject = "Svara sign-in code"`
  - `text = code + "\n\nEnter this code in Svara to sign in. It expires in 10 minutes.\n\nIf you did not ask for it, you can ignore this email.\n"`

- [ ] **Step 1: Write the failing tests** in `test/cloud-limits.test.mjs`. Use `d1(new DatabaseSync(":memory:"))` with the migration applied.
  - `limits: fixed window`
    - `hit(DB,"k",2,1000,0)` returns true, true, then false
    - at `now = 1000`, `hit` returns true again
    - `used(DB,"k",1000,1000)` is 1
    - `used(DB,"missing",1000,0)` is 0
  - `mail: memory provider`
    - `sendCode({MAIL_PROVIDER:"memory", MAILBOX: box}, "a@b.co", "012345")` leaves `box` as `[{to:"a@b.co", subject:"Svara sign-in code", text: <text starting "012345\n\nEnter this code">}]`
  - `mail: unconfigured`
    - rejects with status 503 and code `"mail"`
  - `mail: log needs DEV`
    - `{MAIL_PROVIDER:"log"}` rejects with 503
  - `http: readJson`
    - a body longer than the limit → 413
    - `"[1]"` → 400
    - `'{"a":1}'` → `{a:1}`
  - `http: sameOrigin`
    - a request to `https://x.test/api` with `Origin: https://evil.test` → false
    - the same with no Origin → true
- [ ] **Step 2: Run to fail**
  - Run: `node --test test/cloud-limits.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement** the four modules and the shim.
- [ ] **Step 4: Run to pass**
  - Run: `node --test test/cloud-limits.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add cloud/migrations cloud/http.mjs cloud/limits.mjs cloud/mail.mjs test/helpers/d1.mjs test/cloud-limits.test.mjs`
  - `git commit -m "feat(cloud): schema, limits, mail, http helpers"`

### Task 3: Sign-in, sessions, devices, and the Worker router

**Files:**
- Create:
  - `cloud/auth.mjs`
  - `cloud/subscriptions.mjs`
  - `cloud/worker.mjs`
  - `test/helpers/cloud.mjs`
- Test: `test/cloud-auth.test.mjs`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces (`cloud/auth.mjs`):
  - `normalizeEmail(s) → string|null`
    - trims and lower-cases
    - at most 254 characters
    - must match `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`
  - `startSignIn(env, {email, ip}, now) → Promise<{ok:true}>`
    - bad email → `HttpError(400, "Enter a valid email address.", "email")`
    - over any limit → `HttpError(429, "Wait a minute, then ask for a new code.", "rate")`
    - stores `digest = hmacHex(env.AUTH_SECRET, email + ":" + code)`, `expires = now + CODE_TTL`, `attempts = 0`, replacing any existing code
    - then calls `sendCode`
  - `verifySignIn(env, {email, code, device, name, platform}, now) → Promise<{token, user:{id,email}, session}>`. Checks in this order:
    1. `used("fail:"+email) >= FAIL_BUDGET` → 429 "Too many wrong codes. Try again tomorrow." (code `rate`)
    2. no code row, `expires <= now`, or `attempts >= CODE_ATTEMPTS` → 400 "That code has expired. Ask for a new one." (code `expired`)
    3. digest mismatch → increment `attempts` and the `fail:` counter (24 h window), then 400 "That code is not right. Check it and try again." (code `code`)
    4. success:
       - delete the code
       - find or create the user (`id = crypto.randomUUID()`)
       - a new user gets `trial_end = now + TRIAL_DAYS*DAY`, unless `trials` holds `sha256Hex(email)`, in which case `trial_end = now`
       - insert the `trials` digest with `INSERT OR IGNORE`
    - `device` present → app session:
      - `device` must match `/^[0-9a-f-]{36}$/`, else 400 (code `device`)
      - revoke any other active session with the same `user` and `device`
      - if the count of active app sessions for the user is `>= MAX_DEVICES` → `HttpError(409, "Svara is signed in on 3 computers. Sign one out on your account page, then try again.", "devices")`; the number in the message is the configured cap
    - `device` absent → web session (`kind "web"`)
    - `token = randomToken(32)`; `sessions.id = sha256Hex(token)`
    - `name` and `platform` are trimmed to 80 characters
  - `authenticate(env, request, now) → Promise<{session, user} | null>`
    - the token comes from `Authorization: Bearer <t>`, or failing that the `svara_session` cookie
    - the session must have `revoked = 0` and `last_seen > now - SESSION_IDLE*DAY`
    - `last_seen` is written only when it is older than 1 hour
    - the result is marked `via: "bearer" | "cookie"`
  - `listDevices(env, userId, currentSessionId) → Promise<[{id, name, platform, kind, created, lastSeen, current}]>`: active sessions only, newest `last_seen` first
  - `revokeSession(env, userId, sessionId) → Promise<boolean>`
- Produces (`cloud/subscriptions.mjs`):
  - `getSubscription(DB, userId) → Promise<row|null>`
  - `accountEntitlement(env, user, now) → Promise<ReturnType<entitlement>>`
- Produces (`cloud/worker.mjs`):
  - `export default { fetch(request, env, ctx) }`
  - Errors are caught as `HttpError` → `json({error, code}, status)`. Anything else → 500 `{error:"Svara Cloud hit a problem. Try again.", code:"server"}` and `console.error`.
  - `POST /api/*` without `X-Svara: 1` → 403 (code `header`).
  - Routes in this task:
    - `POST /api/auth/start {email}` → `{ok:true}`. The IP comes from the `cf-connecting-ip` header, else `"local"`.
    - `POST /api/auth/verify {email, code, device?, name?, platform?}`
      - app: `{token, user, entitlement}`
      - web: `{user, entitlement}` plus `Set-Cookie: sessionCookie(token, url.protocol === "https:")`
    - `POST /api/auth/signout` → revokes the current session; a cookie caller also gets `clearCookie`
    - `GET /api/me` → `{user:{id,email}, entitlement}`
    - `GET /api/devices` → `{devices}`
    - `POST /api/devices/revoke {id}` → `{ok}`; 404 (code `device`) when the session isn't the user's
  - Unauthenticated calls to authenticated routes → 401 `{error:"Sign in again.", code:"auth"}`.
  - A cookie-authenticated POST that fails `sameOrigin` → 403 (code `origin`).
  - Paths outside `/api/`, `/webhooks/` and `/download/` → `env.ASSETS ? env.ASSETS.fetch(request) : 404`.
  - Also `export { SyncVault } from "./vault.mjs"`. Until Task 5, `vault.mjs` exports a placeholder class with a `fetch` that returns 501.
- Produces (`test/helpers/cloud.mjs`):
  - `createCloud(overrides = {}) → Promise<{env, db, mailbox, publicKey, now(): number, setNow(ms), advance(ms), call(method, path, {body, token, cookie, headers}) → Promise<{status, json, headers}>, lastCode(email) → string, signIn(email, {device}?) → Promise<{token?, cookie?, user}>, serve() → Promise<{url, close()}>}`
    - `env` has: `DB = d1(memory db with migration)`, `AUTH_SECRET:"test-secret"`, `MAIL_PROVIDER:"memory"`, `MAILBOX:[]`, `CLOCK`, `PASS_PRIVATE_KEY`
    - `VAULT` is a fake namespace (filled in by Task 5)
    - `call` always sends `X-Svara: 1` unless `headers["X-Svara"] === null`
    - `serve()` bridges a `node:http` server on 127.0.0.1:0 to `worker.fetch`, for Plan B
    - `signIn` with `device` returns `token`; without it, the `svara_session` cookie value

- [ ] **Step 1: Write the failing tests** in `test/cloud-auth.test.mjs`. Each uses a fresh `createCloud()`.
  - `auth: sign in with a code creates a trial`
    - start, then verify with `lastCode`, `device = randomUUID()`
    - 200, the reply has `token`
    - `entitlement.state === "trial"` and `entitlement.until === now + 14*DAY`
  - `auth: same reply for any email`
    - two starts for two new emails both return `{ok:true}`
  - `auth: resend waits a minute`
    - a second start within 60 s → 429 (code `rate`)
    - after `advance(60_000)` → 200
  - `auth: wrong code five times kills the code`
    - 5 wrong verifies → 400 (code `code`)
    - the 6th, even with the right code → 400 (code `expired`)
  - `auth: failure budget survives new codes`
    - 20 wrong attempts across 4 codes (advancing 61 s between starts)
    - then a right code → 429 (code `rate`)
  - `auth: code expires after 10 minutes`
    - `advance(CODE_TTL)` → 400 (code `expired`)
  - `auth: device cap`
    - 3 devices sign in
    - a 4th → 409 (code `devices`)
    - the same device signing in again succeeds and doesn't count twice
  - `auth: web session uses a cookie`
    - verify without `device` → `set-cookie` contains `svara_session=`, `HttpOnly` and `SameSite=Lax`
    - `GET /api/me` with that cookie → 200
  - `auth: cookie POST from another origin is refused`
    - `POST /api/auth/signout` with the cookie and `Origin: https://evil.test` → 403 (code `origin`)
  - `auth: missing X-Svara header is refused` → 403
  - `auth: revoke a device`
    - list devices, revoke the other session
    - that token now gets 401 on `/api/me`
  - `auth: idle session expires`
    - `advance(180*DAY)` → 401
  - `auth: no second trial after the account is gone`
    - delete the user row and its sessions directly in `db`
    - sign in again → `entitlement.state === "lapsed"`
- [ ] **Step 2: Run to fail**
  - Run: `node --test test/cloud-auth.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement** `cloud/auth.mjs`, `cloud/subscriptions.mjs`, `cloud/worker.mjs`, the placeholder `cloud/vault.mjs` and `test/helpers/cloud.mjs`.
- [ ] **Step 4: Run to pass**
  - Run: `node --test test/cloud-auth.test.mjs test/cloud-limits.test.mjs test/cloud-entitlement.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add cloud test/helpers/cloud.mjs test/cloud-auth.test.mjs`
  - `git commit -m "feat(cloud): email code sign-in, sessions and devices"`

### Task 4: Offline pass, app-side verification, and key generation

**Files:**
- Create: `cloud/pass.mjs`, `cloud/keys.mjs`, `server/pass.mjs`
- Modify: `cloud/worker.mjs`
- Test: `test/cloud-pass.test.mjs`

**Interfaces:**
- Consumes: `entitlement`, `signEd25519`, `generatePassKeys`, `authenticate`.
- Produces (`cloud/pass.mjs`):
  - `issuePass(env, {user, session}, ent, now) → Promise<{payload: string, sig: string}>`
  - `payload = JSON.stringify({v:1, user:user.id, email:user.email, device:session.device, state:ent.state, entitled:ent.entitled, until:ent.until, issued:now, offlineUntil})`
  - `offlineUntil = ent.entitled ? Math.min(ent.until, now + OFFLINE_DAYS*DAY) : now`
- Produces (worker route): `POST /api/pass`
  - app (bearer) sessions only; a web session gets 403 (code `app`)
  - → `{pass:{payload, sig}, entitlement}`
- Produces (`cloud/keys.mjs`): a CLI.
  - `node cloud/keys.mjs` prints two lines: `PASS_PRIVATE_KEY=<pkcs8 base64>` and `SVARA_PASS_KEY=<raw public base64>`
  - it exports nothing else, and reuses `generatePassKeys` from `cloud/crypto.mjs`
- Produces (`server/pass.mjs`, app side, Node only):
  - `verifyPass(publicKeyB64: string, pass: {payload, sig}) → object | null`
    - returns the parsed payload when the Ed25519 signature is valid and `v === 1`, else null
    - never throws: bad base64 or bad JSON → null
    - uses `node:crypto` `createPublicKey({key:{kty:"OKP", crv:"Ed25519", x:<base64url of raw key>}, format:"jwk"})` and `verify(null, Buffer.from(payload), key, Buffer.from(sig, "base64"))`

- [ ] **Step 1: Write the failing tests** in `test/cloud-pass.test.mjs`:
  - `pass: signed pass verifies in the app`
    - sign in an app device and call `/api/pass`
    - `verifyPass(cloud.publicKey, pass)` returns `{v:1, device:<that device>, state:"trial", entitled:true}`
    - `offlineUntil === now + 14*DAY`, because the trial ends at exactly 14 days
  - `pass: offline time is capped at 14 days`
    - insert an active subscription with `period_end = now + 30*DAY`
    - `offlineUntil === now + 14*DAY`
  - `pass: lapsed pass has no offline time`
    - `advance(15*DAY)` → `entitled false`, `offlineUntil === issued`
  - `pass: tampering is rejected`
    - change one character of `payload` → `verifyPass` returns null
    - a garbage `sig` → null
  - `pass: web sessions cannot get a pass` → 403 (code `app`)
  - `pass: revoked session` → 401
- [ ] **Step 2: Run to fail**
  - Run: `node --test test/cloud-pass.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement** with the signatures above.
- [ ] **Step 4: Run to pass**
  - Run: `node --test test/cloud-pass.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add cloud/pass.mjs cloud/keys.mjs cloud/worker.mjs server/pass.mjs test/cloud-pass.test.mjs`
  - `git commit -m "feat(cloud): signed offline pass"`

### Task 5: Sync vault (Durable Object) and the sync routes

**Files:**
- Create: `cloud/vault.mjs` (replacing the placeholder), `test/helpers/do-sql.mjs`
- Modify: `cloud/worker.mjs`, `test/helpers/cloud.mjs`
- Test: `test/cloud-sync.test.mjs`

**Interfaces:**
- Produces (`test/helpers/do-sql.mjs`): `doStorage(db: DatabaseSync)` returns `{sql:{exec(query, ...params) → cursor}, transactionSync(fn), deleteAll()}`.
  - `cursor` has `{toArray(), one(), [Symbol.iterator]}`.
    - Rows come back for queries that start with `SELECT`/`WITH` or contain `RETURNING`; otherwise the result is `[]` and the statement is run.
    - With no params and a non-SELECT query, `db.exec` is used, so multi-statement DDL works.
    - `one()` throws unless there is exactly one row.
  - `transactionSync` wraps `fn` in `BEGIN`/`COMMIT`, with `ROLLBACK` on throw.
  - `deleteAll()` drops every table.
- Produces (`cloud/vault.mjs`): `export class SyncVault { constructor(ctx, env); fetch(request) → Promise<Response> }`.
  - The constructor creates:
    - `meta(k TEXT PRIMARY KEY, v INTEGER)`
    - `records(kind TEXT, id TEXT, seq INTEGER NOT NULL, data TEXT, deleted INTEGER NOT NULL DEFAULT 0, device TEXT, updated INTEGER NOT NULL, PRIMARY KEY(kind,id))`
    - `CREATE INDEX IF NOT EXISTS records_seq ON records(seq)`
  - It never uses SQL `BEGIN`; it only uses `ctx.storage.transactionSync`.
  - Internal routes (the URL host is ignored):
    - `GET /pull?since&limit` → `{records:[{kind,id,seq,data (parsed object or null),deleted (boolean),device,updated}], next, more}`
    - `POST /push {records, device, now}` → `{applied:[{kind,id,seq}], conflicts:[record]}`
    - `POST /export` → `{records}`: every live, non-deleted record, ordered by kind then id
    - `POST /destroy` → `deleteAll()`, then `{ok:true}`
  - `push` behaviour:
    - Validate every record before writing any. A failure → 400 `{error:"Svara sent a sync change it cannot store.", code:"record"}`.
      - `kind` ∈ set; `id` regex; `Number.isInteger(base) && base >= 0`
      - `deleted` true with `data` null, or `deleted` false with `data` an object
      - `JSON.stringify(data).length <= 262144`
    - One `transactionSync`. For each record, current row → `curSeq`. It applies when:
      - `cur == null ? base === 0 : (cur.seq === base || (cur.deleted && base === 0))`
    - Applied records get `seq = ++meta.seq`. Others go into `conflicts` with the current row.
    - Before applying, if live records plus newly created live records would exceed 250,000 → 413 `{error:"Your library is larger than sync supports.", code:"quota"}`.
- Produces (worker routes, app bearer sessions only for pull and push):
  - `GET /api/sync?since=<int>&limit=<int>`
    - `since` defaults to 0; `limit` is clamped to 1..500
    - forwards to `env.VAULT.get(env.VAULT.idFromName(user.id)).fetch(new Request("https://vault/pull?since=..&limit=.."))`
  - `POST /api/sync {records}`
    - body limit `1_048_576`; more than 200 records → 413 (code `size`)
    - requires `entitlement.entitled`, else 402 `{error:"Your Svara plan has ended. Renew to sync changes.", code:"plan"}`
    - forwards `{records, device: session.device, now}`
  - `POST /api/sync/export` (any session) → the vault's export with `Content-Disposition: attachment; filename="svara-library.json"`
- Modifies (`test/helpers/cloud.mjs`): `env.VAULT = {idFromName(n){return String(n)}, get(id){ return {fetch:(r)=>vaults(id).fetch(r)} }}`, where `vaults(id)` lazily creates `new SyncVault({storage: doStorage(new DatabaseSync(":memory:"))}, env)` per id and keeps it in a Map.

- [ ] **Step 1: Write the failing tests** in `test/cloud-sync.test.mjs`:
  - `sync: push then pull`
    - device A pushes `[{kind:"list", id:"L1", base:0, data:{name:"Warmup"}, deleted:false}]` → `applied [{kind:"list",id:"L1",seq:1}]`
    - device B pulls `since=0` → one record with `data.name === "Warmup"`, `seq 1` and `device` = A's device id
  - `sync: stale base conflicts`
    - A and B both push `L1` with `base:1`
    - the first applies with `seq 2`
    - the second returns `conflicts[0].seq === 2` and `applied` is empty
  - `sync: create race`
    - two pushes of a new id with `base:0`; the second gets a conflict
  - `sync: tombstone and recreate`
    - push `{deleted:true, data:null, base:<current>}` → applied
    - pull shows `deleted: true`, `data: null`
    - pushing `base:0` with data → applied
  - `sync: paging`
    - push 7 records, pull `limit=3` → 3 records, `more:true`, `next = 3`
    - pull `since=3&limit=3` → seqs 4–6
  - `sync: users are isolated`
    - user 2 pulls → empty
  - `sync: invalid record rejected whole`
    - one good and one bad record (`kind:"x"`) → 400 (code `record`)
    - pull is empty
  - `sync: oversized push` → 201 records → 413
  - `sync: lapsed account can pull but not push`
    - `advance(15*DAY)`
    - push → 402 (code `plan`); pull → 200
  - `sync: web session cannot push`
    - cookie session push → 403 (code `app`)
  - `sync: export`
    - a cookie session export after A's pushes → JSON with the live records only
- [ ] **Step 2: Run to fail**
  - Run: `node --test test/cloud-sync.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement** the vault, the shim, the worker routes and the harness namespace.
- [ ] **Step 4: Run to pass**
  - Run: `node --test test/cloud-*.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add cloud test/helpers test/cloud-sync.test.mjs`
  - `git commit -m "feat(cloud): per-user sync vault"`

### Task 6: Subscriptions, billing providers, the Razorpay webhook, plans and pilot codes

**Files:**
- Create:
  - `cloud/billing/index.mjs`
  - `cloud/billing/razorpay.mjs`
  - `cloud/plans.mjs`
- Modify: `cloud/subscriptions.mjs`, `cloud/worker.mjs`
- Test: `test/cloud-billing.test.mjs`

**Interfaces:**
- Produces (`cloud/subscriptions.mjs`): `applyState(DB, userId, {provider, ref, plan, status, periodEnd}, now) → Promise<row>`
  - an upsert
  - `paid_until = max(old.paid_until ?? 0, status ∈ {"active","cancelled"} && periodEnd ? periodEnd : 0)`
  - `grace_end = status === "pending" && periodEnd ? periodEnd + GRACE_DAYS*DAY : (old?.grace_end ?? null)`
  - `period_end = periodEnd ?? old?.period_end ?? null`
  - `updated = now`
  - fields passed as `undefined` keep their old values
- Produces (`cloud/plans.mjs`): `plans(env) → [{id:"monthly", name:"Svara", period:"month", currency:"INR", price, trialDays: TRIAL_DAYS}]`, where `price = Number(env.PLAN_MONTHLY_PRICE)` (whole rupees, e.g. `"499"`) when that is a finite number above 0, else `null`
- Produces (`cloud/billing/index.mjs`):
  - `billing(env) → provider | null`. The Razorpay adapter is returned only when all of these are set:
    - `env.BILLING_PROVIDER === "razorpay"`
    - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` and `RAZORPAY_PLAN_MONTHLY`
  - Otherwise null, meaning manual only.
- Produces (`cloud/billing/razorpay.mjs`):
  - `mapStatus(s) → "created"|"authenticated"|"active"|"pending"|"cancelled"|"lapsed"`
    - `halted`, `completed`, `expired` and `paused` → `"lapsed"`
    - unknown → `"lapsed"`
  - `razorpay` provider object:
    - `checkout(env, user, sub, now) → Promise<{url, ref}>`
      - `POST https://api.razorpay.com/v1/subscriptions` via `(env.FETCH ?? fetch)`
      - `Authorization: Basic base64(KEY_ID:KEY_SECRET)`
      - body `{plan_id, total_count:120, customer_notify:1, notes:{user:user.id, email:user.email}}`
      - adds `start_at: Math.floor(covered/1000)` when `covered = Math.max(user.trial_end, sub?.paid_until ?? 0)` exceeds `now + 3_600_000`
      - returns `{url: short_url, ref: id}`
      - a non-2xx reply → `HttpError(502, "Could not start the payment. Try again.", "billing")`
    - `cancel(env, sub, immediately: boolean) → Promise<void>`: `POST /v1/subscriptions/{ref}/cancel {cancel_at_cycle_end: immediately ? 0 : 1}`
    - `verify(env, signature: string|null, raw: string) → Promise<boolean>`: `sameText(signature ?? "", await hmacHex(env.RAZORPAY_WEBHOOK_SECRET, raw))`
    - `events(env, raw) → Promise<[{type, ref, user, status, periodEnd}]>`
      - only `event` values starting with `subscription.`
      - takes `payload.subscription.entity`
      - re-fetches `GET /v1/subscriptions/{id}` and uses that `status`/`current_end` when the fetch succeeds; otherwise uses the payload entity
      - `periodEnd = current_end ? current_end*1000 : undefined`
      - `user = entity.notes?.user`
- Produces (worker routes):
  - `GET /api/plans` (public) → `{plans, billing: Boolean(billing(env))}`
  - `POST /api/billing/checkout` (any session)
    - no provider → 503 `{error:"Payments open soon.", code:"billing"}`
    - otherwise `applyState(... {provider:"razorpay", ref, plan:"monthly", status:"created"})` → `{url}`
  - `POST /api/billing/cancel` (any session)
    - no provider or no `ref` → 409 (code `billing`)
    - otherwise `cancel(..., false)` then `applyState(status:"cancelled")` → `{entitlement}`
  - `POST /webhooks/razorpay` (no `X-Svara` needed)
    - raw body limit 262144
    - no provider → 404
    - bad signature → 400 (code `signature`)
    - event id from the `x-razorpay-event-id` header (missing → 400)
    - `INSERT OR IGNORE INTO billing_events`; when it ignores, reply 200 `{ok:true, duplicate:true}`
    - for each event: find the user by `subscriptions.ref = event.ref`, else by `event.user` if that user exists; `applyState`
    - unknown users are acknowledged with 200
  - `POST /api/redeem {code}` (any session)
    - no `env.PILOT_DB` → 404 (code `redeem`)
    - `row = PILOT_DB SELECT revoked FROM invites WHERE id = sha256Hex(code)`
    - missing or revoked → 400 "That access code is not valid." (code `redeem`)
    - insert `redemptions`; a conflict → 409 "That access code was already used." (code `redeem`)
    - `users.trial_end = max(trial_end, now) + PILOT_DAYS*DAY` → `{entitlement}`

- [ ] **Step 1: Write the failing tests** in `test/cloud-billing.test.mjs`. `env.FETCH` is a fake that records calls and answers Razorpay endpoints.
  - `billing: closed until configured`
    - `/api/plans` → `billing:false`, `plans[0].price === null`
    - checkout → 503 (code `billing`)
  - `billing: checkout during trial starts charging at trial end`
    - configure the four secrets and `BILLING_PROVIDER`
    - checkout → the recorded body has `start_at === Math.floor(trialEnd/1000)` and `plan_id`
    - the reply `url` equals the fake's `short_url`
    - the subscription row has `status "created"` and `ref`
  - `billing: webhook signature`
    - a raw body signed with the wrong secret → 400 (code `signature`)
  - `billing: activation grants paid time`
    - a signed `subscription.activated` with `current_end = (now/1000)+30*86400`
    - entitlement becomes `active`, and `paid_until` equals `current_end*1000`
  - `billing: duplicate event ignored` → the same event id twice; the second returns `duplicate:true`
  - `billing: paid_until never moves backwards`
    - after activation, a later `subscription.halted` with an older `current_end`
    - `paid_until` unchanged; state `cancelled` until `paid_until`, then `lapsed`
  - `billing: pending gives grace`
    - `subscription.pending` → state `grace` until `period_end + 7*DAY`
  - `billing: refetch wins over payload`
    - the fake GET answers `status:"active"` while the payload says `pending` → state `active`
  - `billing: cancel keeps paid days`
    - cancel → the fake saw `cancel_at_cycle_end:1`; state `cancelled`
  - `billing: redeem pilot code`
    - `env.PILOT_DB` holds a second shimmed DB with `licensing/schema.sql` applied and one invite digest
    - redeem → `trial_end` grows by 30 days
    - again → 409
    - an unknown code → 400
- [ ] **Step 2: Run to fail**
  - Run: `node --test test/cloud-billing.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to pass**
  - Run: `node --test test/cloud-*.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add cloud test/cloud-billing.test.mjs`
  - `git commit -m "feat(cloud): billing interface, Razorpay adapter and webhook"`

### Task 7: Account deletion, downloads, Worker config, admin CLI and docs

**Files:**
- Create:
  - `cloud/wrangler.toml`
  - `cloud/admin.mjs`
  - `cloud/cleanup.mjs`
  - `cloud/README.md`
  - `cloud/download.mjs`
- Modify: `cloud/worker.mjs`
- Test: `test/cloud-account.test.mjs`

**Interfaces:**
- Produces (worker routes):
  - `POST /api/account/delete {email}` (any session)
    - `normalizeEmail(email) !== user.email` → 400 "Type your account email to confirm." (code `confirm`)
    - a provider plus a subscription `ref` with `status` ∈ `{active, authenticated, pending, created}` → `cancel(env, sub, true)`; a failure → 502 "Could not cancel your plan. Try again." (code `billing`), and nothing is deleted
    - then the vault `/destroy`
    - then delete `sessions`, `codes` (by email), `subscriptions`, and `users` for that user; keep `trials` and `redemptions`
    - → `{ok:true}`, with `clearCookie` for cookie callers
  - `GET /download/mac` and `GET /download/windows`
    - stream `env.PACKAGES.get("releases/" + env.RELEASE + "/" + name)`, where `name` is `Svara-Mac.dmg` or `Svara-Windows-Setup.exe`
    - headers: `Content-Type` (`application/x-apple-diskimage` or `application/vnd.microsoft.portable-executable`), `Content-Disposition: attachment; filename="<name>"`, `Content-Length` from the object size, `Cache-Control: no-store`
    - no `RELEASE`, no `PACKAGES` or no object → 404 with a plain-text body `Svara is not available to download yet.`
    - `/download` itself is a page, served by assets in Plan D
- Produces (`cloud/wrangler.toml`):
  - `name = "svara-cloud"`, `main = "worker.mjs"`, `compatibility_date = "2026-12-01"`, `workers_dev = true`
  - `[assets] directory = "../site/dist"`, `binding = "ASSETS"`, `run_worker_first = true` (every request reaches the worker, so Plan D can add page headers and fill prices)
  - `[[d1_databases]] binding = "DB"`, `database_name = "svara-cloud"`, `migrations_dir = "migrations"`, with `database_id = "REPLACE_WITH_D1_ID"`
  - `[[durable_objects.bindings]] name = "VAULT"`, `class_name = "SyncVault"`
  - `[[migrations]] tag = "v1"`, `new_sqlite_classes = ["SyncVault"]`
  - `[[r2_buckets]] binding = "PACKAGES"`, `bucket_name = "REPLACE_WITH_BUCKET"`
  - commented-out optional `[[d1_databases]] binding = "PILOT_DB"` for `taalsamhit-trials`
  - `[vars] MAIL_PROVIDER = "cloudflare"`, `MAIL_FROM = "Svara <signin@REPLACE_WITH_DOMAIN>"`, `BILLING_PROVIDER = ""`, `RELEASE = ""`, `PLAN_MONTHLY_PRICE = ""`
  - comments listing the secrets: `AUTH_SECRET`, `PASS_PRIVATE_KEY`, `RESEND_API_KEY` (if Resend), `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PLAN_MONTHLY`
  - a commented `send_email` binding named `EMAIL` for the Cloudflare Email Service
- Produces (`cloud/cleanup.mjs`): `cleanup(env, now) → Promise<{codes, limits, sessions}>` (row counts deleted). It deletes:
  - `codes` with `expires < now - DAY`
  - `limits` with `window_start < now - 2*DAY` (the longest window is 24 h)
  - `sessions` with `revoked = 1 AND last_seen < now - 30*DAY`, or `last_seen < now - (SESSION_IDLE + 30)*DAY`
  - The worker exports `scheduled(event, env, ctx)`, which calls `ctx.waitUntil(cleanup(env, Date.now()))`. `wrangler.toml` gets `[triggers] crons = ["17 3 * * *"]`.
- Produces (`cloud/admin.mjs`): a CLI in the style of `licensing/invite.mjs`.
  - Runs `npx wrangler@4.176.0 d1 execute DB -c cloud/wrangler.toml --local|--remote --json --command <sql>`. On Windows it uses Node with npx-cli.js, like `licensing/invite.mjs`.
  - Commands:
    - `status <email>`
    - `grant <email> <months 1..36>`: `provider "manual"`, `status "active"`, `period_end = max(now, period_end) + months*30*DAY`, `paid_until` the same
    - `revoke <email>`: status `lapsed`, `paid_until = now`
    - `extend-trial <email> <days 1..90>`
  - The email is validated with `normalizeEmail` before it is put into SQL.
  - Values are inlined only after validation: digits for numbers, and emails escaped by doubling `'`.
- Produces (`cloud/README.md`), covering:
  - setup:
    - `wrangler d1 create svara-cloud`
    - `wrangler d1 migrations apply svara-cloud --remote`
    - the R2 bucket
    - secrets via `wrangler secret put`, and keys from `node cloud/keys.mjs`
    - mail: the Cloudflare Email Service sending domain onboarding, or Resend
    - deploy: `npx wrangler deploy -c cloud/wrangler.toml`
  - connecting Razorpay later:
    - create the Plan in the dashboard, then set `RAZORPAY_PLAN_MONTHLY`
    - the webhook URL `https://<domain>/webhooks/razorpay`
    - the events `subscription.authenticated, activated, charged, pending, halted, cancelled, completed, paused, resumed, updated`
    - the secret, and `BILLING_PROVIDER=razorpay`
  - the pricing variable
  - a launch checklist

- [ ] **Step 1: Write the failing tests** in `test/cloud-account.test.mjs`:
  - `account: delete wipes data and keeps the trial used`
    - an app device pushes one record
    - a cookie session deletes with the right email → 200
    - the app token now gets 401
    - signing in again gives `state "lapsed"`
    - pull is empty
  - `account: wrong confirmation email` → 400 (code `confirm`), and nothing is deleted
  - `account: delete cancels a live plan immediately`
    - with a Razorpay provider and an active sub, the fake saw `cancel_at_cycle_end:0`
    - when the fake fails, the reply is 502 and the user still exists
  - `download: streams the release`
    - `PACKAGES` is a fake `{get(key)}` returning `{body: ReadableStream, size, httpMetadata:{}}` for `releases/v0.8.0/Svara-Mac.dmg`, with `RELEASE = "v0.8.0"`
    - 200, the attachment header is present, and the body bytes match
  - `download: not ready` → no `RELEASE` → 404
  - `cleanup: removes stale rows only`: seed one fresh and one stale row in each of codes, limits and sessions; after `cleanup(env, now)` only the fresh rows remain
  - `assets: other paths go to ASSETS`
    - `env.ASSETS = {fetch: () => new Response("page")}`
    - `GET /pricing` → body `"page"`
- [ ] **Step 2: Run to fail**
  - Run: `node --test test/cloud-account.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement** the routes, `download.mjs`, `wrangler.toml`, `admin.mjs` and `README.md`.
- [ ] **Step 4: Run all tests**
  - Run: `node --test test/*.test.mjs`
  - Expected: every cloud test passes. The only failures are the existing ffmpeg-dependent tests when ffmpeg is not installed.
- [ ] **Step 5: Commit**
  - `git add cloud test/cloud-account.test.mjs`
  - `git commit -m "feat(cloud): account deletion, downloads, config and admin CLI"`
