-- aṣani house: core schema
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  avatar_file TEXT,
  role TEXT NOT NULL DEFAULT 'viewer',
  status TEXT NOT NULL DEFAULT 'invited',      -- invited | active | disabled
  password_hash TEXT,
  google_sub TEXT,
  settings TEXT NOT NULL DEFAULT '{}',
  invited_by TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  colour TEXT NOT NULL DEFAULT 'almond',
  description TEXT NOT NULL DEFAULT '',
  sections TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE team_members (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (team_id, user_id)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,               -- sha-256 of the cookie token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  ip TEXT, ua TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,               -- sha-256 of the invite token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE oauth_states (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  user_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE oauth_tokens (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  refresh_token TEXT,
  access_token TEXT,
  expires_at INTEGER,
  scope TEXT,
  PRIMARY KEY (user_id, provider)
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT,
  action TEXT NOT NULL,              -- create | update | delete | restore | login | invite | role_change ...
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  changes TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX audit_created ON audit_log(created_at DESC);
CREATE INDEX audit_entity ON audit_log(entity_type, entity_id);

-- one flexible table powers every planner (posts, ideas, campaigns, products, tasks...)
CREATE TABLE records (
  id TEXT PRIMARY KEY,
  collection TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  created_by TEXT,
  updated_by TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX records_collection ON records(collection, archived, updated_at DESC);

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

INSERT INTO teams (id, name, colour, description, sections) VALUES
 ('team_marketing','Marketing','almond','Brand, content, email and SMS','["today","tasks","projects","brand","crm"]'),
 ('team_product','Product','gilt','Formulation, launches and compliance','["today","tasks","projects","product"]'),
 ('team_finance','Finance','sage','Sales, pricing and stock','["today","tasks","projects","sales","product"]');

INSERT INTO app_settings (key, value) VALUES
 ('restock', '{"lowStockUnits":50,"leadTimeDays":60}'),
 ('categories', '[{"id":"content","label":"Content","colour":"#E6B9BD"},{"id":"crm","label":"Email + SMS","colour":"#9FB9D6"},{"id":"product","label":"Product","colour":"#C9A866"},{"id":"launch","label":"Launch","colour":"#D9879A"},{"id":"meeting","label":"Meeting","colour":"#1E2A47"},{"id":"ops","label":"Ops + finance","colour":"#A9B89A"},{"id":"admin","label":"Admin","colour":"#B7AFC9"}]');
