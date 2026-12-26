CREATE TABLE fleet_alert_profiles (
  id TEXT PRIMARY KEY,
  history TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  code_hash TEXT UNIQUE,
  code_until INTEGER,
  updated INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX fleet_alert_expiry ON fleet_alert_profiles(updated);
--> statement-breakpoint
CREATE TABLE fleet_alert_devices (
  token_hash TEXT PRIMARY KEY,
  profile TEXT NOT NULL REFERENCES fleet_alert_profiles(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX fleet_alert_devices_profile ON fleet_alert_devices(profile);
--> statement-breakpoint
CREATE TABLE fleet_alert_issuers (
  source TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX fleet_alert_devices_expiry ON fleet_alert_devices(expires);
--> statement-breakpoint
CREATE INDEX fleet_alert_issuers_expiry ON fleet_alert_issuers(expires);
