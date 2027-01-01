// Google sign-in for a desktop app (RFC 8252): the system browser, a one-shot loopback listener on
// 127.0.0.1 and PKCE (S256). Google does not allow its sign-in page inside WKWebView or WebView2.
import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const PAGE = `<!doctype html><meta charset="utf-8"><title>Srāva</title>
<style>body{font:15px system-ui,sans-serif;background:#121218;color:#e8e8ef;display:grid;place-items:center;height:100vh;margin:0}</style>
<p>You can close this tab and return to Srāva.</p>`;

const base64url = (buffer) => buffer.toString("base64url");
function same(a, b) {
  const x = Buffer.from(String(a)),
    y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

// returnUrl: a link that brings the app to the front after the browser sign-in (srava://auth/return on Windows).
export function startLoopback({ clientId, launch, timeoutMs = 300000, host = "127.0.0.1", prepare, nativeLaunch, cancelNative, returnUrl }) {
  if (!clientId) throw Error("Google sign-in is not available yet.");
  const verifier = base64url(randomBytes(48));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  const state = base64url(randomBytes(32));
  let settle, timer, native = Boolean(nativeLaunch);
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://" + host);
    if (req.method !== "GET" || url.pathname !== "/callback") {
      res.writeHead(404).end();
      return;
    }
    // A request without the right state did not come from this sign-in: ignore it and keep waiting.
    if (!same(url.searchParams.get("state") ?? "", state)) {
      res.writeHead(400, { "Content-Type": "text/plain" }).end("This sign-in link is not valid.");
      return;
    }
    if (native || returnUrl) {
      const location = native ? "srava-google-auth://finished" : returnUrl;
      res.writeHead(303, { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).end();
    } else {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(PAGE);
    }
    const error = url.searchParams.get("error");
    const code = url.searchParams.get("code");
    if (error === "access_denied") settle(Error("Google sign-in was cancelled."));
    else if (error || !code) settle(Error("Google sign-in did not finish. Try again."));
    else settle(null, { code });
  });
  const result = new Promise((resolve, reject) => {
    settle = (error, value) => {
      settle = () => {};
      clearTimeout(timer);
      server.close();
      server.closeAllConnections?.();
      error ? reject(error) : resolve(value);
    };
  });
  const ready = new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => resolve());
  });
  const flow = {
    verifier,
    state,
    reopen() {
      if (!flow.url || !server.listening) return;
      native = false;
      cancelNative?.();
      return launch(flow.url);
    },
    result,
    cancel() {
      cancelNative?.();
      settle(Error("Google sign-in was cancelled."));
    },
    ready: ready.then(async () => {
      try {
        const address = server.address();
        if (!address) return flow;
        flow.redirectUri = `http://${host}:${address.port}/callback`;
        const nonce = await prepare?.({ state, challenge, redirectUri: flow.redirectUri });
        if (!server.listening) return flow;
        const params = new URLSearchParams({
          client_id: clientId,
          redirect_uri: flow.redirectUri,
          response_type: "code",
          scope: "openid email profile",
          code_challenge: challenge,
          code_challenge_method: "S256",
          state,
          prompt: "select_account",
        });
        if (nonce) params.set("nonce", nonce);
        flow.url = AUTH_URL + "?" + params;
        timer = setTimeout(() => settle(Error("Google sign-in timed out. Try again.")), timeoutMs);
        timer.unref?.();
        await (nativeLaunch ?? launch)(flow.url);
      } catch (e) {
        settle(e);
      }
      return flow;
    }),
  };
  flow.ready.catch(error => settle(error));
  result.catch(() => {});
  return flow;
}
