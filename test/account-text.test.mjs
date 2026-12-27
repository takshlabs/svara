import test from "node:test";
import assert from "node:assert/strict";
import { DAY, planBar, planText } from "../src/account.mjs";

const now = Date.UTC(2027, 0, 10, 12);
test("Account dates show trial days, renewals and grace", () => {
  const text = (state, fields) => planText({ state, ...fields }, now, "en-GB");
  assert.equal(text("trial", { until: now + 9 * DAY }), "Trial — 9 days left");
  assert.equal(text("trial", { until: now + 1000 }), "Trial — last day");
  assert.equal(
    text("active", { renews: Date.UTC(2027, 1, 12, 12) }),
    "Renews on 12 Feb",
  );
  assert.equal(
    text("grace", { until: Date.UTC(2027, 2, 3, 12) }),
    "Payment retrying — Svara keeps working until 3 Mar",
  );
});
test("Plan notices show the appropriate action", () => {
  const notice = (state, options = {}, offline = false) =>
    planBar(
      { enabled: true, offline, entitlement: { state, ...options } },
      now,
    );
  assert.equal(planBar({ enabled: false }, now), null);
  assert.equal(notice("active"), null);
  assert.equal(notice("signedOut").action, "signin");
  assert.equal(notice("lapsed").action, "renew");
  assert.equal(notice("trial", { until: now + 2 * DAY }).tone, "info");
  assert.equal(notice("offline").action, "connect");
  assert.equal(
    notice("active", { offlineUntil: now + 7200000 }, true).tone,
    "warn",
  );
});
