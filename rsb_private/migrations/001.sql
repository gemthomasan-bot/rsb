CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  prefs TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  used_at INTEGER NOT NULL
);
CREATE TABLE login_failures (ip_hash TEXT NOT NULL, name TEXT NOT NULL, failed_at INTEGER NOT NULL);
CREATE INDEX login_failures_time ON login_failures (failed_at);
CREATE TABLE tags (
  file TEXT NOT NULL,
  tag TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (file, tag)
);
