ALTER TABLE fleet_escalation_ack ADD COLUMN username TEXT;
--> statement-breakpoint
ALTER TABLE fleet_escalation_ack ADD COLUMN supervisor_level INTEGER CHECK(supervisor_level BETWEEN 1 AND 3);
--> statement-breakpoint
ALTER TABLE fleet_escalation_steps ADD COLUMN devices INTEGER;
--> statement-breakpoint
CREATE TABLE fleet_emergency_log (
  event_id TEXT PRIMARY KEY,
  ship TEXT NOT NULL,
  detail TEXT NOT NULL,
  label TEXT NOT NULL,
  occurred INTEGER NOT NULL,
  detected INTEGER NOT NULL,
  duty_count INTEGER NOT NULL DEFAULT 0,
  duty_last INTEGER
);
--> statement-breakpoint
CREATE INDEX fleet_emergency_recent ON fleet_emergency_log(detected DESC,event_id);
--> statement-breakpoint
CREATE TABLE fleet_escalation_rounds (
  event_id TEXT NOT NULL,
  scheduled INTEGER NOT NULL,
  sent INTEGER NOT NULL,
  first_count INTEGER NOT NULL DEFAULT 0,
  second_count INTEGER NOT NULL DEFAULT 0,
  third_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(event_id,scheduled)
);
