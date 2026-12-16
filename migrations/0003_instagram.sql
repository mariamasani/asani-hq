-- Instagram history (the app also creates these on first use, so this migration is optional)
CREATE TABLE IF NOT EXISTS ig_daily (day TEXT PRIMARY KEY, followers INTEGER, follows INTEGER, media_count INTEGER, metrics TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ig_media (id TEXT PRIMARY KEY, post_id TEXT, caption TEXT, media_type TEXT, product_type TEXT, media_url TEXT, thumbnail_url TEXT,
  permalink TEXT, timestamp TEXT, like_count INTEGER, comments_count INTEGER, insights TEXT NOT NULL DEFAULT '{}', insights_at TEXT, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ig_media_time ON ig_media (timestamp);
