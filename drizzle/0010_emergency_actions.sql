CREATE TABLE fleet_emergency_actions (
  event_id TEXT NOT NULL REFERENCES fleet_escalation_ack(event_id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision > 0),
  status TEXT NOT NULL CHECK(status IN ('조치 중','보류','조치 완료')),
  note TEXT NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 1000),
  updated INTEGER NOT NULL,
  completed INTEGER,
  PRIMARY KEY(event_id,revision),
  CHECK ((status='조치 완료') = (completed IS NOT NULL)),
  CHECK (completed IS NULL OR completed<=updated)
);
