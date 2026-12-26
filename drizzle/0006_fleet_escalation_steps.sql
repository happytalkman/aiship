CREATE TABLE fleet_escalation_steps (
  event_id TEXT NOT NULL,
  level INTEGER NOT NULL CHECK (level IN (1,2,3)),
  sent INTEGER NOT NULL,
  PRIMARY KEY(event_id,level)
);
