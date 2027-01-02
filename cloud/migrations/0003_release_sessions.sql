ALTER TABLE sessions ADD COLUMN access_digest TEXT;
ALTER TABLE sessions ADD COLUMN access_until INTEGER;
ALTER TABLE sessions ADD COLUMN refresh_digest TEXT;
CREATE UNIQUE INDEX sessions_access_digest ON sessions(access_digest);
CREATE UNIQUE INDEX sessions_refresh_digest ON sessions(refresh_digest);

CREATE TABLE spent_refresh_tokens (
  digest TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  spent INTEGER NOT NULL
);
CREATE INDEX spent_refresh_session ON spent_refresh_tokens(session_id);

CREATE TABLE google_flows (
  state_digest TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  nonce TEXT NOT NULL,
  link_user TEXT,
  expires INTEGER NOT NULL
);

ALTER TABLE users ADD COLUMN display_name TEXT;
ALTER TABLE users ADD COLUMN avatar TEXT;
ALTER TABLE codes ADD COLUMN purpose TEXT;

CREATE TABLE account_audit (
  id TEXT PRIMARY KEY,
  user TEXT NOT NULL,
  action TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX audit_by_user ON account_audit(user);

CREATE TABLE account_challenges (
  user TEXT NOT NULL,
  purpose TEXT NOT NULL,
  session_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user, purpose)
);
