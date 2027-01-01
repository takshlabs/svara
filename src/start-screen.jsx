// The first screen of a build with accounts: sign in with Google, a password or an emailed code, or create an account.
// Google opens in the system browser (RFC 8252); this screen waits and offers Cancel.
import { useState, useEffect, useRef } from "react";
import { Eye, EyeOff, LoaderCircle, WifiOff } from "lucide-react";
import { api, Button } from "./common";
import wordmark from "./brand/wordmark.svg";
import { Avatar } from "./account";
import { planBadge } from "./account.mjs";
import "./start-screen.css";

const COPY = {
  signin: { title: "Welcome to Srāva", lead: "Flow. Rhythm. Listening." },
  signup: { title: "Create your account", lead: "Start your 14-day trial. No card needed." },
  reset: { title: "Reset your password", lead: "We'll email you a six-digit code." },
  code: { title: "Sign in with a code", lead: "We'll email you a six-digit code." },
};
const MIN = 10;

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

function Password({ value, onChange, autoComplete, label = "Password", autoFocus }) {
  const [shown, show] = useState(false);
  return (
    <label className="start-field">
      <span>{label}</span>
      <span className="start-password">
        <input
          type={shown ? "text" : "password"}
          name={autoComplete === "new-password" ? "new-password" : "password"}
          autoComplete={autoComplete}
          required
          minLength={autoComplete === "new-password" ? MIN : undefined}
          maxLength={128}
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button
          icon={shown ? EyeOff : Eye}
          label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          onClick={() => show(!shown)}
        />
      </span>
    </label>
  );
}

export function StartScreen({ account, onDone, onOpen }) {
  const [mode, setMode] = useState("signin");
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState(account.email || "");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [wait, setWait] = useState(0);
  const [config, setConfig] = useState({ google: false, vault: true, online: true });
  const emailInput = useRef(null);

  useEffect(() => {
    let live = true,
      timer;
    const check = () =>
      api("account/config")
        .then((c) => {
          if (!live) return;
          setConfig(c);
          if (!c.online) timer = setTimeout(check, 15000);
        })
        .catch(() => live && (timer = setTimeout(check, 15000)));
    check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  function switchTo(next) {
    setMode(next);
    setSent(false);
    setCode("");
    setPassword("");
    setError("");
    setNotice("");
    requestAnimationFrame(() => emailInput.current?.focus());
  }
  // A ref, not state: two activations in one frame (click and Enter) must not send two requests.
  const inflight = useRef(false);
  async function run(kind, path, body) {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(kind);
    setError("");
    try {
      const result = await api(path, body);
      if (result?.signedIn) return onDone(result);
      return result;
    } catch (e) {
      setError(e.message);
      if (/internet|reach|offline/i.test(e.message)) setConfig((c) => ({ ...c, online: false }));
    } finally {
      inflight.current = false;
      setBusy("");
    }
  }
  async function sendCode() {
    const path = { signup: "account/signup/start", reset: "account/reset/start", code: "account/start" }[mode];
    const ok = await run("send", path, { email });
    if (ok === undefined) return;
    setSent(true);
    setWait(60);
    setNotice(mode === "reset"
      ? "If you have an account, check your email for a code."
      : "Check your email for a code. It expires in 10 minutes.");
  }
  function submit(e) {
    e.preventDefault();
    const persistent = keep && config.vault;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setError("Enter your email address.");
    if (mode === "signin" && !password) return setError("Enter your password.");
    if (sent && mode !== "signin" && !/^\d{6}$/.test(code))
      return setError("Enter the six-digit code from the email.");
    if (mode === "signin") return run("submit", "account/password", { email, password, persistent });
    if ((mode === "signup" || (mode === "reset" && sent)) && password.length < MIN)
      return setError(`Use at least ${MIN} characters for your password.`);
    if (!sent) return sendCode();
    if (mode === "code") return run("submit", "account/verify", { email, code, persistent });
    return run("submit", `account/${mode}/finish`, { email, code, password, persistent });
  }
  async function google() {
    await run("google", "account/google", { persistent: keep && config.vault });
  }

  const copy = COPY[mode];
  const codeStep = sent && mode !== "signin";
  const submitLabel =
    mode === "signin"
      ? "Sign in"
      : !sent
        ? mode === "signup"
          ? "Create account"
          : "Send code"
        : mode === "signup"
          ? "Verify and start"
          : mode === "reset"
            ? "Save password and sign in"
            : "Sign in";

  return (
    <StartFrame>
        <div className="start-card">
          {!config.online && (
            <p className="start-offline" role="status">
              <WifiOff size={16} aria-hidden="true" />
              You're offline. Connect to the internet to sign in.
            </p>
          )}
          <h1>{copy.title}</h1>
          <p className="start-lead">{copy.lead}</p>

          {busy === "google" ? (
            <div className="start-waiting" role="status">
              <LoaderCircle className="spin" size={20} aria-hidden="true" />
              <p>Finish signing in with Google in your browser.</p>
              <div className="start-links">
                <Button className="ghost" onClick={() => api("account/google/reopen").catch(error => setError(error.message))}>Reopen browser</Button>
                <Button className="ghost" onClick={() => api("account/google/cancel").catch(error => setError(error.message))}>Cancel</Button>
              </div>
              {error && <p className="start-error" role="alert">{error}</p>}
            </div>
          ) : (
            <>
              {config.google && (mode === "signin" || mode === "signup") && (
                <>
                  <Button className="start-google" disabled={!!busy} onClick={google}>
                    <GoogleMark />
                    Continue with Google
                  </Button>
                  <div className="start-or" role="separator">
                    <span>or</span>
                  </div>
                </>
              )}
              <form onSubmit={submit} noValidate>
                <label className="start-field">
                  <span>Email</span>
                  <input
                    ref={emailInput}
                    type="email"
                    name="email"
                    autoComplete="username"
                    inputMode="email"
                    required
                    autoFocus
                    readOnly={codeStep}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                {mode === "signin" && (
                  <Password value={password} onChange={setPassword} autoComplete="current-password" />
                )}
                {mode === "signup" && (
                  <Password value={password} onChange={setPassword} autoComplete="new-password" label="Create a password" />
                )}
                {codeStep && (
                  <label className="start-field">
                    <span>Six-digit code</span>
                    <input
                      autoFocus
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      pattern="[0-9]{6}"
                      maxLength={6}
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    />
                  </label>
                )}
                {mode === "reset" && sent && (
                  <Password value={password} onChange={setPassword} autoComplete="new-password" label="New password" />
                )}
                {(mode === "signup" || (mode === "reset" && sent)) && (
                  <p className="start-hint">At least {MIN} characters. A short phrase works well.</p>
                )}
                {mode !== "reset" || sent ? (
                  <label className="start-keep">
                    <input
                      type="checkbox"
                      checked={keep && config.vault}
                      disabled={!config.vault}
                      onChange={(e) => setKeep(e.target.checked)}
                    />
                    <span>Stay signed in on this computer</span>
                  </label>
                ) : null}
                {(!keep || !config.vault) && (mode !== "reset" || sent) && (
                  <p className="start-hint">
                    {config.vault
                      ? "You can sign in again when you have internet access."
                      : "This computer can't store your sign-in safely, so you'll sign in each time."}
                  </p>
                )}
                <p className="start-error" role="alert" aria-live="assertive">
                  {error}
                </p>
                {notice && !error && (
                  <p className="start-notice" role="status">
                    {notice}
                  </p>
                )}
                <Button type="submit" className="primary start-submit" disabled={!!busy}>
                  {busy === "submit" || busy === "send" ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : null}
                  {submitLabel}
                </Button>
                {codeStep && (
                  <div className="start-links">
                    <button type="button" disabled={!!busy || wait > 0} onClick={sendCode}>
                      {wait ? `Send a new code (${wait})` : "Send a new code"}
                    </button>
                    <button type="button" onClick={() => { setSent(false); setCode(""); setNotice(""); }}>
                      Change email
                    </button>
                  </div>
                )}
              </form>
              <div className="start-links">
                {mode === "signin" ? (
                  <>
                    <button type="button" onClick={() => switchTo("reset")}>Forgot password?</button>
                    <button type="button" onClick={() => switchTo("code")}>Email me a code</button>
                  </>
                ) : (
                  <button type="button" onClick={() => switchTo("signin")}>Sign in with a password</button>
                )}
              </div>
              <p className="start-switch">
                {mode === "signup" ? (
                  <>Already have an account? <button type="button" onClick={() => switchTo("signin")}>Sign in</button></>
                ) : (
                  <>New to Srāva? <button type="button" onClick={() => switchTo("signup")}>Create account</button></>
                )}
              </p>
            </>
          )}
        </div>
        <button type="button" className="start-local" onClick={onOpen}>Open local library</button>
    </StartFrame>
  );
}

function StartFrame({ children }) {
  const [error, setError] = useState("");
  const open = page => api("account/open", { page }).catch(error => setError(error.message));
  return (
    <main className="start-screen">
      <section className="start-art" aria-hidden="true">
        <div className="start-contours" />
        <img className="start-wordmark" src={wordmark} alt="" />
      </section>
      <section className="start-panel">
        {children}
        <footer className="start-foot">
          <button type="button" onClick={() => open("terms")}>Terms</button>
          <button type="button" onClick={() => open("privacy")}>Privacy</button>
          <span>v{__SRAVA_VERSION__}</span>
        </footer>
        {error && <p className="start-error" role="alert">{error}</p>}
      </section>
    </main>
  );
}

export function WelcomeBack({ account, onOpen, onChange }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoOpen, setAutoOpen] = useState(account.autoOpen);
  const firstName = account.profile?.displayName?.trim().split(/\s+/)[0];
  const update = async (path, data) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { onChange(await api(path, data)); }
    catch (error) {
      setAutoOpen(account.autoOpen);
      setError(error.message);
    }
    finally { setBusy(false); }
  };
  return (
    <StartFrame>
      <div className="start-card start-return">
        <div className="start-user">
          <Avatar account={account} />
          <span className="account-badge">{planBadge(account.entitlement)}</span>
          {account.offline && <span className="start-status"><i />Offline</span>}
        </div>
        <h1>{firstName ? "Welcome back, " + firstName : "Welcome back"}</h1>
        <p className="start-status">{account.tracksReady.toLocaleString()} tracks ready · SQLite OK</p>
        <Button className="primary start-submit" autoFocus onClick={onOpen}>Open Library</Button>
        <label className="start-keep">
          <input type="checkbox" checked={autoOpen} disabled={busy || !account.persistent}
            onChange={event => {
              const next = event.target.checked;
              setAutoOpen(next);
              void update("account/startup", { autoOpen: next });
            }} />
          Auto-open library next time
        </label>
        <div className="start-links">
          <button type="button" disabled={busy} onClick={() => update("account/signout")}>Switch account</button>
        </div>
        {error && <p role="alert" className="start-error">{error}</p>}
      </div>
    </StartFrame>
  );
}
