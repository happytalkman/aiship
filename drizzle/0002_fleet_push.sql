CREATE TABLE fleet_push (
  id INTEGER PRIMARY KEY,
  endpoint_hash TEXT NOT NULL UNIQUE,
  subscription TEXT NOT NULL,
  updated INTEGER NOT NULL,
  test_at INTEGER NOT NULL DEFAULT 0,
  test_status TEXT
);
--> statement-breakpoint
CREATE TABLE fleet_push_limits (
  source TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX fleet_push_limit_expiry ON fleet_push_limits(expires);
