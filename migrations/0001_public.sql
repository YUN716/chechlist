CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiration ON sessions(expires_at);
CREATE TABLE checklist_items (
  id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL,
  label TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0, 1)),
  submission_id TEXT NOT NULL,
  UNIQUE(owner, submission_id)
);
CREATE INDEX checklist_owner_items ON checklist_items(owner, id);
