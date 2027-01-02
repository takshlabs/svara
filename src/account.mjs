export const DAY = 86400000;

export function planBadge(value) {
  if (value?.state === "grace" || ["pending", "halted"].includes(value?.subscription)) return "PAST DUE";
  if (value?.state === "trial") return "TRIAL";
  return value?.entitled ? "PRO" : "FREE";
}

export function planText(value, now = Date.now(), locale) {
  const date = time => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(time);
  const days = Math.ceil((value?.until - now) / DAY);
  switch (value?.state) {
    case "trial": return "Trial · " + (days <= 1 ? "last day" : days + " days left");
    case "active": return value.renews ? "Renews on " + date(value.renews) : "Pro";
    case "grace": return value.until ? "Payment due · Pro access until " + date(value.until) : "Payment due";
    case "cancelled": return value.until ? "Pro access ends on " + date(value.until) : "Plan ended";
    default: return "Free";
  }
}

export function planBar(account, now = Date.now()) {
  if (!account.enabled || !account.signedIn) return null;
  const value = account.entitlement;
  if (value?.state === "grace" || value?.subscription === "halted" || value?.subscription === "pending")
    return { text: "Check your payment to keep Pro access.", action: "renew", tone: "warn" };
  if (account.offline && value?.entitled && value.offlineUntil - now <= DAY)
    return { text: "Connect to the internet to extend offline Pro access.", action: "connect", tone: "warn" };
  return null;
}
