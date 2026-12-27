export const DAY = 86400000;
export function planText(e, now = Date.now(), locale) {
  const date = (n) =>
    new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(
      n,
    );
  const days = Math.ceil((e.until - now) / DAY);
  switch (e.state) {
    case "trial":
      return "Trial — " + (days <= 1 ? "last day" : days + " days left");
    case "active":
      return "Renews on " + date(e.renews);
    case "grace":
      return "Payment retrying — Svara keeps working until " + date(e.until);
    case "cancelled":
      return "Plan ends on " + date(e.until);
    case "lapsed":
      return "Plan ended";
    case "clock":
    case "offline":
      return "Connect to the internet to keep using Svara";
    default:
      return "Not signed in";
  }
}
export function planBar(a, now = Date.now()) {
  if (!a.enabled) return null;
  const e = a.entitlement,
    bar = (text, action, tone = "neutral") => ({ text, action, tone });
  if (!a.signedIn && e.state === "signedOut")
    return bar("Svara is read-only. Sign in to play and edit.", "signin");
  if (e.state === "lapsed")
    return bar(
      "Svara is read-only. Renew your plan to play and edit.",
      "renew",
    );
  if (["clock", "offline", "signedOut"].includes(e.state))
    return bar(
      "Svara is read-only. Connect to the internet to keep using it.",
      "connect",
    );
  if (e.state === "grace")
    return bar(
      planText(e, now) + ". Update your payment to keep your plan.",
      "renew",
      "warn",
    );
  if (a.offline && e.offlineUntil - now <= DAY)
    return bar(
      "Connect to the internet before " +
        new Intl.DateTimeFormat(undefined, {
          weekday: "short",
          hour: "numeric",
          minute: "2-digit",
        }).format(e.offlineUntil) +
        " to keep playing.",
      "connect",
      "warn",
    );
  return e.state === "trial" && e.until - now <= 3 * DAY
    ? bar(planText(e, now) + ".", "renew", "info")
    : null;
}
