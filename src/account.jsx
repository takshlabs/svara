import { useState, useEffect } from "react";
import { useApp, api, Button } from "./common";
import { planBar, planText } from "./account.mjs";
import "./account.css";
export function PlanBar() {
  const { account, openSettings } = useApp(),
    bar = planBar(account);
  if (!bar) return null;
  return (
    <div className={"planbar " + bar.tone} role="status">
      {bar.text}
      <Button onClick={() => openSettings("Account")}>
        {
          {
            signin: "Sign in",
            connect: "Check connection",
            renew: "Manage plan",
          }[bar.action]
        }
      </Button>
    </div>
  );
}
export function AccountSettings() {
  const { account: a, setAccount, reloadLibrary } = useApp();
  const [email, address] = useState(""),
    [code, enter] = useState(""),
    [sent, stage] = useState(false),
    [wait, count] = useState(0),
    [busy, lock] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    if (wait) {
      const t = setTimeout(() => count(wait - 1), 1000);
      return () => clearTimeout(t);
    }
  }, [wait]);
  async function run(action, page) {
    if (busy) return;
    lock(true);
    fail("");
    try {
      const result = await api("account/" + action, { email, code, page });
      setAccount(result);
      if (action === "start") {
        stage(true);
        count(60);
      }
      if (action === "sync") await reloadLibrary();
      enter("");
      if (action === "signout") {
        stage(false);
        address("");
      }
    } catch (e) {
      fail(e.message);
    } finally {
      lock(false);
    }
  }
  const button = (text, action, page) => (
    <Button disabled={busy} onClick={() => run(action, page)}>
      {text}
    </Button>
  );
  return (
    <div className="account-panel">
      {a.signedIn ? (
        <>
          <strong>{a.email}</strong>
          <p>{planText(a.entitlement)}</p>
          <div>
            {button("Manage plan", "open", "account")}
            {button("Devices", "open", "devices")}
            {button("Check now", "refresh")}
          </div>
          <h3>Library sync</h3>
          <p role="status">
            {a.sync?.text}{" "}
            {a.sync?.last && new Date(a.sync.last).toLocaleString()}
          </p>
          <div>{button("Sync now", "sync")}</div>
          <label>
            Access code
            <input value={code} onChange={(e) => enter(e.target.value)} />
          </label>
          <div>
            {button("Redeem", "redeem")}
            {button("Sign out of this computer", "signout")}
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(sent ? "verify" : "start");
          }}
        >
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              required
              readOnly={sent}
              value={email}
              onChange={(e) => address(e.target.value)}
            />
          </label>
          {sent && (
            <label>
              Six-digit code
              <input
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => enter(e.target.value.replace(/\D/g, ""))}
              />
            </label>
          )}
          <div>
            <Button type="submit" className="primary" disabled={busy}>
              {sent ? "Sign in" : "Send code"}
            </Button>
            {sent && (
              <>
                <Button
                  disabled={busy || wait > 0}
                  onClick={() => run("start")}
                >
                  Send a new code{wait ? " (" + wait + ")" : ""}
                </Button>
                <Button
                  onClick={() => {
                    stage(false);
                    enter("");
                  }}
                >
                  Change email
                </Button>
              </>
            )}
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function SignInCard() {
  const { account } = useApp();
  return (
    <div className="signin-card">
      <h2>
        {account.signedIn
          ? "Check your plan"
          : "Sign in to start your 14-day trial"}
      </h2>
      <AccountSettings />
      <p>Your library stays on this computer. Srāva syncs metadata only.</p>
    </div>
  );
}
