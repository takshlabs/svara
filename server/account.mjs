import { randomUUID, randomBytes, createHmac } from "node:crypto";
import { spawn } from "node:child_process";
import { hostname as host } from "node:os";
import { join } from "node:path";
import {
  readFileSync,
  openSync,
  writeFileSync,
  closeSync,
  fsyncSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { verifyPass } from "./pass.mjs";
import { openVault } from "./vault.mjs";
import { startLoopback } from "./google.mjs";

const unreachable =
  "Srāva could not reach the internet. Check your connection and try again.";
function defaultLaunch(url) {
  const [cmd, ...args] =
    process.platform === "win32"
      ? ["rundll32.exe", "url.dll,FileProtocolHandler"]
      : [process.platform === "darwin" ? "/usr/bin/open" : "xdg-open"];
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, [...args, url], { detached: true, stdio: "ignore" });
    p.once("error", () =>
      reject(Error("Could not open your browser. Try again.")),
    );
    p.once("spawn", () => {
      p.unref();
      resolve();
    });
  });
}

// account.json holds non-secret state, sealed with an HMAC whose key lives in the vault. Editing the
// file, copying it to another library or deleting the seal forces one online check ("clock").
const fields = ["v", "device", "user", "pass", "lastClock", "usage", "persistent"];
function macOf(seal, d) {
  const data = Object.fromEntries(fields.map((k) => [k, d[k]]));
  return createHmac("sha256", Buffer.from(seal, "base64"))
    .update(JSON.stringify(data))
    .digest("base64");
}
const finite = (n) => Number.isFinite(n) && n >= 0;

export class Account {
  constructor({
    dir,
    cloud,
    site = cloud,
    terms,
    privacy,
    passKey,
    now = Date.now,
    fetch = globalThis.fetch,
    launch = defaultLaunch,
    hostname = host(),
    platform = process.platform,
    checkMs = 30000,
    vault,
    monotonic = () => performance.now(),
    libraryFile,
    googleClientId = process.env.SVARA_GOOGLE_CLIENT_ID,
    googleTimeoutMs = 300000,
    releaseSessions = false,
    nativeGoogleLaunch,
    nativeGoogleCancel,
    googleReturnUrl,
  }) {
    Object.assign(this, {
      cloud,
      site,
      terms,
      privacy,
      passKey,
      now,
      fetch,
      launch,
      hostname,
      platform,
      checkMs,
      monotonic,
      libraryFile,
      googleClientId,
      googleTimeoutMs,
      releaseSessions,
      nativeGoogleLaunch,
      nativeGoogleCancel,
      googleReturnUrl,
      enabled: Boolean(cloud && passKey),
      offline: false,
      usage: 0,
      persistent: false,
    });
    if (this.enabled) {
      this.vault = vault || openVault({ dir });
      this.file = join(dir, "account.json");
      this.lastTick = monotonic();
      this.load();
    }
  }
  load() {
    let d;
    try {
      d = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (e) {
      if (e.code && e.code !== "ENOENT") throw e;
    }
    if (d !== undefined && (typeof d !== "object" || !d)) d = {};
    const vault = this.vault;
    this.persistent = vault.available && d?.persistent !== false;
    this.device = (typeof d?.device === "string" && d.device) || randomUUID();
    this.user = d?.user;
    this.pass = d?.pass;
    this.lastClock = this.savedClock = Number.isFinite(d?.lastClock)
      ? d.lastClock
      : this.now();
    this.usage = this.savedUsage = finite(d?.usage) ? d.usage : 0;
    this.seal = vault.get("seal") || undefined;
    this.unsealed = false;
    const fileToken = (typeof d?.token === "string" && d.token) || undefined;
    if (this.releaseSessions && d?.v === 3) {
      this.refreshToken = this.persistent ? vault.get("refresh") || undefined : undefined;
      this.token = this.persistent && !this.refreshToken ? vault.get("token") || undefined : undefined;
      this.pass = this.persistent ? vault.get("pass") || undefined : undefined;
      if (this.pass?.startsWith("{")) {
        try { this.pass = JSON.parse(this.pass); } catch { this.pass = undefined; }
      }
      this.unsealed = !this.seal || d.mac !== macOf(this.seal, d);
    } else if (d?.v === 2) {
      this.token = (this.persistent && vault.get("token")) || undefined;
      this.unsealed = !this.seal || d.mac !== macOf(this.seal, d);
      if (this.releaseSessions) {
        this.storePass(this.pass);
        this.save();
      }
    } else if (d && (d.v !== undefined || this.seal)) {
      // A version 1 file next to an existing seal is a downgrade, not a migration.
      this.storeToken(fileToken || vault.get("token") || undefined);
      this.unsealed = true;
      this.save();
    } else {
      // First start, or a 0.8.0/0.8.1 file: move the token into the vault and seal the file.
      this.storeToken(fileToken);
      this.newSeal();
      if (this.releaseSessions) this.storePass(this.pass);
      this.save();
    }
  }
  newSeal() {
    this.seal = randomBytes(32).toString("base64");
    this.unsealed = false;
    try {
      this.vault.set("seal", this.seal);
    } catch {}
  }
  // The token stays in memory only when the session is not persistent or the vault is unusable.
  storeToken(token) {
    this.token = token;
    if (token && this.persistent) {
      try {
        this.vault.set("token", token);
        return;
      } catch {
        this.persistent = false;
      }
    }
    this.vault.delete("token");
  }
  get signedIn() {
    return Boolean(this.token || this.refreshToken);
  }
  storePass(pass) {
    this.pass = pass;
    if (this.releaseSessions && pass && this.persistent) {
      try {
        this.vault.set("pass", typeof pass === "string" ? pass : JSON.stringify(pass));
      } catch {
        this.setPersistent(false);
      }
    } else if (this.releaseSessions) {
      this.vault.delete("pass");
    }
  }
  save() {
    const { device, user, pass, lastClock, usage, persistent } = this;
    const data = this.releaseSessions
      ? { v: 3, device, user, lastClock, usage, persistent }
      : { v: 2, device, user, pass, lastClock, usage, persistent };
    if (this.seal && !this.unsealed) data.mac = macOf(this.seal, data);
    const tmp = this.file + "." + randomUUID();
    const fd = openSync(tmp, "wx", 0o600);
    try {
      try {
        writeFileSync(fd, JSON.stringify(data));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, this.file);
      this.savedClock = lastClock;
      this.savedUsage = usage;
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  // App running time since the pass was issued. A gap (sleep, a paused process) counts at most two
  // check intervals, and moving the wall clock back does not stop it.
  tick() {
    const t = this.monotonic(),
      delta = t - this.lastTick;
    this.lastTick = t;
    if (delta > 0) this.usage += Math.min(delta, 2 * this.checkMs);
  }
  libraryTime() {
    try {
      return this.libraryFile ? statSync(this.libraryFile).mtimeMs : 0;
    } catch {
      return 0;
    }
  }
  status() {
    const denied = { state: "signedOut", entitled: false };
    this.tick();
    if (!this.signedIn || !this.pass) return denied;
    const p = verifyPass(this.passKey, this.pass);
    if (
      !p ||
      p.device !== this.device ||
      p.user !== this.user?.id ||
      !Number.isFinite(p.offlineUntil)
    )
      return denied;
    const now = this.now();
    if (
      this.unsealed ||
      now < this.lastClock - 3600e3 ||
      now < p.issued - 3600e3 ||
      this.libraryTime() > now + 3600e3
    )
      return { ...denied, state: "clock" };
    this.lastClock = Math.max(now, this.lastClock);
    if (
      now - this.savedClock >= 600e3 ||
      this.usage - this.savedUsage >= 60e3
    ) {
      try {
        this.save();
      } catch {
        return { ...denied, state: "clock" };
      }
    }
    const { state, until, offlineUntil, renews, trialEnd, email, plan, status } = p;
    const expired = Math.max(now, p.issued + this.usage) >= offlineUntil;
    return {
      state: expired && p.entitled ? "offline" : state,
      entitled: p.entitled === true && !expired,
      until,
      offlineUntil,
      renews,
      plan,
      subscription: status,
      features: !expired && p.entitled ? (p.entitlements ?? ["cloudSync"]) : [],
      trialEnd,
      email,
    };
  }
  entitled() {
    return !this.enabled || this.status().entitled;
  }
  blockedMessage() {
    switch (this.status().state) {
      case "signedOut":
        return "Sign in to Srāva to play and edit.";
      case "lapsed":
        return "Your Srāva plan has ended. Renew to play and edit.";
      default:
        return "Connect to the internet to keep using Srāva.";
    }
  }
  async request(method, path, body) {
    if (this.releaseSessions && this.signedIn) await this.ensureAccess();
    return this.send(method, path, body);
  }
  async send(method, path, body, token = this.token, acceptUnauthorized = false) {
    let response, json;
    try {
      response = await this.fetch(this.cloud + path, {
        method,
        headers: {
          "X-Svara": "1",
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      json = await response.json();
    } catch {
      if (response?.status !== 401) throw Error(unreachable);
    }
    if (!acceptUnauthorized && token !== this.token) throw Error("The account changed. Try again.");
    if (response.status === 401 && token && !acceptUnauthorized) this.signOutLocal();
    return { status: response.status, json };
  }
  ensureAccess() {
    if (this.token && this.expiresAt > this.now() + 30_000) return;
    this.accessRefresh ??= this.rotateAccess().finally(() => { this.accessRefresh = null; });
    return this.accessRefresh;
  }
  async rotateAccess() {
    const { refreshToken, token } = this;
    const rotating = Boolean(refreshToken);
    const result = await this.send("POST", rotating ? "/api/auth/refresh" : "/api/auth/upgrade",
      rotating ? { refreshToken } : {}, rotating ? null : token, true);
    if (refreshToken !== this.refreshToken || token !== this.token)
      throw Error("The account changed. Try again.");
    if (result.status === 401) this.signOutLocal();
    if (result.status !== 200 || !result.json?.refreshToken)
      throw Object.assign(Error(result.json?.error ?? unreachable), { status: result.status });
    this.acceptTokens(result.json);
  }
  acceptTokens({ token, refreshToken, expiresAt }) {
    this.token = token;
    this.refreshToken = refreshToken;
    this.expiresAt = expiresAt;
    if (!this.releaseSessions || !refreshToken) {
      this.storeToken(token);
      return;
    }
    if (this.persistent) {
      try { this.vault.set("refresh", refreshToken); }
      catch { this.setPersistent(false); }
    }
    this.vault.delete("token");
  }
  setPersistent(enabled) {
    this.persistent = enabled === true && this.vault.available;
    if (this.persistent) {
      try {
        if (this.refreshToken) this.vault.set("refresh", this.refreshToken);
        if (this.pass) this.vault.set("pass", typeof this.pass === "string" ? this.pass : JSON.stringify(this.pass));
      } catch { this.persistent = false; }
    }
    if (!this.persistent) {
      this.vault.delete("refresh");
      this.vault.delete("pass");
      this.vault.delete("token");
    }
    this.save();
  }
  async post(path, body = {}) {
    const { status, json } = await this.request("POST", "/api/" + path, body);
    if (status !== 200)
      throw Object.assign(Error(json?.error || "Sign in again."), { status });
    return json;
  }
  start(email, purpose = "signin") {
    return this.post("auth/start", { email, purpose });
  }
  // Every sign-in route answers {token, user}; the session is stored, then a pass is fetched.
  async session(path, body, persistent = true) {
    persistent = persistent !== false;
    const reply = await this.post(path, {
      ...body,
      device: this.device,
      name: this.hostname,
      platform: this.platform,
      persistent: persistent && this.vault.available,
      ...(this.releaseSessions && { sessionVersion: 2 }),
    });
    const { token, user } = reply;
    if (!token || !user?.id) throw Error("Could not sign in. Try again.");
    this.storeSession(reply, user, persistent);
    return this.refresh();
  }
  verify(email, code, persistent) {
    return this.session("auth/verify", { email, code }, persistent);
  }
  signIn(email, password, persistent) {
    return this.session("auth/password", { email, password }, persistent);
  }
  signUpStart(email) {
    return this.start(email, "signup");
  }
  signUpFinish(email, code, password, persistent) {
    return this.session("auth/verify", { email, code, password }, persistent);
  }
  resetStart(email) {
    return this.start(email, "reset");
  }
  resetFinish(email, code, password, persistent) {
    return this.session("auth/verify", { email, code, password }, persistent);
  }
  async google(persistent, link = false) {
    this.cancelGoogle();
    const flow = (this.googleFlow = startLoopback({
      clientId: this.googleClientId,
      launch: this.launch,
      timeoutMs: this.googleTimeoutMs,
      nativeLaunch: this.nativeGoogleLaunch,
      cancelNative: this.nativeGoogleCancel,
      returnUrl: this.googleReturnUrl,
      prepare: async (flow) => (await this.post("auth/oauth/google/start", { ...flow, link })).nonce,
    }));
    try {
      const { code } = await flow.result;
      const body = { code, state: flow.state, verifier: flow.verifier, redirectUri: flow.redirectUri, link };
      const path = "auth/oauth/google/exchange";
      return link ? await this.post(path, body) : await this.session(path, body, persistent);
    } finally {
      if (this.googleFlow === flow) this.googleFlow = null;
    }
  }
  reopenGoogle() {
    return this.googleFlow?.reopen();
  }
  cancelGoogle() {
    this.googleFlow?.cancel();
    this.googleFlow = null;
  }
  // Google is offered only when this build has a client id and the cloud has its secret.
  // `online` tells the start screen whether the account service answers; failures are not cached.
  async config() {
    const vault = Boolean(this.vault?.available);
    const now = this.now();
    if (!this.googleConfig || now - this.googleConfig.at > 600e3) {
      try {
        const response = await this.fetch(this.cloud + "/api/auth/config", {
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        });
        const json = await response.json();
        this.googleConfig = { at: now, google: response.ok && json?.google === true };
      } catch {
        this.googleConfig = undefined;
        return { google: false, vault, online: false };
      }
    }
    return { google: Boolean(this.googleClientId) && this.googleConfig.google, vault, online: true };
  }
  // A session the user chose not to keep ends when Srāva quits.
  async shutdown() {
    this.cancelGoogle();
    if (!this.enabled || this.persistent || !this.signedIn) return;
    const signout = this.post("auth/signout").catch(() => {});
    await Promise.race([signout, new Promise((r) => setTimeout(r, 2000).unref())]);
    this.signOutLocal();
  }
  // persistent=false (or no usable vault) keeps the token in memory only.
  storeSession(reply, user, persistent = true) {
    this.persistent = this.vault.available && persistent;
    this.user = user;
    this.storePass(undefined);
    this.usage = 0;
    this.acceptTokens(typeof reply === "string" ? { token: reply } : reply);
    this.save();
  }
  refresh() {
    if (this.passRefresh && this.passRefresh.user === this.user) return this.passRefresh.result;
    const job = { user: this.user, result: this.refreshPass().finally(() => {
      if (this.passRefresh === job) this.passRefresh = null;
    }) };
    this.passRefresh = job;
    return job.result;
  }
  async refreshPass() {
    if (!this.signedIn) return this.status();
    const user = this.user;
    try {
      const { pass } = await this.post("pass", this.releaseSessions ? { format: "jws" } : {});
      if (this.user !== user) return this.status();
      const payload = verifyPass(this.passKey, pass);
      if (
        !payload ||
        payload.device !== this.device ||
        payload.user !== this.user?.id
      )
        throw Error("Invalid pass");
      const now = this.now();
      this.storePass(pass);
      this.lastClock = Math.max(now, payload.issued);
      this.usage = 0;
      this.offline = false;
      // A verified pass proves the state is current: seal it again and clear the clock lock.
      if (this.unsealed || !this.seal) this.newSeal();
      if (now >= payload.issued - 3600e3 && this.libraryTime() > now + 3600e3)
        try {
          utimesSync(this.libraryFile, new Date(now), new Date(now));
        } catch {}
      this.save();
    } catch (e) {
      if (this.user === user) {
        if (e.status && e.status < 500) throw e;
        this.offline = true;
      }
    }
    this.check?.();
    return this.status();
  }
  signOutLocal() {
    this.user = undefined;
    this.storePass(undefined);
    this.storeToken(undefined);
    this.refreshToken = this.expiresAt = undefined;
    this.vault.delete("refresh");
    this.usage = 0;
    this.offline = false;
    this.save();
    this.check?.();
  }
  async signOut() {
    const user = this.user;
    try {
      if (this.signedIn) await this.post("auth/signout");
    } catch {}
    if (user === this.user) this.signOutLocal();
  }
  async redeem(code) {
    await this.post("redeem", { code });
    return this.refresh();
  }
  async cloudData(method, path, body) {
    const { status, json } = await this.request(method, path, body);
    if (status !== 200) throw Object.assign(Error(json?.error || "Sign in again."), { status });
    return json;
  }
  async profile(changes) {
    const user = this.user;
    const reply = changes
      ? await this.cloudData("PATCH", "/api/me", changes)
      : await this.cloudData("GET", "/api/me/profile");
    if (this.user === user && reply.profile?.id === user?.id) {
      this.user = { ...user, ...reply.profile };
      this.save();
    }
    return reply;
  }
  async openBilling(command, info) {
    const { url } = await this.post("billing/" + command, info);
    try {
      const target = new URL(url);
      const ownCheckout = command === "create-subscription" && target.origin === this.cloud &&
        /^\/billing\/checkout\/[\w-]{43}$/.test(target.pathname) && !target.search && !target.hash;
      const razorpay = ["rzp.io", "rzp.link", "razorpay.com"].includes(target.hostname) || target.hostname.endsWith(".razorpay.com");
      if (target.protocol !== "https:" || target.port || target.username || target.password || (!razorpay && !ownCheckout))
        throw Error("Unrecognized payment provider");
    } catch {
      throw Error("Srāva could not open this payment link.");
    }
    await this.launch(url);
  }
  async billingAction(action, planId) {
    if (!["pause", "resume", "cancel", "change-plan"].includes(action))
      throw Error("Select a subscription action.");
    const data = await this.post("billing/subscription/" + action, { planId });
    await this.refresh();
    return data;
  }
  open(page) {
    const pages = {
      account: "/account",
      pricing: "/pricing",
      devices: "/account#devices",
      terms: this.terms ?? this.site + "/terms",
      privacy: this.privacy ?? this.site + "/privacy",
    };
    if (!Object.hasOwn(pages, page)) throw Error("Unknown page");
    return this.launch(new URL(pages[page], this.site).href);
  }
  startTimers(onChange) {
    this.stopTimers();
    if (!this.enabled) return;
    let last = this.entitled();
    this.check = () => {
      const next = this.entitled();
      if (next !== last) {
        last = next;
        onChange(next);
      }
    };
    const refresh = () => this.refresh().catch(() => this.check?.());
    this.checkTimer = setInterval(() => {
      this.check?.();
      if (this.offline && this.signedIn) void refresh();
    }, this.checkMs).unref();
    this.refreshTimer = setInterval(refresh, 6 * 3600e3).unref();
    void refresh();
  }
  stopTimers() {
    clearInterval(this.checkTimer);
    clearInterval(this.refreshTimer);
    this.check = null;
    if (this.enabled && this.usage !== this.savedUsage)
      try {
        this.save();
      } catch {}
  }
}
