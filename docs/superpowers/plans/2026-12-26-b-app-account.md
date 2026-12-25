# Plan B: App account, plan state and read-only mode

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Svara app signs in with an emailed code, holds a signed offline pass, and goes fully read-only when the plan has ended or the device is signed out: no audio, no edits, no imports. Backup and export keep working. This only applies when the app is built with a cloud configuration; developer builds and `npm test` are unchanged.

**Architecture:**
- A new `server/account.mjs` (class `Account`) owns `account.json`, talks to the cloud, and verifies the pass with `server/pass.mjs` (Plan A Task 4).
- A pure allow-list, `server/policy.mjs`, decides which local routes work when the app is not entitled.
- `server/main.mjs` wires both in after its host and origin checks.
- The UI reads `/account`, shows an Account tab in Settings and a plan bar, and blocks playback centrally in `src/app.jsx`.
- `desktop/stage.mjs` gains an account mode.

**Tech Stack:** Node 22 (`node:http`, `node:crypto`), React 19, esbuild, `node:test`, Playwright (UI script).

**Spec:** `docs/superpowers/specs/2026-12-26-accounts-subscriptions-sync-design.md` (sections 2, 4, 6).

## Global Constraints

- **Branch and commits:** commit on `release/0.8.0`. Each message ends with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Node:** `$HOME/.local/bin/node`. There is no npm. Build the UI with `$HOME/.local/bin/node build.mjs`.
- **Formatting:** format changed or new `.mjs`/`.jsx` files with `$HOME/.local/bin/node node_modules/prettier/bin/prettier.cjs --write <files>`, but only new files and the hunks you add. Do not reformat whole existing files: `server/main.mjs` and `src/*.jsx` have their own existing formatting. For existing files, match the surrounding style by hand.
- **Configuration:** the account is enabled only when both `process.env.SVARA_CLOUD_URL` and `process.env.SVARA_PASS_KEY` are non-empty. `process.env.SVARA_SITE_URL` is the website origin. When the account is disabled, every existing behaviour and test is unchanged.
- **Times:**
  - pass refresh every 6 h (`REFRESH_MS = 6 * 3600e3`)
  - entitlement check every 30 s (`CHECK_MS = 30e3`)
  - clock rollback tolerance 1 h
  - `lastClock` persisted at most every 10 min
  - cloud request timeout 10 s
- **State file:** `<TAAL_HOME>/account.json`, written atomically (temp file in the same directory, fsync, rename), mode `0o600`, shaped as `{device, token, user, pass, lastClock}`. `device` is created once with `randomUUID()` and kept across sign-outs.
- **Read-only allow-list.** When not entitled:
  - **Open:**
    - `GET`: `/`, `/app.js`, `/app.css`, `/logo.svg`, `/aeonik-fono-regular.otf`, `/outfit-latin-wght-normal.woff2`, `/geist-mono-latin-wght-normal.woff2`, `/art`, `/library-backup`
    - `POST`: `/library`, `/wave`, `/sound-vectors`, `/status`, `/rekordbox-status`, `/rekordbox-exports`, `/export`, `/backup`, `/library-backup`, and every path starting with `/account`
  - `POST /change` is decided by its action: only `appearance` and `layout` are open.
  - Everything else is blocked, including `/audio` and `/preview`.
- **The blocked reply:**
  - For POST: status 402 with JSON `{error, code:"plan"}`.
  - For GET: status 402 with an empty body.
  - The `error` text comes from `account.blockedMessage()`:
    - signed out: `"Sign in to Svara to play and edit."`
    - lapsed: `"Your Svara plan has ended. Renew to play and edit."`
    - offline too long, or clock rolled back: `"Connect to the internet to keep using Svara."`
- **Copy voice:** plain, calm, imperative. Errors follow "Could not X. Try again." Cloud errors are shown as the cloud's `error` text. Network failure reads `"Svara could not reach Svara Cloud. Check your connection and try again."`
- **Plan A interfaces used here (already built):**
  - `server/pass.mjs` `verifyPass(publicKeyB64, {payload, sig}) → payload|null`
  - cloud routes:
    - `POST /api/auth/start {email}`
    - `POST /api/auth/verify {email, code, device, name, platform}` → `{token, user, entitlement}`
    - `POST /api/auth/signout`
    - `POST /api/pass` → `{pass, entitlement}`
    - `POST /api/redeem {code}`
  - every cloud POST needs `X-Svara: 1`; app calls use `Authorization: Bearer <token>`
  - errors are `{error, code}`; a revoked session gets 401
  - `test/helpers/cloud.mjs` `createCloud()` gives `{env, publicKey, setNow, advance, lastCode(email), serve() → {url, close}}`

## Review Focus

1. A forged or edited `account.json` (a changed pass payload, another device's pass, a pass whose `offlineUntil` has passed) must never unlock the app. Pinned in Task 1.
2. The read-only gate must block `/audio` and `/preview` (GET) as well as writes, and must not block backup or export. Pinned in Task 2.
3. Routes added to `main.mjs` later must be blocked by default when read-only, because the policy is an allow-list. Pinned in Task 2 by a test that requests an unknown path.
4. With no cloud configured, nothing changes. The full existing suite must pass unchanged, and `/account` must report `{enabled:false}`. Pinned in Task 2.
5. Losing the network after sign-in must keep the app working until `offlineUntil`, and must not sign the user out. Pinned in Task 1.

---

### Task 1: `Account` client

**Files:**
- Create: `server/account.mjs`
- Test: `test/account-client.test.mjs`

**Interfaces:**
- Consumes: `verifyPass` from `server/pass.mjs`; `createCloud` from `test/helpers/cloud.mjs`.
- Produces: `export class Account`
  - `constructor({dir, cloud, site, passKey, now = Date.now, fetch = globalThis.fetch, launch = defaultLaunch, hostname = os.hostname(), platform = process.platform})`
  - `enabled: boolean`, true when `cloud && passKey`
  - `device: string`
  - `load()`: reads `account.json`. A missing or unreadable file starts fresh and keeps the device id from a torn file when it can be read. It creates and saves `device` if absent. The constructor calls it when `enabled`.
  - `status() → {state, entitled, until, offlineUntil, renews, trialEnd, email}`. `state` is one of the pass states (`trial|active|grace|cancelled|lapsed`), or `signedOut`, `offline` or `clock`. It never throws. The checks, in order:
    1. no `token` or `pass` → `signedOut`
    2. `verifyPass` is null, or `payload.device !== device`, or `payload.user !== user.id` → `signedOut`
    3. `now() < lastClock - 3600e3` → `{state:"clock", entitled:false}`
    4. `now() >= payload.offlineUntil` → `{state: payload.entitled ? "offline" : payload.state, entitled:false}`
    5. otherwise `{state: payload.state, entitled: payload.entitled, until, offlineUntil, renews, trialEnd}`
    - It also raises `lastClock` to `now()`, persisting at most every 10 min.
  - `entitled() → boolean`, the same as `status().entitled`. It is always true when `!enabled`.
  - `blockedMessage() → string`, the copy from the Global Constraints, chosen by `status().state`
  - `async start(email)` → cloud `/api/auth/start`
  - `async verify(email, code)` → cloud `/api/auth/verify` with `{device, name: hostname, platform}`. It saves `token` and `user`, then awaits `refresh()`.
  - `async refresh() → status()`
    - calls cloud `/api/pass` and saves the `pass`
    - a 401 means `signOutLocal()`
    - a network error or 5xx sets `this.offline = true` and keeps the pass
    - success sets `this.offline = false`
  - `async signOut()`: calls cloud `/api/auth/signout` and ignores errors, then `signOutLocal()`
  - `signOutLocal()`: clears `token`, `user` and `pass`, keeps `device`, saves
  - `async redeem(code)` → cloud `/api/redeem`, then `refresh()`
  - `open(page)`, with `page` one of `"account"`, `"pricing"`, `"devices"`
    - opens `site + {account:"/account", pricing:"/pricing", devices:"/account#devices"}[page]` through `launch(url)`; any other page throws `Error("Unknown page")`
    - `defaultLaunch` spawns, detached and with `stdio:"ignore"`:
      - macOS: `/usr/bin/open <url>`
      - Windows: `rundll32 url.dll,FileProtocolHandler <url>`
      - other: `xdg-open`
  - `async request(method, path, body?) → {status, json}`: an authenticated cloud call for Plan C. A 401 calls `signOutLocal()`. A network error throws `Error("Svara could not reach Svara Cloud. Check your connection and try again.")`.
  - `startTimers(onChange)`
    - every `CHECK_MS` it compares `entitled()` with the last value and calls `onChange(entitled)` when it flips
    - every `REFRESH_MS`, and once at start, it calls `refresh()`
    - timers are `unref()`'d
  - `stopTimers()`
  - Cloud failures (any `{error}` reply other than 401) throw `Error(<cloud error text>)` with `.status`, the cloud status.

- [ ] **Step 1: Write the failing tests** in `test/account-client.test.mjs`.
  - Setup for each test:
    - `cloud = await createCloud()`, `server = await cloud.serve()`
    - a temp dir
    - `clock = {t: Date.UTC(2027,0,1)}`, with `cloud.setNow(clock.t)`
    - `account = new Account({dir, cloud: server.url, site:"https://svara.test", passKey: cloud.publicKey, now: () => clock.t, launch: (u) => opened.push(u)})`
  - `account: disabled without configuration`
    - `new Account({dir})` gives `enabled false`, `entitled() true`, and writes no `account.json`
  - `account: sign in gives a trial pass`
    - `start(email)` then `verify(email, cloud.lastCode(email))`
    - `status()` is `{state:"trial", entitled:true}`
    - `account.json` exists with mode `0o600` (skip the mode check on Windows)
  - `account: works offline until offlineUntil`
    - after sign-in, close the cloud server
    - `refresh()` resolves, and `offline` is true
    - a new `Account` on the same dir has `entitled() === true`
    - set `clock.t += 14*DAY` → `status().state === "offline"`, `entitled false`
    - `blockedMessage()` is `"Connect to the internet to keep using Svara."`
  - `account: clock rollback locks until online`
    - sign in, then `clock.t += 2*3600e3`, then `status()` (raising `lastClock`)
    - `clock.t -= 3*3600e3` → `state "clock"`, `entitled false`
  - `account: edited pass is rejected`
    - change one character of `pass.payload` in `account.json`; a new `Account` gives `signedOut`
  - `account: pass from another device is rejected`
    - copy `account.json` into a second dir, change its `device`; that `Account` gives `signedOut`
  - `account: revoked session signs out on refresh`
    - revoke the session through the cloud harness (`call("POST","/api/devices/revoke",...)` from a second web session, or update `sessions.revoked` in `cloud.env.DB`)
    - `refresh()` gives `signedOut`, and `account.json` has no token but keeps `device`
  - `account: lapsed plan`
    - `cloud.setNow(clock.t - 20*DAY)` before sign-in, then sign in and `cloud.setNow(clock.t)`
    - `status().state === "lapsed"`, and `blockedMessage()` is `"Your Svara plan has ended. Renew to play and edit."`
  - `account: wrong code shows the cloud message`
    - `verify(email,"000000")` rejects with message `"That code is not right. Check it and try again."` (unless the real code is 000000; then use `"111111"`)
  - `account: open uses the site`
    - `open("devices")` pushes `"https://svara.test/account#devices"`
    - `open("x")` throws
  - `account: timers report a flip`
    - with `CHECK_MS` overridable through the constructor option `checkMs` (default `CHECK_MS`), use `checkMs: 20`
    - sign in, then `startTimers(cb)`, then move `clock.t` past `offlineUntil`
    - `cb` is called with `false` within 200 ms
    - `stopTimers()`
- [ ] **Step 2: Run to fail**
  - Run: `$HOME/.local/bin/node --test test/account-client.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement** `server/account.mjs`.
- [ ] **Step 4: Run to pass.** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add server/account.mjs test/account-client.test.mjs`
  - `git commit -m "feat(app): account client with signed offline pass"`

### Task 2: Read-only policy and the local account routes

**Files:**
- Create: `server/policy.mjs`
- Modify: `server/main.mjs`
- Test: `test/account-server.test.mjs`

**Interfaces:**
- Consumes: `Account` (Task 1).
- Produces (`server/policy.mjs`):
  - `access(method: string, path: string) → "open" | "change" | "blocked"`, following the Global Constraints allow-list. `POST /change` returns `"change"`.
  - `changeAllowed(action) → boolean`, true only for `"appearance"` and `"layout"`.
- Produces (`server/main.mjs` changes):
  - After the existing host/origin/CSP block and the `trialGate` line, construct once at module level:
    ```js
    const account = new Account({
      dir: root,
      cloud: process.env.SVARA_CLOUD_URL,
      site: process.env.SVARA_SITE_URL,
      passKey: process.env.SVARA_PASS_KEY,
    });
    ```
  - When `account.enabled`, call `account.startTimers((entitled) => { if (!entitled) stopPilotWork(); })`.
  - In the request handler, right after the `trialGate` line, when `account.enabled && !account.entitled()`:
    - `access(req.method, p) === "blocked"` → reply 402, with JSON `{error: account.blockedMessage(), code: "plan"}` for POST and an empty body otherwise.
  - In `case "/change"`: when `account.enabled && !account.entitled() && !changeAllowed(b.action)`, reply 402 the same way, by throwing an error that the catch block turns into 402. Add a small `PlanError` (with `status = 402`) and handle it in the existing catch.
  - New POST routes, inside the switch so they keep the `X-Taal` check:
    - `/account` → `{enabled, signedIn: Boolean(token), email, entitlement: status(), offline: account.offline === true, site}`. When not enabled: `{enabled:false}`.
    - `/account/start {email}`, `/account/verify {email, code}`, `/account/signout`, `/account/refresh`, `/account/redeem {code}`, `/account/open {page}`
      - Each replies with the same body as `/account` after the action.
      - Errors reply 400 `{error}`, carrying the `Account` error text.
      - When not enabled, all of them reply 404 `{error:"Accounts are not enabled in this build."}`.
  - `shutdown()` calls `account.stopTimers()`.

- [ ] **Step 1: Write the failing tests** in `test/account-server.test.mjs`.
  - Helper: `startServer(env)` spawns `process.execPath server/main.mjs` with:
    - `TAAL_HOME` = a temp dir with `seedSampleFixture` and `setupPending=false`, as `test/basket-ui.mjs` does
    - `PORT=0`, `TAAL_REKORDBOX_DISCOVERY=0`
    - it reads the URL from stdout
  - `post(url, path, body)` sends `X-Taal: 1`.
  - Tests:
    - `policy: allow-list`
      - `access("GET","/audio")` and `access("POST","/edit")` are `"blocked"`
      - `access("POST","/whatever-new")` is `"blocked"`
      - `access("POST","/export")` and `access("GET","/art")` are `"open"`
      - `access("POST","/account/verify")` is `"open"`
      - `access("POST","/change")` is `"change"`
      - `changeAllowed("layout")` is true; `changeAllowed("basket")` is false
    - `server: no cloud means no gate`
      - no `SVARA_*` env
      - `POST /account` → `{enabled:false}`
      - `GET /audio?id=<first track id>` is not 402
      - `POST /edit` with an invalid body is not 402
    - `server: signed out is read-only`
      - start the cloud harness `serve()` and pass `SVARA_CLOUD_URL`, `SVARA_PASS_KEY`, `SVARA_SITE_URL=https://svara.test`
      - `POST /library` → 200
      - `POST /edit {}` → 402, `{code:"plan", error:"Sign in to Svara to play and edit."}`
      - `GET /audio?id=<id>` → 402
      - `GET /preview?id=<id>` → 402
      - `POST /change {action:"layout", value:"grid"}` → 200
      - `POST /change {action:"basket", value:"add", ids:[id]}` → 402
      - `POST /backup` → 200
      - `POST /account` → `enabled true`, `signedIn false`, `entitlement.state "signedOut"`
    - `server: sign in unlocks`
      - `POST /account/start {email}` → 200
      - `POST /account/verify {email, code: cloud.lastCode(email)}` → `signedIn true`, `entitlement.state "trial"`
      - `GET /audio?id=<id>` → not 402
      - `POST /change {action:"basket", value:"add", ids:[id]}` → 200
    - `server: lapsed account is read-only`
      - `cloud.setNow(Date.now() - 20*DAY)` before sign-in
      - verify gives `entitlement.state "lapsed"`
      - `POST /edit {}` → 402 with `"Your Svara plan has ended. Renew to play and edit."`
    - `server: account routes report errors`
      - `POST /account/verify {email, code:"000001"}` (no code requested) → 400 with the cloud's expired-code text
- [ ] **Step 2: Run to fail**
  - Run: `$HOME/.local/bin/node --test test/account-server.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement** `server/policy.mjs` and the `server/main.mjs` changes.
- [ ] **Step 4: Run the new tests plus the full suite**
  - Run: `$HOME/.local/bin/node --test test/*.test.mjs`
  - Expected: the new tests pass. The only failures are the 11 known ffmpeg-dependent tests (`audio-profile`, `rekordbox-auto`, `release`, `relink-import`, `robustness` test 3, `sound` test 4, `windows-desktop`).
- [ ] **Step 5: Commit**
  - `git add server/policy.mjs server/main.mjs test/account-server.test.mjs`
  - `git commit -m "feat(app): read-only mode when the plan has ended"`

### Task 3: Account interface

**Files:**
- Create: `src/account.mjs` (pure text helpers), `src/account.jsx` (components), `test/account-text.test.mjs`, `test/account-ui.mjs` (Playwright script)
- Modify:
  - `src/common.jsx`: `api()` handles 402
  - `src/app.jsx`: account state, `readOnly`, play gating, plan bar
  - `src/settings.jsx`: Account tab
  - `src/library-setup.jsx`: sign-in card
  - the CSS file that holds dialog and settings styles (`src/more.css` or `src/appearance.css`, where `.settings-sections` lives)
  - `package.json`: script `"test:account-ui": "npm run build && node test/account-ui.mjs"`

**Interfaces:**
- Consumes: local routes from Task 2.
- Produces (`src/account.mjs`):
  - `DAY = 86400000`
  - `planText(entitlement, now, locale?) → string`. `date(x)` is `new Intl.DateTimeFormat(locale, {day:"numeric", month:"short"}).format(x)`.

    | state | text |
    |---|---|
    | `trial` | `"Trial — N days left"`, with `N = Math.ceil((until-now)/DAY)`; `"Trial — last day"` when N ≤ 1 |
    | `active` | `"Renews on " + date(renews)` |
    | `grace` | `"Payment retrying — Svara keeps working until " + date(until)` |
    | `cancelled` | `"Plan ends on " + date(until)` |
    | `lapsed` | `"Plan ended"` |
    | `signedOut` | `"Not signed in"` |
    | `offline` or `clock` | `"Connect to the internet to keep using Svara"` |

  - `planBar(account, now) → null | {tone: "warn"|"info"|"neutral", text, action: "signin"|"renew"|"connect"|null}`

    | condition | result |
    |---|---|
    | `!account.enabled` | `null` |
    | `signedOut` | `{tone:"neutral", text:"Svara is read-only. Sign in to play and edit.", action:"signin"}` |
    | `lapsed` | `{tone:"neutral", text:"Svara is read-only. Renew your plan to play and edit.", action:"renew"}` |
    | `offline` or `clock` | `{tone:"neutral", text:"Svara is read-only. Connect to the internet to keep using it.", action:"connect"}` |
    | `grace` | `{tone:"warn", text: planText(...) + ". Update your payment to keep your plan.", action:"renew"}` |
    | entitled and `offlineUntil - now <= DAY` and `account.offline` | `{tone:"warn", text:"Connect to the internet before " + time + " to keep playing.", action:"connect"}`, where `time` is `Intl.DateTimeFormat(locale, {weekday:"short", hour:"numeric", minute:"2-digit"})` |
    | `trial` with `until - now <= 3*DAY` | `{tone:"info", text: planText(...) + ".", action:"renew"}` |
    | otherwise | `null` |

- Produces (`src/common.jsx`): when `api()` gets a 402 whose JSON `code === "plan"`, it dispatches `window.dispatchEvent(new Event("svara:plan"))` before throwing the error.
- Produces (`src/app.jsx`):
  - `const [account, setAccount] = useState({enabled:false})`, loaded with `api("account")` at startup, every 60 s, on `window` `focus`, and on `"svara:plan"`.
  - `readOnly = account.enabled && !account.entitlement?.entitled`.
  - `account`, `setAccount`, `readOnly` and `refreshAccount` go into the context `store`.
  - `play()`, `select(t, true)` and `toggle()`: when `readOnly`, call `notify(<blocked text>)` and do not play. The blocked text comes from `planBar(account, Date.now())?.text`, else `"Svara is read-only."`.
  - `load(t)` does not set `audio.src` when `readOnly`.
  - A `<PlanBar/>` is rendered as the first child of the main content column, above the list header, whenever `planBar(...)` is non-null.
- Produces (`src/account.jsx`):
  - `PlanBar()`
    - a `role="status"` bar with the text and one button
    - `signin` opens Settings on the Account tab: add `openSettings(section)` to the store, reusing the existing settings modal mechanism with an initial section
    - `renew` calls `api("account/open",{page:"account"})`
    - `connect` calls `api("account/refresh")`
  - `AccountSettings()`, the Settings tab body:
    - **signed out:**
      - an email field and a "Send code" button
      - then a 6-digit code field (`inputmode="numeric"`, `autocomplete="one-time-code"`, `maxlength=6`; pasting a 6-digit string fills it)
      - a "Sign in" button and a "Send a new code" button, disabled for 60 s after sending
      - errors shown in the Modal's `role="alert"` slot
    - **signed in:**
      - the email
      - `planText`
      - "Manage plan" → `account/open {page:"account"}`
      - "Devices" → `account/open {page:"devices"}`
      - "Check now" → `account/refresh`
      - an "Access code" field + "Redeem" → `account/redeem`
      - "Sign out of this computer" → `account/signout`
    - A sync status line is reserved: render `account.sync?.text` when present. Plan C fills it in.
  - `SignInCard()`
    - the signed-out form above plus the heading `"Sign in to start your 14-day trial"`
    - used in `LibrarySetup` when `account.enabled && !account.entitlement?.entitled`
    - while it shows, the setup choices are visibly disabled and carry the note `"Sign in first. Your library stays on this computer."`
- Produces (`src/settings.jsx`): an `["Account", UserRound]` tab, listed first, only when `account.enabled`. The initial section comes from `openSettings(section)`, defaulting to `"Appearance"`.

- [ ] **Step 1: Write the failing tests** in `test/account-text.test.mjs`, using locale `"en-GB"` and `now = Date.UTC(2027,0,10)`:
  - `planText trial` → `until = now + 9*DAY` gives `"Trial — 9 days left"`; `now + 3600e3` gives `"Trial — last day"`
  - `planText active` → `renews = Date.UTC(2027,1,12)` gives `"Renews on 12 Feb"`
  - `planText grace` → `until = Date.UTC(2027,2,3)` gives `"Payment retrying — Svara keeps working until 3 Mar"`
  - `planBar` covers the cases:
    - disabled → null
    - signedOut → action `"signin"`
    - lapsed → `"renew"`
    - offline → `"connect"`
    - active → null
    - trial with 2 days left → tone `"info"`
    - entitled, `offline:true`, `offlineUntil = now + 2*3600e3` → tone `"warn"`, action `"connect"`
- [ ] **Step 2: Run to fail**
  - Run: `$HOME/.local/bin/node --test test/account-text.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement** `src/account.mjs`, `src/account.jsx` and the modifications. Build with `$HOME/.local/bin/node build.mjs`. The build must succeed with no esbuild warnings.
- [ ] **Step 4: Write the Playwright script `test/account-ui.mjs`**, following the `test/basket-ui.mjs` structure:
  - start `createCloud().serve()`
  - spawn the server with the `SVARA_*` env and a fixture library (`setupPending=false`)
  - open the page and assert:
    1. the plan bar shows `"Svara is read-only. Sign in to play and edit."`
    2. clicking its button opens Settings with the Account tab pressed
    3. fill the email, click "Send code", fill `cloud.lastCode(email)`, click "Sign in" → the tab shows `/^Trial — \d+ days left$/`
    4. close Settings → the plan bar is gone
    5. no `pageerror` events
  - Run it: `$HOME/.local/bin/node --import file:///D:/misc/tools/pw/edge.mjs test/account-ui.mjs`
    - This preload makes Playwright use the installed Edge on this machine.
    - Exits 0. Loopback resets on this machine can make it flaky; rerun up to 3 times before treating a failure as real.
- [ ] **Step 5: Run unit tests and the existing UI scripts that cover playback and settings**
  - Run: `$HOME/.local/bin/node --test test/account-text.test.mjs`
  - Run: `$HOME/.local/bin/node --import file:///D:/misc/tools/pw/edge.mjs test/flow-ui.mjs`
  - Expected: both pass, which shows nothing changed with no cloud configured.
- [ ] **Step 6: Commit**
  - `git add src/account.mjs src/account.jsx src/common.jsx src/app.jsx src/settings.jsx src/library-setup.jsx <css file> package.json test/account-text.test.mjs test/account-ui.mjs`
  - `git commit -m "feat(app): account settings, plan bar and read-only playback"`

### Task 4: Account mode in desktop packaging, and CI on release branches

**Files:**
- Modify: `desktop/stage.mjs`, `.github/workflows/pilot.yml`
- Test: `test/stage-account.test.mjs`

**Interfaces:**
- Produces (`desktop/stage.mjs`). When `process.env.SVARA_CLOUD_URL` is set:
  - It must match `^https://[a-z0-9.-]+$` or `^http://127\.0\.0\.1:\d+$`. `SVARA_SITE_URL` must match `^https://[a-z0-9.-]+$` or `^http://127\.0\.0\.1:\d+$`. `SVARA_PASS_KEY` must be base64 of 32 bytes. Each failure throws an `Error` naming the variable.
  - `TRIAL_URL` set as well → `throw Error("Set TRIAL_URL or SVARA_CLOUD_URL, not both")`.
  - The esbuild call drops `inject`. Its `define` becomes `{"process.env.SVARA_CLOUD_URL": JSON.stringify(url), "process.env.SVARA_SITE_URL": JSON.stringify(site), "process.env.SVARA_PASS_KEY": JSON.stringify(key)}`. `TRIAL_URL` and `TRIAL_VERSION` are left out.
  - `dist/app.js` is copied into the staged `dist/`.
  - `index.html` is staged without the `/trial.js` script tag. The Aeonik preload link is still removed, and `app.css` still swaps in Outfit, exactly as now.
  - The existing trial mode is unchanged when `SVARA_CLOUD_URL` is unset.
- Produces (`.github/workflows/pilot.yml`): push branches become `[main, 'codex/pilot-*', 'release/*', '!codex/pilot-qa']`.

- [ ] **Step 1: Write the failing test** in `test/stage-account.test.mjs`, which runs `process.execPath desktop/stage.mjs <tmp>` with env. It needs `dist/` built: call `node build.mjs` first if `dist/app.js` is missing.
  - `stage: account mode`
    - env `SVARA_CLOUD_URL=https://cloud.svara.test`, `SVARA_SITE_URL=https://svara.test`, and `SVARA_PASS_KEY` = base64 of 32 zero bytes
    - exit 0
    - `<tmp>/server/main.mjs` contains `https://cloud.svara.test` and does not contain `/trial.js`
    - `<tmp>/dist/app.js` exists
    - `<tmp>/dist/index.html` has no `trial.js`
  - `stage: both modes rejected` → `TRIAL_URL` and `SVARA_CLOUD_URL` together → non-zero exit, and stderr includes `"not both"`
  - `stage: bad key rejected` → `SVARA_PASS_KEY=abc` → non-zero exit, and stderr includes `SVARA_PASS_KEY`
- [ ] **Step 2: Run to fail**
  - Run: `$HOME/.local/bin/node --test test/stage-account.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to pass**
  - Run: `$HOME/.local/bin/node --test test/stage-account.test.mjs test/trial-gate.test.mjs`
  - Expected: PASS. The trial mode is unaffected.
- [ ] **Step 5: Commit**
  - `git add desktop/stage.mjs .github/workflows/pilot.yml test/stage-account.test.mjs`
  - `git commit -m "build: account mode for desktop packages; CI on release branches"`
