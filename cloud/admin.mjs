import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeEmail } from "./auth.mjs";
import { DAY } from "./entitlement.mjs";

export function adminSql([action, input, value, ...extra], now) {
  const email = normalizeEmail(input);
  if (!email || email.includes("\0"))
    throw Error("Enter a valid email address.");
  const quoted = "'" + email.replaceAll("'", "''") + "'";
  if (
    extra.length ||
    (!["grant", "extend-trial"].includes(action) && value !== undefined)
  )
    throw Error("Too many arguments.");
  const amount = (max) => {
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max)
      throw Error("Enter an integer from 1 to " + max + ".");
    return Number(value);
  };
  switch (action) {
    case "status":
      return `SELECT email,trial_end,provider,ref,status,period_end,paid_until FROM users LEFT JOIN subscriptions ON subscriptions.user=users.id WHERE email=${quoted}`;
    case "extend-trial":
      return `UPDATE users SET trial_end=max(trial_end,${now})+${amount(90) * DAY} WHERE email=${quoted} RETURNING email,trial_end`;
    case "grant": {
      const span = amount(36) * 30 * DAY;
      const end = `max(${now},coalesce(s.period_end,0),coalesce(s.paid_until,0))+${span}`;
      // Do not discard a live payment reference. The owner must cancel it first.
      return `INSERT INTO subscriptions(user,plan,provider,status,period_end,paid_until,updated)
 SELECT u.id,'monthly','manual','active',${end},${end},${now}
 FROM users u LEFT JOIN subscriptions s ON u.id=s.user WHERE u.email=${quoted}
 AND (s.ref IS NULL OR s.status IN ('cancelled','lapsed'))
 ON CONFLICT(user) DO UPDATE SET plan=excluded.plan,provider=excluded.provider,status=excluded.status,
 ref=NULL,period_end=excluded.period_end,paid_until=excluded.paid_until,grace_end=NULL,updated=excluded.updated
 RETURNING user,status,paid_until`;
    }
    case "revoke":
      return `UPDATE subscriptions SET status='lapsed',paid_until=${now},period_end=${now},updated=${now} WHERE provider='manual' AND user=(SELECT id FROM users WHERE email=${quoted}) RETURNING user,status,paid_until`;
    default:
      throw Error("Use status, grant, revoke or extend-trial.");
  }
}

function main([target, ...command]) {
  if (!["--local", "--remote"].includes(target))
    throw Error("Specify --local or --remote.");
  const args = [
    "-y",
    "wrangler@4.176.0",
    "d1",
    "execute",
    "DB",
    "-c",
    "cloud/wrangler.toml",
    target,
    "--json",
    "--command",
    adminSql(command, Date.now()),
  ];
  const cli = join(
    dirname(process.execPath),
    "node_modules",
    "npm",
    "bin",
    "npx-cli.js",
  );
  const windows = process.platform === "win32" && existsSync(cli);
  const result = execFileSync(
    windows ? process.execPath : "npx",
    windows ? [cli, ...args] : args,
    { encoding: "utf8" },
  );
  const [response] = JSON.parse(result);
  if (!response?.success) throw Error("The database command failed.");
  if (!response.results?.length)
    throw Error(
      "No matching account or manual plan. Check the account status.",
    );
  console.table(response.results);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2));
