ALTER TABLE fleet_push ADD COLUMN supervisor_since INTEGER;
--> statement-breakpoint
CREATE INDEX fleet_supervisors ON fleet_push(supervisor_since);
--> statement-breakpoint
CREATE TABLE fleet_escalation_ack (
  event_id TEXT PRIMARY KEY,
  confirmed INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE fleet_escalation_delivery (
  push_id INTEGER NOT NULL REFERENCES fleet_push(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  claimed INTEGER NOT NULL,
  sent INTEGER,
  PRIMARY KEY(push_id,event_id)
);
