export type AllLevelsPolicy = { minutes: number; updated: number };
export const disabledPolicy: AllLevelsPolicy = { minutes: 0, updated: 0 };

// A concurrent edit must not silently undo another administrator's change.
export const savePolicy = `
 INSERT INTO fleet_escalation_policy(id,minutes,updated)
 SELECT 1,?,? WHERE COALESCE((SELECT updated FROM fleet_escalation_policy WHERE id=1),0)=?
 ON CONFLICT(id) DO UPDATE SET minutes=excluded.minutes,updated=excluded.updated
 RETURNING minutes,updated`;

// All devices share the same deadlines. Skip missed intervals rather than
// replaying them after a scheduler outage. Editing the policy restarts the wait.
export function repeatWindow(
  third: number | undefined,
  policy: AllLevelsPolicy,
  now: number
) {
  if (third === undefined || !policy.minutes) return;
  const anchor = Math.max(third, policy.updated);
  const period = policy.minutes * 60000;
  const round = Math.max(0, Math.floor((now - anchor) / period));
  return {
    due: round ? anchor + round * period : undefined,
    next: anchor + (round + 1) * period,
  };
}

// One watermark per device and incident, regardless of the number of rounds.
export const claimRound = `
 INSERT INTO fleet_escalation_repeat(push_id,event_id,scheduled)
 SELECT p.id, json_extract(j.value,'$.id'),json_extract(j.value,'$.due')
 FROM fleet_push p CROSS JOIN json_each(?) j
 JOIN fleet_escalation_policy c ON c.id=1 AND c.minutes>0 AND c.updated=?
 JOIN fleet_escalation_steps s ON s.event_id=json_extract(j.value,'$.id') AND s.level=3
 WHERE p.id=? AND p.updated=? AND p.supervisor_since IS NOT NULL
 AND json_extract(j.value,'$.due') >= MAX(c.updated,s.sent)+c.minutes*60000
 AND NOT EXISTS(SELECT 1 FROM fleet_escalation_ack a WHERE a.event_id=s.event_id)
 ON CONFLICT(push_id,event_id) DO UPDATE SET scheduled=excluded.scheduled
 WHERE scheduled<excluded.scheduled
 RETURNING event_id,scheduled`;

export const readyRound = `
 SELECT r.event_id FROM fleet_escalation_repeat r
 JOIN fleet_push p ON p.id=r.push_id
 JOIN fleet_escalation_policy c ON c.id=1 AND c.minutes>0 AND c.updated=?
 JOIN json_each(?) j ON r.event_id=json_extract(j.value,'$.event_id')
   AND r.scheduled=json_extract(j.value,'$.scheduled')
 WHERE p.id=? AND p.updated=? AND p.supervisor_since IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM fleet_escalation_ack a WHERE a.event_id=r.event_id)`;
