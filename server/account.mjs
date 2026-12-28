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

const unreachable =
  "Svara could not reach Svara Cloud. Check your connection and try again.";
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
  }) {
    Object.assign(this, {
      cloud,
      site,
      passKey,
      now,
      fetch,
      launch,
      hostname,
      platform,
      checkMs,
      monotonic,
      libraryFile,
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
    if (d?.v === 2) {
      this.token = (this.persistent && vault.get("token")) || undefined;
      this.unsealed = !this.seal || d.mac !== macOf(this.seal, d);
    } else if (d && (d.v !== undefined || this.seal)) {
      // A version 1 file next to an existing seal is a downgrade, not a migration.
      this.storeToken(fileToken || vault.get("token") || undefined);
      this.unsealed = true;
      this.save();
    } else {
      // First start, or a 0.8.0/0.8.1 file: move the token into the vault and seal the file.
      this.storeToken(fileToken);
      this.newSeal();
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
  save() {
    const { device, user, pass, lastClock, usage, persistent } = this;
    const data = { v: 2, device, user, pass, lastClock, usage, persistent };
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
    if (!this.token || !this.pass) return denied;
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
    const { state, until, offlineUntil, renews, trialEnd, email } = p;
    const expired = Math.max(now, p.issued + this.usage) >= offlineUntil;
    return {
      state: expired && p.entitled ? "offline" : state,
      entitled: p.entitled === true && !expired,
      until,
      offlineUntil,
      renews,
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
        return "Sign in to Svara to play and edit.";
      case "lapsed":
        return "Your Svara plan has ended. Renew to play and edit.";
      default:
        return "Connect to the internet to keep using Svara.";
    }
  }
  async request(method, path, body) {
    const token = this.token;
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
    if (token !== this.token) throw Error("The account changed. Try again.");
    if (response.status === 401 && token) this.signOutLocal();
    return { status: response.status, json };
  }
  async post(path, body = {}) {
    const { status, json } = await this.request("POST", "/api/" + path, body);
    if (status !== 200)
      throw Object.assign(Error(json?.error || "Sign in again."), { status });
    return json;
  }
  start(email) {
    return this.post("auth/start", { email });
  }
  async verify(email, code) {
    const { token, user } = await this.post("auth/verify", {
      email,
      code,
      device: this.device,
      name: this.hostname,
      platform: this.platform,
    });
    if (!token || !user?.id) throw Error("Could not sign in. Try again.");
    this.storeSession(token, user);
    return this.refresh();
  }
  // persistent=false (or no usable vault) keeps the token in memory only.
  storeSession(token, user, persistent = true) {
    this.persistent = this.vault.available && persistent;
    this.user = user;
    this.pass = undefined;
    this.usage = 0;
    this.storeToken(token);
    this.save();
  }
  async refresh() {
    if (!this.token) return this.status();
    const token = this.token;
    try {
      const { pass } = await this.post("pass");
      if (this.token !== token) return this.status();
      const payload = verifyPass(this.passKey, pass);
      if (
        !payload ||
        payload.device !== this.device ||
        payload.user !== this.user?.id
      )
        throw Error("Invalid pass");
      const now = this.now();
      this.pass = pass;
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
      if (this.token === token) {
        if (e.status && e.status < 500) throw e;
        this.offline = true;
      }
    }
    this.check?.();
    return this.status();
  }
  signOutLocal() {
    this.user = this.pass = undefined;
    this.storeToken(undefined);
    this.usage = 0;
    this.offline = false;
    this.save();
    this.check?.();
  }
  async signOut() {
    const token = this.token;
    try {
      if (token) await this.post("auth/signout");
    } catch {}
    if (token === this.token) this.signOutLocal();
  }
  async redeem(code) {
    await this.post("redeem", { code });
    return this.refresh();
  }
  open(page) {
    const pages = {
      account: "/account",
      pricing: "/pricing",
      devices: "/account#devices",
    };
    if (!Object.hasOwn(pages, page)) throw Error("Unknown page");
    return this.launch(this.site + pages[page]);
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
    this.checkTimer = setInterval(this.check, this.checkMs).unref();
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
