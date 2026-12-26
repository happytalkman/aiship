import type { AlertEvent } from "./fleet-alerts";

export const rememberEvents = `
 INSERT OR IGNORE INTO fleet_emergency_log(event_id,ship,detail,label,occurred,detected)
 SELECT json_extract(value,'$.id'),json_extract(value,'$.ship'),
 json_extract(value,'$.detail'),json_extract(value,'$.label'),
 json_extract(value,'$.time'),json_extract(value,'$.detectedAt')
 FROM json_each(?)`;

// Never copy an actor, timestamp or device level from the request body.
// Only the first authenticated confirmation survives a concurrent read.
export const confirmEvents = `
 INSERT OR IGNORE INTO fleet_escalation_ack(event_id,confirmed,username,supervisor_level)
 SELECT value,?,?,(SELECT COALESCE(json_extract(filters,'$.escalationLevel'),1)
 FROM fleet_push WHERE endpoint_hash=? AND subscription=? AND supervisor_since IS NOT NULL)
 FROM json_each(?)`;

// One row per incident and scheduled round. The sender has already claimed
// this device/round and rechecked the incident before contacting the provider.
export const recordRound = `
 INSERT INTO fleet_escalation_rounds(event_id,scheduled,sent,first_count,second_count,third_count)
 SELECT json_extract(value,'$.event_id'),json_extract(value,'$.scheduled'),?,
 level=1,level=2,level=3 FROM json_each(?) CROSS JOIN (SELECT ? AS level) WHERE true
 ON CONFLICT(event_id,scheduled) DO UPDATE SET sent=MIN(sent,excluded.sent),
 first_count=first_count+excluded.first_count,second_count=second_count+excluded.second_count,
 third_count=third_count+excluded.third_count`;

export const recordDuty = `
 UPDATE fleet_emergency_log SET duty_count=duty_count+1,duty_last=MAX(COALESCE(duty_last,0),?)
 WHERE event_id IN (SELECT value FROM json_each(?))`;

export const latestEvents = `
 SELECT event_id AS id,ship,detail,label,occurred AS time,detected AS detectedAt,
 duty_count AS dutyCount,duty_last AS dutyLast FROM fleet_emergency_log
 ORDER BY detected DESC,event_id LIMIT 50`;
export const recentIds =
  "SELECT event_id FROM fleet_emergency_log ORDER BY detected DESC,event_id LIMIT 50";

export const roundTotals = `
 SELECT event_id,COUNT(*) AS rounds,MAX(sent) AS latest,
 SUM(first_count) AS one,SUM(second_count) AS two,SUM(third_count) AS three
 FROM fleet_escalation_rounds WHERE event_id IN (SELECT value FROM json_each(?))
 GROUP BY event_id`;

export type Incident = Pick<
  AlertEvent,
  "id" | "ship" | "detail" | "label" | "time" | "detectedAt"
> & {
  dutyCount?: number;
  dutyLast?: number | null;
};
export type Step = {
  event_id: string;
  level: number;
  sent: number;
  devices: number | null;
};
export type Receipt = {
  event_id: string;
  confirmed: number;
  username: string | null;
  supervisor_level: number | null;
};
export type Totals = {
  event_id: string;
  rounds: number;
  latest: number;
  one: number;
  two: number;
  three: number;
};

export function recentIncidents(
  saved: Incident[],
  journal: AlertEvent[],
  active: AlertEvent[]
) {
  const events = new Map(saved.map((e) => [e.id, e]));
  for (const {
    id,
    ship,
    detail,
    label,
    time,
    detectedAt,
    observedAt,
    severity,
  } of [...active, ...journal]) {
    if (severity === "긴급" && !label.endsWith("복구") && !events.has(id))
      events.set(id, {
        id,
        ship,
        detail,
        label,
        time,
        detectedAt: detectedAt ?? observedAt,
      });
  }
  return [...events.values()]
    .sort((a, b) => (b.detectedAt ?? b.time) - (a.detectedAt ?? a.time))
    .slice(0, 50);
}

export function combineHistory(
  events: Incident[],
  active: AlertEvent[],
  steps: Step[],
  confirmations: Receipt[],
  counts: Totals[]
) {
  const live = new Set(active.map((e) => e.id));
  return events.map((e) => ({
    ...e,
    active: live.has(e.id),
    steps: steps
      .filter((s) => s.event_id === e.id)
      .sort((a, b) => a.level - b.level),
    ack: confirmations.find((a) => a.event_id === e.id),
    repeat: counts.find((c) => c.event_id === e.id),
  }));
}
export type EmergencyRecord = ReturnType<typeof combineHistory>[number];
