CREATE TABLE fleet_escalation_policy (
  id INTEGER PRIMARY KEY CHECK(id=1),
  minutes INTEGER NOT NULL CHECK(minutes IN (0,1,5,10,15,30,60)),
  updated INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE fleet_escalation_repeat (
  push_id INTEGER NOT NULL REFERENCES fleet_push(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  scheduled INTEGER NOT NULL,
  PRIMARY KEY(push_id,event_id)
);
