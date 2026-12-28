import { signEd25519 } from "./crypto.mjs";
import { DAY, OFFLINE_DAYS } from "./entitlement.mjs";

export async function issuePass(env, { user, session }, ent, now) {
  const payload = JSON.stringify({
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
  });
  const sig = await signEd25519(
    env.PASS_PRIVATE_KEY,
    new TextEncoder().encode(payload),
  );
  return { payload, sig };
}
