CREATE TABLE checklist_shares (
  owner TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT UNIQUE NOT NULL
);
