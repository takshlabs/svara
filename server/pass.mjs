import { createPublicKey, verify } from "node:crypto";

export function verifyPass(publicKeyB64, pass) {
  try {
    const { payload, sig } = pass;
    if (
      typeof payload !== "string" ||
      typeof sig !== "string" ||
      typeof publicKeyB64 !== "string"
    )
      return null;
    const raw = Buffer.from(publicKeyB64, "base64");
    const signature = Buffer.from(sig, "base64");
    // Buffer accepts stray characters. Require the exact base64 from the issuer.
    if (
      raw.length !== 32 ||
      signature.length !== 64 ||
      raw.toString("base64") !== publicKeyB64 ||
      signature.toString("base64") !== sig
    )
      return null;
    const key = createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") },
      format: "jwk",
    });
    if (!verify(null, Buffer.from(payload), key, signature)) return null;
    const data = JSON.parse(payload);
    return data?.v === 1 ? data : null;
  } catch {
    return null;
  }
}
