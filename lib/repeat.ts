import type { AlertEvent } from "./fleet-alerts";
import type { PushFilters } from "./push-filters";

export function matchesReminder(e: AlertEvent, filters: PushFilters) {
  return (
    !!filters.repeatMinutes &&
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
