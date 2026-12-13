CREATE TABLE IF NOT EXISTS users (
  u TEXT PRIMARY KEY,               -- the email, lowercased
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  data TEXT,
  updated INTEGER NOT NULL DEFAULT 0,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  u TEXT NOT NULL,
  created INTEGER NOT NULL
);
