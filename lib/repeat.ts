import type { AlertEvent } from "./fleet-alerts";
import type { PushFilters } from "./push-filters";

export function matchesReminder(e: AlertEvent, filters: PushFilters) {
  return !!filters.repeatMinutes && matchesCritical(e, filters);
}

function matchesCritical(e: AlertEvent, filters: PushFilters) {
  return (
    e.severity === "긴급" &&
    (e.label === "장애 발생" || e.label === "연결 끊김") &&
    (!filters.severities || filters.severities.includes("긴급")) &&
    (!filters.ships || filters.ships.includes(e.ship)) &&
    (!filters.labels || filters.labels.includes(e.label)) &&
    (e.label === "연결 끊김" ||
      !filters.titles ||
      filters.titles.includes(e.detail))
  );
}

// A conditional UPDATE claims only due, unacknowledged events. Two overlapping
// clock runs cannot both deliver the same interval. Never replay missed slots.
export const claimDue = `
 UPDATE fleet_repeat SET due=?
 WHERE push_id=? AND due<=? AND EXISTS
 (SELECT 1 FROM fleet_push WHERE id=push_id AND updated=?)
 RETURNING event_id`;

export const acknowledge = `
 DELETE FROM fleet_repeat WHERE event_id IN (SELECT value FROM json_each(?))
 AND push_id IN (SELECT id FROM fleet_push WHERE repeat_scope=? OR id=?)`;

export type EscalationStatus = {
  id: string;
  sentLevel: number;
  sentAt?: number;
  nextLevel?: number;
  due?: number;
  missingLevel?: number;
  allLevelsDue?: number;
};
export type StageTimes = Map<number, number>;
export type Supervisor = { filters: PushFilters; since: number };

export function eligible(e: AlertEvent, filters: PushFilters, since: number) {
  return (
    !!filters.escalationMinutes &&
    e.detectedAt !== undefined &&
    e.detectedAt >= since &&
    matchesCritical(e, filters)
  );
}

// A missing level is a hard stop. Queue delays and failed attempts must never
// consume the next supervisor's time to acknowledge the incident.
export function escalationDue(
  e: AlertEvent,
  filters: PushFilters,
  since: number,
  times?: StageTimes
) {
  if (!eligible(e, filters, since)) return null;
  const level = filters.escalationLevel ?? 1;
  if (times && [...times.keys()].some((l) => l > level)) return null;
  const anchor = level === 1 ? e.time : times?.get(level - 1);
  return anchor === undefined
    ? null
    : anchor + filters.escalationMinutes! * 60000;
}

export function escalationStatus(
  e: AlertEvent,
  supervisors: Supervisor[],
  times?: StageTimes
): EscalationStatus | undefined {
  const sentLevel = times ? Math.max(0, ...times.keys()) : 0;
  const status: EscalationStatus = {
    id: e.id,
    sentLevel,
    sentAt: times?.get(sentLevel),
  };
  let later = false;
  for (const { filters, since } of supervisors) {
    const level = filters.escalationLevel ?? 1;
    if (level <= sentLevel || !eligible(e, filters, since)) continue;
    if (level > sentLevel + 1) {
      later = true;
      continue;
    }
    const due = escalationDue(e, filters, since, times);
    if (due !== null && due < (status.due ?? Infinity)) {
      status.nextLevel = level;
      status.due = due;
    }
  }
  if (later && !status.nextLevel) status.missingLevel = sentLevel + 1;
  return sentLevel || later || status.nextLevel ? status : undefined;
}

// Keep the first provider acceptance per incident and level independently
// of browser subscriptions. Legacy receipts predate the level selector.
export const stepHistory = `
 SELECT event_id,level,sent FROM fleet_escalation_steps
 UNION ALL
 SELECT d.event_id,1,MIN(d.sent) FROM fleet_escalation_delivery d
 WHERE d.sent IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM fleet_escalation_steps s WHERE s.event_id=d.event_id
 )
 GROUP BY d.event_id`;
export const recordStep = `
 INSERT INTO fleet_escalation_steps(event_id,level,sent,devices)
 SELECT value,?,?,1 FROM json_each(?) WHERE true
 ON CONFLICT(event_id,level) DO UPDATE SET sent=MIN(sent,excluded.sent),devices=devices+1`;

// Check subscription revision and authenticated acknowledgement in the same
// statement as the lease. A crashed dispatcher can retry after two minutes.
export const claimEscalations = `
 INSERT INTO fleet_escalation_delivery(push_id,event_id,claimed)
 SELECT p.id, e.value, ? FROM fleet_push p CROSS JOIN json_each(?) e
 WHERE p.id=? AND p.updated=? AND p.supervisor_since IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM fleet_escalation_ack a WHERE a.event_id=e.value)
 ON CONFLICT(push_id,event_id) DO UPDATE SET claimed=excluded.claimed
 WHERE sent IS NULL AND claimed<=excluded.claimed-120000
 RETURNING event_id`;

export const readyEscalations = `
 SELECT d.event_id FROM fleet_escalation_delivery d JOIN fleet_push p ON d.push_id=p.id
 WHERE p.id=? AND p.updated=? AND p.supervisor_since IS NOT NULL
 AND d.claimed=? AND d.sent IS NULL
 AND d.event_id IN (SELECT value FROM json_each(?))
 AND NOT EXISTS(SELECT 1 FROM fleet_escalation_ack a WHERE a.event_id=d.event_id)
 AND NOT EXISTS(SELECT 1 FROM fleet_escalation_steps s WHERE s.event_id=d.event_id
 AND s.level>COALESCE(json_extract(p.filters,'$.escalationLevel'),1))`;
