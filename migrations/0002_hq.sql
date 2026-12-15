-- Aṣani HQ: new navigation, locked activity log, integration health, notifications

-- the activity log can be added to, never changed or removed
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'The activity log is read-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'The activity log is read-only'); END;

CREATE TABLE integration_status (
  provider TEXT PRIMARY KEY,
  last_sync TEXT,
  last_error TEXT,
  last_error_at TEXT
);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  collection TEXT,
  record_id TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX notifications_user ON notifications(user_id, created_at DESC);

-- departments now point at the new sections
UPDATE teams SET sections = '["overview","planner","marketing"]' WHERE id = 'team_marketing';
UPDATE teams SET sections = '["overview","planner","products"]' WHERE id = 'team_product';
UPDATE teams SET sections = '["overview","planner","commerce","finance"]' WHERE id = 'team_finance';

-- carry over anything made in the first version
UPDATE records SET collection = 'library' WHERE collection = 'docs';
UPDATE records SET collection = 'library', data = json_set(data, '$.link', json_extract(data, '$.url')) WHERE collection = 'assets';
UPDATE records SET collection = 'creators' WHERE collection = 'gifting';
UPDATE records SET collection = 'manufacturers' WHERE collection = 'suppliers';
UPDATE records SET data = json_set(data, '$.status', CASE json_extract(data, '$.status')
  WHEN 'to do' THEN 'not started' WHEN 'doing' THEN 'in progress' WHEN 'waiting' THEN 'awaiting approval' WHEN 'done' THEN 'completed'
  ELSE json_extract(data, '$.status') END) WHERE collection = 'tasks';
UPDATE records SET data = json_set(data, '$.status', CASE json_extract(data, '$.status')
  WHEN 'drafting' THEN 'in progress' WHEN 'ready' THEN 'awaiting approval' WHEN 'posted' THEN 'published'
  ELSE json_extract(data, '$.status') END) WHERE collection = 'posts';

UPDATE app_settings SET value = '[{"id":"content","label":"Social content","colour":"#E8AABA"},{"id":"email","label":"Email + SMS","colour":"#8EB5DE"},{"id":"campaign","label":"Campaigns","colour":"#C6A266"},{"id":"launch","label":"Launches","colour":"#B48CB0"},{"id":"product","label":"Product","colour":"#9DBB9A"},{"id":"meeting","label":"Meetings","colour":"#5F6F8E"},{"id":"admin","label":"Admin","colour":"#BDB5AA"},{"id":"reminder","label":"Reminders","colour":"#E2C36F"}]' WHERE key = 'categories';
DELETE FROM cache;
