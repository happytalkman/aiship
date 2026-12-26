CREATE TABLE fleet_supervisor_accounts (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  affiliation TEXT NOT NULL,
  level INTEGER NOT NULL CHECK(level IN (1,2,3)),
  salt TEXT NOT NULL,
  verifier TEXT NOT NULL,
  temporary INTEGER NOT NULL DEFAULT 1 CHECK(temporary IN (0,1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
ALTER TABLE portal_admin ADD COLUMN display_name TEXT;
--> statement-breakpoint
ALTER TABLE portal_admin ADD COLUMN affiliation TEXT;
--> statement-breakpoint
ALTER TABLE admin_sessions ADD COLUMN supervisor_id INTEGER REFERENCES fleet_supervisor_accounts(id);
--> statement-breakpoint
CREATE INDEX admin_sessions_supervisor ON admin_sessions(supervisor_id);
--> statement-breakpoint
ALTER TABLE fleet_push ADD COLUMN supervisor_id INTEGER REFERENCES fleet_supervisor_accounts(id);
--> statement-breakpoint
CREATE INDEX fleet_push_supervisor ON fleet_push(supervisor_id);
--> statement-breakpoint
ALTER TABLE fleet_escalation_ack ADD COLUMN supervisor_id INTEGER;
--> statement-breakpoint
ALTER TABLE fleet_escalation_ack ADD COLUMN display_name TEXT;
--> statement-breakpoint
ALTER TABLE fleet_escalation_ack ADD COLUMN affiliation TEXT;
