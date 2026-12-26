ALTER TABLE fleet_push ADD COLUMN repeat_scope TEXT;
--> statement-breakpoint
CREATE INDEX fleet_push_scope ON fleet_push(repeat_scope);
--> statement-breakpoint
CREATE TABLE fleet_repeat (
  push_id INTEGER NOT NULL REFERENCES fleet_push(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  due INTEGER NOT NULL,
  PRIMARY KEY(push_id,event_id)
);
--> statement-breakpoint
CREATE INDEX fleet_repeat_due ON fleet_repeat(due);
--> statement-breakpoint
CREATE TABLE fleet_repeat_clock (
  id INTEGER PRIMARY KEY,
  checked INTEGER NOT NULL
);
