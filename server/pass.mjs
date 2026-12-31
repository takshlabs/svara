import { createPublicKey, verify } from "node:crypto";

export function verifyPass(publicKeyB64, pass) {
  try {
    if (typeof publicKeyB64 !== "string") return null;
    const raw = Buffer.from(publicKeyB64, "base64");
    if (raw.length !== 32 || raw.toString("base64") !== publicKeyB64) return null;
    const key = createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") },
      format: "jwk",
    });
    if (typeof pass === "string") {
      const parts = pass.split(".");
      if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
      const [header, payload, signature] = parts;
      const bytes = Buffer.from(signature, "base64url");
      if (bytes.length !== 64 || bytes.toString("base64url") !== signature ||
          !verify(null, Buffer.from(header + "." + payload), key, bytes)) return null;
      const { alg, typ } = JSON.parse(Buffer.from(header, "base64url").toString());
      if (alg !== "EdDSA" || typ !== "srava-entitlement+jwt") return null;
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
      return claims?.v === 2 && claims.sub === claims.user && Array.isArray(claims.entitlements)
        ? claims : null;
    }
    const { payload, sig } = pass;
    if (typeof payload !== "string" || typeof sig !== "string") return null;
    const signature = Buffer.from(sig, "base64");
    if (signature.length !== 64 || signature.toString("base64") !== sig) return null;
    if (!verify(null, Buffer.from(payload), key, signature)) return null;
    const data = JSON.parse(payload);
    return data?.v === 1 ? data : null;
  } catch {
    return null;
  }
}
