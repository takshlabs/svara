import { randomUUID } from "node:crypto";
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
} from "node:fs";
import { verifyPass } from "./pass.mjs";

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
      enabled: Boolean(cloud && passKey),
      offline: false,
    });
    if (this.enabled) {
      this.file = join(dir, "account.json");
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
    this.device = (typeof d?.device === "string" && d.device) || randomUUID();
    this.token = d?.token;
    this.user = d?.user;
    this.pass = d?.pass;
    this.lastClock = this.savedClock = Number.isFinite(d?.lastClock)
      ? d.lastClock
      : this.now();
    if (!d?.device) this.save();
  }
  save() {
    const { device, token, user, pass, lastClock } = this;
    const tmp = this.file + "." + randomUUID();
    const fd = openSync(tmp, "wx", 0o600);
    try {
      try {
        writeFileSync(
          fd,
          JSON.stringify({ device, token, user, pass, lastClock }),
        );
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, this.file);
      this.savedClock = lastClock;
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  status() {
    const denied = { state: "signedOut", entitled: false };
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
    if (now < this.lastClock - 3600e3 || now < p.issued - 3600e3)
      return { ...denied, state: "clock" };
    this.lastClock = Math.max(now, this.lastClock);
    if (now - this.savedClock >= 600e3) {
      try {
        this.save();
      } catch {
        return { ...denied, state: "clock" };
      }
    }
    const { state, until, offlineUntil, renews, trialEnd, email } = p;
    const expired = now >= offlineUntil;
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
    this.token = token;
    this.user = user;
    this.pass = undefined;
    this.save();
    return this.refresh();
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
      this.pass = pass;
      this.lastClock = Math.max(this.now(), payload.issued);
      this.offline = false;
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
    this.token = this.user = this.pass = undefined;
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
  }
}
