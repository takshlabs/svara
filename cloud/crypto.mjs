// Web Platform APIs only (globalThis.crypto, TextEncoder, btoa/atob), so these run in Workers and in Node.

const enc = new TextEncoder();

export function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function b64url(bytes) {
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function sha256Hex(text) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

export async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

export function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

// Rejection sampling: 2^32 is not a multiple of 1e6, so draws from the short top slice are discarded.
const SIX_DIGIT_LIMIT = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;

export function sixDigits() {
  const draw = new Uint32Array(1);
  do crypto.getRandomValues(draw);
  while (draw[0] >= SIX_DIGIT_LIMIT);
  return String(draw[0] % 1_000_000).padStart(6, "0");
}

export function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signEd25519(pkcs8B64, bytes) {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    fromB64(pkcs8B64),
    { name: "Ed25519" },
    false,
    ["sign"],
  );
  return b64(
    new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, bytes)),
  );
}

export async function generatePassKeys() {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ]);
  const [pkcs8, raw] = await Promise.all([
    crypto.subtle.exportKey("pkcs8", pair.privateKey),
    crypto.subtle.exportKey("raw", pair.publicKey),
  ]);
  return {
    privateKey: b64(new Uint8Array(pkcs8)),
    publicKey: b64(new Uint8Array(raw)),
  };
}
