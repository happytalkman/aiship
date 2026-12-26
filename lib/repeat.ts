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

export type EscalationStatus = { id: string; due: number; sent: boolean };

// Registration is compared to first server detection. The deadline instead
// starts at the occurrence (or the escalation to critical) in telemetry.
export function escalationDue(
  e: AlertEvent,
  filters: PushFilters,
  since: number
) {
  if (
    !filters.escalationMinutes ||
    e.detectedAt === undefined ||
    e.detectedAt < since ||
    !matchesCritical(e, filters)
  )
    return null;
  return e.time + filters.escalationMinutes * 60000;
}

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
 AND NOT EXISTS(SELECT 1 FROM fleet_escalation_ack a WHERE a.event_id=d.event_id)`;
