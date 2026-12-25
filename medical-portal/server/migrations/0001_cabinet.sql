-- One row per cabinet. The server can't read any results: `vault`, `key_pw`
-- and `key_rec` are encrypted on the person's device (src/cabinet/crypto.ts).
CREATE TABLE accounts (
  id        TEXT PRIMARY KEY,              -- Argon2id of the login, hex; the login itself is never sent
  auth_pw   TEXT NOT NULL,                 -- HMAC (server secret) of the password proof
  auth_rec  TEXT NOT NULL,                 -- SHA-256 of the recovery-key proof
  key_pw    TEXT NOT NULL,                 -- vault key wrapped by the password, encrypted again with the server secret
  key_rec   TEXT NOT NULL,                 -- vault key wrapped by the recovery key
  vault     TEXT NOT NULL,
  rev       INTEGER NOT NULL,
  consent   INTEGER NOT NULL,              -- wording agreed to when creating it (src/cabinet/consent.ts)
  agreed    INTEGER NOT NULL               -- and when
) STRICT, WITHOUT ROWID;

CREATE TABLE sessions (
  token     TEXT PRIMARY KEY,              -- SHA-256 of the cookie
  sid       TEXT NOT NULL,                 -- public id, used to sign out another device
  account   TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  label     TEXT NOT NULL,                 -- device name, encrypted on the device
  stay      INTEGER NOT NULL,
  created   INTEGER NOT NULL,
  seen      INTEGER NOT NULL,
  expires   INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX sessions_account ON sessions (account);
CREATE INDEX sessions_expires ON sessions (expires);

-- Counters against password guessing. Keys are HMACs, so no address is stored.
CREATE TABLE attempts (
  k         TEXT PRIMARY KEY,
  n         INTEGER NOT NULL,
  expires   INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX attempts_expires ON attempts (expires);
