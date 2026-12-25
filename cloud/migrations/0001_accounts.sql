CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL,
  trial_end INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS trials (
  email_digest TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS codes (
  email TEXT PRIMARY KEY,
  digest TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS limits (
  k TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user TEXT NOT NULL,
  device TEXT,
  name TEXT,
  platform TEXT,
  kind TEXT NOT NULL,
  created INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user);

CREATE TABLE IF NOT EXISTS subscriptions (
  user TEXT PRIMARY KEY,
  plan TEXT,
  provider TEXT,
  ref TEXT,
  status TEXT,
  period_end INTEGER,
  paid_until INTEGER NOT NULL DEFAULT 0,
  grace_end INTEGER,
  updated INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS subscriptions_ref ON subscriptions (ref);

CREATE TABLE IF NOT EXISTS billing_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  type TEXT,
  received INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS redemptions (
  code_digest TEXT PRIMARY KEY,
  user TEXT NOT NULL,
  at INTEGER NOT NULL
);
