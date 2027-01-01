ALTER TABLE subscriptions ADD COLUMN billing_mode TEXT;
ALTER TABLE subscriptions ADD COLUMN checkout_url TEXT;
ALTER TABLE subscriptions ADD COLUMN cancel_end INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN event_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN checked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN next_plan TEXT;

CREATE TABLE razorpay_inbox (
  mode TEXT NOT NULL,
  id TEXT NOT NULL,
  type TEXT NOT NULL,
  received INTEGER NOT NULL,
  event_at INTEGER NOT NULL,
  details TEXT,
  processed INTEGER,
  PRIMARY KEY (mode, id)
);
CREATE INDEX razorpay_ready ON razorpay_inbox(mode, processed, received);

CREATE TABLE billing_invoices (
  mode TEXT NOT NULL,
  id TEXT NOT NULL,
  user TEXT NOT NULL,
  subscription TEXT NOT NULL,
  payment TEXT,
  number TEXT,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  url TEXT,
  issued INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (mode, id)
);
CREATE INDEX invoices_user ON billing_invoices(mode, user, issued DESC);

CREATE TABLE billing_checkout_links (
  digest TEXT PRIMARY KEY,
  user TEXT NOT NULL,
  subscription TEXT NOT NULL,
  mode TEXT NOT NULL,
  expires INTEGER NOT NULL
);

ALTER TABLE subscriptions ADD COLUMN customer_ref TEXT;
