import { z } from "zod";
import { sessionActor } from "./supervisors.ts";

export const actionStatuses = ["조치 중", "보류", "조치 완료"] as const;
export type ActionStatus = (typeof actionStatuses)[number];
export type ActionRecord = {
  event_id: string;
  revision: number;
  note: string;
  status: ActionStatus;
  updated: number;
  completed: number | null;
};

const incident = z.object({
  eventId: z.string().min(1).max(1024),
  confirmed: z.number().int().nonnegative().safe(),
});
export const actionRequest = z.discriminatedUnion("action", [
  incident
    .extend({
      action: z.literal("save"),
      revision: z.number().int().nonnegative().safe(),
      status: z.enum(actionStatuses),
      note: z
        .string()
        .trim()
        .min(1)
        .max(1000)
        .refine((s) => !s.includes("\u0000")),
    })
    .strict(),
  incident
    .extend({
      action: z.literal("changes"),
      before: z.number().int().positive().safe(),
    })
    .strict(),
]);

// The single portal account and pre-account legacy receipts both have a null
// supervisor ID. Only named receipts from the personal-account era are editable.
const sameActor = `a.supervisor_id IS p.supervisor_id AND a.display_name IS NOT NULL
 AND a.affiliation IS NOT NULL AND p.temporary=0`;
const latest = `LEFT JOIN fleet_emergency_actions r ON r.event_id=a.event_id AND r.revision=(
 SELECT MAX(revision) FROM fleet_emergency_actions WHERE event_id=a.event_id)`;

export const receiptDetails = `
 SELECT a.event_id,a.confirmed,a.username,a.supervisor_level,a.display_name,a.affiliation,
 (${sameActor}) AS editable,r.revision,r.status,r.note,r.updated,r.completed
 FROM fleet_escalation_ack a CROSS JOIN (${sessionActor}) p ${latest}
 WHERE a.event_id IN (SELECT value FROM json_each(?))`;

// Authorize and append in one statement. Never accept client-supplied times
// or attribution. A completed note correction keeps the original timestamp.
export const saveAction = `
 INSERT INTO fleet_emergency_actions(event_id,revision,status,note,updated,completed)
 SELECT a.event_id,COALESCE(r.revision,0)+1,d.status,d.note,d.stamp,
 CASE WHEN d.status='조치 완료' THEN COALESCE(r.completed,d.stamp) END
 FROM fleet_escalation_ack a CROSS JOIN (${sessionActor}) p
 CROSS JOIN (SELECT ? AS status,? AS note,? AS stamp) d ${latest}
 WHERE ${sameActor} AND a.event_id=? AND a.confirmed=? AND COALESCE(r.revision,0)=?
 AND d.stamp>=COALESCE(r.updated,a.confirmed)
 RETURNING event_id,revision,status,note,updated,completed`;
export const priorActions = `
 SELECT r.* FROM fleet_emergency_actions r JOIN fleet_escalation_ack a ON a.event_id=r.event_id
 WHERE r.event_id=? AND a.confirmed=? AND r.revision<? ORDER BY r.revision DESC LIMIT 10`;

// Keep ongoing work reachable when the latest 50 alarms rotate or recover.
export const currentActions = `
 SELECT a.event_id,r.updated,r.status FROM fleet_escalation_ack a ${latest}
 WHERE r.revision IS NOT NULL`;
export const retainedActions = `
 SELECT event_id FROM (${currentActions}) WHERE status!='조치 완료'
 UNION SELECT event_id FROM (${currentActions} ORDER BY r.updated DESC,a.event_id LIMIT 50)`;
