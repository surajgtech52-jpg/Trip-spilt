-- TripSplit Relational Schema for Cloudflare D1 (SQLite)
-- Run locally with: wrangler d1 execute tripspilt --local --file=worker/schema.sql

-- Admin user accounts (Display Name + Email + PBKDF2-SHA256 hashed password)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- Server-side opaque sessions (stores SHA-256 hash of bearer token, never raw token)
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

-- Distributed rate limiting & brute-force lockout buckets
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_start_ms INTEGER NOT NULL,
  blocked_until_ms INTEGER
);

CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  viewer_code TEXT UNIQUE,
  start_date TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'landscape',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trips_owner ON trips(owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_trips_viewer_code ON trips(viewer_code) WHERE viewer_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  avatar_tone TEXT NOT NULL DEFAULT 'dark',
  is_active INTEGER NOT NULL DEFAULT 1,
  joined_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_members_trip ON members(trip_id);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  total_amount_minor INTEGER NOT NULL,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  split_mode TEXT NOT NULL,
  payers_json TEXT NOT NULL,
  items_json TEXT,
  notes TEXT,
  created_by TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_expenses_trip_date ON expenses(trip_id, date DESC);

-- Selective split mapping table: unselected members explicitly have is_selected=0 and share_amount_minor=0
CREATE TABLE IF NOT EXISTS expense_participants (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  is_selected INTEGER NOT NULL DEFAULT 0,
  share_amount_minor INTEGER NOT NULL DEFAULT 0,
  percent_bps INTEGER,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_participants_expense ON expense_participants(expense_id);
CREATE INDEX IF NOT EXISTS idx_participants_trip_member ON expense_participants(trip_id, member_id);

CREATE TABLE IF NOT EXISTS settlements (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  from_member_id TEXT NOT NULL REFERENCES members(id),
  to_member_id TEXT NOT NULL REFERENCES members(id),
  amount_minor INTEGER NOT NULL,
  note TEXT NOT NULL,
  paid_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_settlements_trip ON settlements(trip_id, paid_at DESC);

-- Immutable audit trail: append-only history of every mutation
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  previous_value_json TEXT,
  new_value_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_trip_ts ON audit_logs(trip_id, timestamp DESC);
