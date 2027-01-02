import { b64url, fromB64, signEd25519 } from "./crypto.mjs";
import { DAY, OFFLINE_DAYS } from "./entitlement.mjs";

export async function issuePass(env, { user, session }, ent, now, format) {
  const claims = {
    v: 1,
    user: user.id,
    email: user.email,
    device: session.device,
    state: ent.state,
    entitled: ent.entitled,
    until: ent.until,
    renews: ent.renews,
    trialEnd: ent.trialEnd,
    issued: now,
    offlineUntil: ent.entitled
      ? Math.min(ent.until, now + OFFLINE_DAYS * DAY)
      : now,
  };
  const encoder = new TextEncoder();
  if (format === "jws") {
    const header = b64url(encoder.encode(JSON.stringify({ alg: "EdDSA", typ: "srava-entitlement+jwt" })));
    const payload = b64url(encoder.encode(JSON.stringify({
      ...claims, v: 2, sub: user.id, plan: ent.plan ?? "free",
      status: ent.subscription ?? ent.state, entitlements: ent.entitled ? ["cloudSync"] : [],
      issuedAt: now, offlineGraceUntil: claims.offlineUntil,
    })));
    const input = header + "." + payload;
    const signature = await signEd25519(env.PASS_PRIVATE_KEY, encoder.encode(input));
    return input + "." + b64url(fromB64(signature));
  }
  const payload = JSON.stringify(claims);
  const sig = await signEd25519(
    env.PASS_PRIVATE_KEY,
    encoder.encode(payload),
  );
  return { payload, sig };
}
