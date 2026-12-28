CREATE TABLE IF NOT EXISTS passwords (
  user TEXT PRIMARY KEY REFERENCES users(id),
  hash TEXT NOT NULL,
  updated INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user TEXT NOT NULL,
  email TEXT,
  created INTEGER,
  PRIMARY KEY (provider, subject)
);

CREATE INDEX IF NOT EXISTS identities_user ON identities (user);

ALTER TABLE sessions ADD COLUMN persistent INTEGER NOT NULL DEFAULT 1;
