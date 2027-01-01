import { useEffect, useRef, useState } from "react";
import { UserRound } from "lucide-react";
import { useApp, api, Button } from "./common";
import { planBadge, planBar, planText } from "./account.mjs";
import "./account.css";

const presets = ["ice", "mint", "orchid", "cue"];
const date = value => value ? new Date(value).toLocaleDateString() : "—";
const money = amount => amount == null ? "—" : new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2,
}).format(amount / 100);

export function useEntitlements() {
  const { account } = useApp();
  return { can: feature => account.entitlement?.features?.includes(feature) === true };
}

export function Avatar({ account }) {
  const { profile } = account;
  const name = profile?.displayName?.trim() || account.email;
  const initials = name?.match(/[^\s@.]+/g)?.slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  return (
    <span aria-hidden="true" className="account-avatar" data-preset={profile?.avatar ?? "ice"}>
      {initials || <UserRound size={16} />}
    </span>
  );
}

export function PlanBar() {
  const { account, openSettings } = useApp();
  const bar = planBar(account);
  if (!bar) return null;
  return (
    <div className={"planbar " + bar.tone} role="status">
      {bar.text}
      <Button onClick={() => openSettings("Account", "billing")}>
        {bar.action === "connect" ? "Check connection" : "Manage plan"}
      </Button>
    </div>
  );
}

export function UserButton() {
  const { account, openSettings, showWelcome, setAccount, notify } = useApp();
  const container = useRef(null);
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const label = planBadge(account.entitlement);
  useEffect(() => {
    if (!open) return;
    function dismiss(event) {
      if (event.type === "keydown" && event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      } else if (event.type === "pointerdown" && !container.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, [open]);
  function choose(section, tab) {
    setOpen(false);
    openSettings(section, tab);
  }
  async function signOut() {
    setBusy(true);
    try {
      setAccount(await api("account/signout"));
      showWelcome();
    } catch (error) { notify(error.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="account-control" ref={container} data-no-drag>
      <button ref={trigger} className="account-trigger" type="button"
        aria-expanded={open} aria-label="User account"
        onClick={() => { setOpen(!open); setConfirm(false); }}>
        <Avatar account={account} />
        <i className="account-dot" data-state={account.offline ? "offline" : label} />
      </button>
      {open && (
        <section className="account-popover" aria-label="User account actions">
          {account.signedIn ? (
            <>
              <header>
                <Avatar account={account} />
                <div><strong>{account.profile?.displayName || account.email}</strong>
                  {account.profile?.displayName && <small>{account.email}</small>}
                  <small>{account.offline ? "Offline" : (account.sync?.text || "Online")}</small>
                </div>
                <span className="account-badge">{label}</span>
              </header>
              <button type="button" onClick={() => choose("Account", "profile")}>Account &amp; Profile</button>
              <button type="button" onClick={() => choose("Account", "billing")}>Subscription &amp; Billing</button>
            </>
          ) : <button type="button" onClick={() => { setOpen(false); showWelcome(); }}>Sign in</button>}
          <button type="button" onClick={() => choose("Shortcuts")}>Keyboard Shortcuts</button>
          <button type="button" onClick={() => choose("Appearance")}>Preferences / Theme</button>
          <button type="button" onClick={() => { setOpen(false); notify("Update checks are unavailable in this build."); }}>Check for Updates</button>
          {account.signedIn && (confirm ? (
            <div className="account-confirm">
              <p>Sign out of this computer? Your local library stays on this computer.</p>
              <Button onClick={() => setConfirm(false)} disabled={busy}>Cancel</Button>
              <Button onClick={signOut} disabled={busy}>Confirm sign out</Button>
            </div>
          ) : <button type="button" onClick={() => setConfirm(true)}>Sign out</button>)}
        </section>
      )}
    </div>
  );
}

function ProfileSettings({ run, account, refreshAccount, setAccount, showWelcome, busy }) {
  const [profile, setProfile] = useState(account.profile);
  const [devices, setDevices] = useState([]);
  const [displayName, setName] = useState(account.profile?.displayName || "");
  const [avatar, setAvatar] = useState(account.profile?.avatar ?? null);
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [code, setCode] = useState("");
  const [deleteEmail, setDeleteEmail] = useState("");
  const [deleteCode, setDeleteCode] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [challenge, setChallenge] = useState("");
  const [linking, setLinking] = useState(false);

  useEffect(() => {
    let mounted = true;
    if (!account.offline) void run(async () => {
      const [p, d] = await Promise.all([api("account/profile"), api("account/devices")]);
      if (!mounted) return;
      setProfile(p.profile);
      setName(p.profile.displayName || "");
      setAvatar(p.profile.avatar ?? null);
      setDevices(d.devices);
    });
    return () => { mounted = false; };
  }, [account.offline]);

  const challengeFor = purpose => run(async () => {
    await api("account/challenge", { purpose });
    setChallenge(purpose);
  });
  const linkGoogle = () => run(async () => {
    setLinking(true);
    try {
      const result = await api("account/google/link");
      setProfile(result.profile);
      await refreshAccount();
    } finally { setLinking(false); }
  });

  return (
    <>
      <form className="account-section" onSubmit={event => {
        event.preventDefault();
        void run(async () => {
          const result = await api("account/profile/save", { displayName, avatar });
          setProfile(result.profile);
          await refreshAccount();
        });
      }}>
        <h3>Profile</h3>
        <p>{account.email} {profile?.emailVerified && <span className="account-badge">Verified</span>}</p>
        <div className="account-fields">
          <label>Display name<input value={displayName} onChange={event => setName(event.target.value)} maxLength={80} autoComplete="nickname" /></label>
          <label>Avatar color<select value={avatar ?? ""} onChange={event => setAvatar(event.target.value || null)}>
            <option value="">Default</option>
            {presets.map(preset => <option key={preset} value={preset}>{preset[0].toUpperCase() + preset.slice(1)}</option>)}
          </select></label>
        </div>
        <Button type="submit" disabled={busy || account.offline}>Save profile</Button>
      </form>
      <form className="account-section" onSubmit={event => {
        event.preventDefault();
        void run(async () => {
          const result = await (profile?.password
            ? api("account/password/change", { password, currentPassword })
            : api("account/password/set", { password, code }));
          setProfile(result.profile);
          setPassword("");
          setCurrentPassword("");
          setCode("");
          setChallenge("");
          setDevices((await api("account/devices")).devices);
        });
      }}>
        <h3>Sign-in methods</h3>
        <div className="account-row">
          <span>{profile?.google ? "Google linked" : "Google"}</span>
          {!profile?.google && <Button disabled={busy || account.offline} onClick={linkGoogle}>Link Google</Button>}
          {linking && <>
            <Button onClick={() => api("account/google/reopen")}>Reopen browser</Button>
            <Button onClick={() => api("account/google/cancel")}>Cancel</Button>
          </>}
        </div>
        <div className="account-fields">
          {profile?.password ? (
            <label>Current password<input required type="password" autoComplete="current-password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></label>
          ) : (
            <label>Email code<input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value)} /></label>
          )}
          <label>New password<input required type="password" minLength={10} maxLength={128} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /></label>
        </div>
        <div className="account-row">
          {!profile?.password && <Button disabled={busy || account.offline} onClick={() => challengeFor("set-password")}>Email a code</Button>}
          <Button type="submit" disabled={busy || account.offline || (!profile?.password && challenge !== "set-password")}>
            {profile?.password ? "Change password" : "Add password"}
          </Button>
        </div>
      </form>
      <section className="account-section">
        <h3>Active devices and sessions</h3>
        {devices.map(device => (
          <div className="account-row" key={device.id}>
            <span>{device.name || device.kind === "web" && "Browser" || "Computer"}</span>
            <small>{device.platform === "darwin" ? "macOS" : device.platform === "win32" ? "Windows" : device.platform}
              {device.current ? " · This device" : " · Last active " + date(device.lastSeen)}</small>
            {!device.current && <Button disabled={busy} onClick={() => run(async () => {
              setDevices((await api("account/devices/revoke", { id: device.id })).devices);
            })}>Revoke</Button>}
          </div>
        ))}
      </section>
      <section className="account-section account-danger">
        <h3>Delete account</h3>
        <p>This cancels your subscription and deletes your cloud data. Your local music stays on this computer.</p>
        {deleting ? (
          <form className="account-section" onSubmit={event => {
            event.preventDefault();
            void run(async () => {
              setAccount(await api("account/delete", { email: deleteEmail, code: deleteCode }));
              showWelcome();
            });
          }}>
            <div className="account-fields">
              <label>Type your email<input required type="email" value={deleteEmail} onChange={event => setDeleteEmail(event.target.value)} /></label>
              <label>Email code<input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={deleteCode} onChange={event => setDeleteCode(event.target.value)} /></label>
            </div>
            <div className="account-row">
              <Button disabled={busy || account.offline} onClick={() => challengeFor("delete")}>Email a code</Button>
              <Button disabled={busy || challenge !== "delete" || deleteEmail.trim().toLowerCase() !== account.email} type="submit">Delete account</Button>
              <Button onClick={() => setDeleting(false)}>Cancel</Button>
            </div>
          </form>
        ) : <Button disabled={busy || account.offline} onClick={() => setDeleting(true)}>Start account deletion</Button>}
      </section>
    </>
  );
}

function BillingSettings({ account, run, busy, refreshAccount }) {
  const [value, setValue] = useState(null);
  const [waiting, setWaiting] = useState(false);
  const refresh = async () => {
    const data = await api("account/billing/sync");
    setValue(data);
    if (data.subscription && data.subscription.status !== "created") setWaiting(false);
    await refreshAccount();
  };

  useEffect(() => {
    let mounted = true;
    if (!account.offline) void run(async () => {
      const info = await api("account/billing");
      if (mounted) {
        setValue(info);
        setWaiting(info.subscription?.status === "created");
      }
    });
    return () => { mounted = false; };
  }, [account.offline]);
  useEffect(() => {
    function focused() {
      if (!busy && waiting && !account.offline) void run(refresh);
    }
    window.addEventListener("focus", focused);
    window.addEventListener("srava:billing-return", focused);
    return () => {
      window.removeEventListener("focus", focused);
      window.removeEventListener("srava:billing-return", focused);
    };
  }, [busy, waiting, account.offline]);

  const sub = value?.subscription;
  const active = value?.plans.find(plan => plan.id === sub?.plan);
  const monthly = value?.plans.find(plan => plan.id === "monthly")?.amount;
  const action = (action, planId) => run(async () => {
    setValue(await api("account/billing/action", { action, planId }));
    await refreshAccount();
  });
  const launch = (path, data) => run(async () => {
    await api(path, data);
    setWaiting(true);
  });
  const open = sub && ["created", "authenticated", "active", "pending", "halted", "paused"].includes(sub.status);
  return (
    <>
      <section className="account-section">
        <div className="account-row">
          <h3>{active?.name ?? "Your plan"}</h3>
          <span className="account-badge">{planBadge(value?.entitlement ?? account.entitlement)}</span>
          {value?.mode === "test" && <span className="account-badge">TEST BILLING</span>}
        </div>
        <p>{planText(value?.entitlement ?? account.entitlement)}</p>
        {sub?.cancelAtPeriodEnd && <p>Ends on {date(sub.periodEnd)}.</p>}
        {sub?.nextPlan && <p>Switches to {value.plans.find(plan => plan.id === sub.nextPlan)?.name} at the end of this cycle.</p>}
        {sub?.status === "active" && !sub.cancelAtPeriodEnd && <p>Next charge {money(active?.amount)} incl. GST · {active?.period === "year" ? "Yearly" : "Monthly"}</p>}
        {sub?.status === "authenticated" && <p>Mandate approved. The first charge is pending.</p>}
        {sub?.status === "paused" && <p>Renewal paused.</p>}
        <div className="account-row">
          {["pending", "halted"].includes(sub?.status) && <Button disabled={busy || account.offline} onClick={() => launch("account/billing/retry")}>Retry payment</Button>}
          {sub?.status === "active" && !sub.cancelAtPeriodEnd && <Button disabled={busy || account.offline} onClick={() => action("pause")}>Pause</Button>}
          {(sub?.status === "paused" || sub?.cancelAtPeriodEnd) && <Button disabled={busy || account.offline} onClick={() => action("resume")}>
            {sub?.cancelAtPeriodEnd ? "Undo scheduled change" : "Resume"}
          </Button>}
          {open && !sub.cancelAtPeriodEnd && <Button disabled={busy || account.offline} onClick={() => action("cancel")}>
            {sub.status === "created" ? "Cancel checkout" : "Cancel at period end"}
          </Button>}
          <Button disabled={busy || account.offline} onClick={() => run(refresh)}>Refresh status</Button>
        </div>
        {waiting && <p role="status">Complete checkout in your browser. Then refresh your status.</p>}
      </section>
      {value && <section className="account-section">
        <h3>Plans</h3>
        <div className="account-plans">
          {[...value.plans].sort((a, b) => (a.id === "free" ? -1 : b.id === "free" ? 1 : 0)).map(plan => (
            <article key={plan.id}>
              <strong>{plan.name}</strong>
              <p className="account-money">{money(plan.amount)}{plan.period && " / " + plan.period}</p>
              <small>{plan.id === "free" ? "Local library and playback" : "Local library and cloud sync · incl. GST"}</small>
              {plan.id === "annual" && monthly && plan.amount < monthly * 12 && (
                <small>Save {money(monthly * 12 - plan.amount)} per year.</small>
              )}
              {plan.id !== "free" && value.enabled && plan.available && (!open || sub?.status === "active" && plan.id !== sub.plan || sub?.status === "created" && plan.id === sub.plan) && (
                <Button disabled={busy || account.offline || sub?.cancelAtPeriodEnd} onClick={() => open && sub.status === "active"
                  ? action("change-plan", plan.id) : launch("account/billing/checkout", { planId: plan.id })}>
                  {sub?.status === "created" ? "Open checkout" : open ? "Switch at period end" : "Upgrade"}
                </Button>
              )}
            </article>
          ))}
        </div>
      </section>}
      <section className="account-section">
        <h3>Invoices and receipts</h3>
        {value?.invoices?.length ? (
          <table className="account-invoices">
            <thead><tr><th>Date</th><th>Invoice</th><th>Amount</th><th>Status</th><th>Receipt</th></tr></thead>
            <tbody>{value.invoices.map(item => (
              <tr key={item.id}><td>{date(item.issued)}</td><td>{item.number || item.id}</td>
                <td>{money(item.amount)}</td><td>{item.status.replaceAll("_", " ")}</td>
                <td>{item.url && <Button disabled={busy || account.offline}
                  onClick={() => run(() => api("account/billing/receipt", { id: item.id }))}>Open receipt</Button>}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p>{account.offline ? "Connect to the internet to view invoices." : "No invoices to show."}</p>}
      </section>
    </>
  );
}

function PrivacySettings({ account, setAccount, reloadLibrary, run, busy, openBilling }) {
  const { can } = useEntitlements();
  const [access, setAccess] = useState("");
  async function exportAccount() {
    const { url } = await api("account/export");
    const link = document.createElement("a");
    link.href = url;
    link.download = "Srava-account.json";
    link.click();
  }
  return (
    <>
      <section className="account-section">
        <h3>Startup and privacy</h3>
        <label className="account-check"><input type="checkbox" checked={account.autoOpen} disabled={busy || !account.persistent}
          onChange={event => {
            const autoOpen = event.target.checked;
            void run(async () => setAccount(await api("account/startup", { autoOpen })));
          }} />Auto-open library when signed in</label>
        <label className="account-check"><input type="checkbox" checked={account.persistent} disabled={busy || !account.vault}
          onChange={event => {
            const persistent = event.target.checked;
            void run(async () => setAccount(await api("account/persistence", { persistent })));
          }} />Keep signed in on this device</label>
        <p>Offline Pro access {account.entitlement?.entitled && account.entitlement.offlineUntil
          ? "until " + new Date(account.entitlement.offlineUntil).toLocaleString() : "unavailable"}.</p>
        <Button disabled={busy || account.offline} onClick={() => run(exportAccount)}>Export account data</Button>
      </section>
      <section className="account-section">
        <h3>Library sync</h3>
        <p>{account.sync?.text}</p>
        {can("cloudSync") ?
          <Button disabled={busy || account.offline} onClick={() => run(async () => {
            setAccount(await api("account/sync"));
            await reloadLibrary();
          })}>Sync now</Button> :
          <Button onClick={openBilling}>See Pro plans</Button>}
        <form className="account-row" onSubmit={event => {
          event.preventDefault();
          void run(async () => { setAccount(await api("account/redeem", { code: access })); setAccess(""); });
        }}>
          <label>Access code<input value={access} onChange={event => setAccess(event.target.value)} required /></label>
          <Button type="submit" disabled={busy || account.offline}>Redeem</Button>
        </form>
      </section>
    </>
  );
}

export function AccountSettings({ initialTab }) {
  const store = useApp();
  const { account, showWelcome } = store;
  const [tab, setTab] = useState(initialTab || "profile");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inflight = useRef(false);
  async function run(action) {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (error) { setError(error.message); }
    finally { inflight.current = false; setBusy(false); }
  }
  if (!account.signedIn) return <Button onClick={showWelcome}>Sign in to Srāva</Button>;
  const props = { ...store, run, busy };
  return (
    <div className="account-workspace">
      <div className="account-tabs" role="group" aria-label="Account sections">
        {[["profile", "Profile & Security"], ["billing", "Subscription & Billing"], ["privacy", "Startup & Privacy"]].map(([id, label]) => (
          <button key={id} type="button" aria-pressed={tab === id} disabled={busy} onClick={() => { setError(""); setTab(id); }}>{label}</button>
        ))}
      </div>
      {account.offline && <p role="status">Offline. Connect to the internet to make account changes.</p>}
      {error && <p className="start-error" role="alert">{error}</p>}
      {tab === "profile" && <ProfileSettings {...props} />}
      {tab === "billing" && <BillingSettings {...props} />}
      {tab === "privacy" && <PrivacySettings {...props} openBilling={() => setTab("billing")} />}
    </div>
  );
}
