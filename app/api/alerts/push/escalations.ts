import { env } from "cloudflare:workers";
import type { AlertEvent } from "@/lib/fleet-alerts";
import { readFilters } from "@/lib/push-filters";
import {
  claimEscalations,
  readyEscalations,
  escalationDue,
  type EscalationStatus,
} from "@/lib/repeat";
import { activeEvents } from "./reminders";
import { send } from "./send";

type Receiver = {
  id: number;
  updated: number;
  supervisor_since: number;
  filters: string;
  subscription: string;
};
type EventRow = { event_id: string };
async function supervisors() {
  const { results } = await env.DB.prepare(
    "SELECT id,updated,supervisor_since,filters,subscription FROM fleet_push WHERE supervisor_since IS NOT NULL"
  ).all<Receiver>();
  return results;
}
async function acknowledgements() {
  const { results } = await env.DB.prepare(
    "SELECT event_id FROM fleet_escalation_ack"
  ).all<EventRow>();
  return new Set(results.map((e) => e.event_id));
}

// Only invoked by authenticated admin sync. Clearing a list or opening a
// notification is not a duty officer acknowledgement.
export async function adminEscalations(active: AlertEvent[], ids?: string[]) {
  if (!active.length) return [];
  if (ids?.length) {
    const selected = new Set(ids);
    const confirmed = active.filter((e) => selected.has(e.id)).map((e) => e.id);
    if (confirmed.length)
      await env.DB.prepare(
        "INSERT OR IGNORE INTO fleet_escalation_ack(event_id,confirmed) SELECT value,? FROM json_each(?)"
      )
        .bind(Date.now(), JSON.stringify(confirmed))
        .run();
  }
  const receivers = await supervisors();
  if (!receivers.length) return [];
  const ack = await acknowledgements();
  const { results } = await env.DB.prepare(
    "SELECT DISTINCT event_id FROM fleet_escalation_delivery WHERE sent IS NOT NULL"
  ).all<EventRow>();
  const sent = new Set(results.map((e) => e.event_id));
  const states = new Map<string, EscalationStatus>();
  for (const row of receivers) {
    const filters = readFilters(row.filters);
    for (const e of active) {
      if (ack.has(e.id)) continue;
      const due = escalationDue(e, filters, row.supervisor_since);
      if (due !== null && due < (states.get(e.id)?.due ?? Infinity))
        states.set(e.id, { id: e.id, due, sent: sent.has(e.id) });
    }
  }
  return [...states.values()].sort((a, b) => a.due - b.due).slice(0, 50);
}

async function forward(row: Receiver, due: string[], now: number) {
  const { results } = await env.DB.prepare(claimEscalations)
    .bind(now, JSON.stringify(due), row.id, row.updated)
    .all<EventRow>();
  if (!results.length) return;
  // Recheck after the claim in case a concurrent packet or operator resolved it.
  const live = new Set((await activeEvents()).map((e) => e.id));
  const ids = results.map((r) => r.event_id).filter((id) => live.has(id));
  if (!ids.length) return;
  const ready = await env.DB.prepare(readyEscalations)
    .bind(row.id, row.updated, now, JSON.stringify(ids))
    .all<EventRow>();
  if (!ready.results.length) return;
  const status = await send(row, {
    type: "fleet",
    time: now,
    alarm: ready.results.length,
    recovered: 0,
    urgent: true,
    escalation: true,
  });
  if (status === "sent") {
    await env.DB.prepare(
      "UPDATE fleet_escalation_delivery SET sent=? WHERE push_id=? AND claimed=? AND event_id IN (SELECT value FROM json_each(?))"
    )
      .bind(
        Date.now(),
        row.id,
        now,
        JSON.stringify(ready.results.map((r) => r.event_id))
      )
      .run();
  } else if (status === "failed")
    console.warn("Supervisor push failed, retry after lease expires");
}

export async function dispatchEscalations(now: number) {
  const receivers = await supervisors();
  const clean = new Date(now).getUTCMinutes() === 0;
  if (!receivers.length && !clean) return;
  const events = await activeEvents();
  if (clean) {
    // Keep receipts for the entire outage, even after history rotation.
    const live = JSON.stringify(events.map((e) => e.id));
    const cutoff = now - 86400000;
    await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM fleet_escalation_ack WHERE confirmed<? AND event_id NOT IN (SELECT value FROM json_each(?))"
      ).bind(cutoff, live),
      env.DB.prepare(
        "DELETE FROM fleet_escalation_delivery WHERE claimed<? AND event_id NOT IN (SELECT value FROM json_each(?))"
      ).bind(cutoff, live),
    ]);
  }
  if (!events.length || !receivers.length) return;
  const ack = await acknowledgements();
  for (const receiver of receivers) {
    const filters = readFilters(receiver.filters);
    const due = events
      .filter(
        (e) =>
          !ack.has(e.id) &&
          (escalationDue(e, filters, receiver.supervisor_since) ?? Infinity) <=
            now
      )
      .map((e) => e.id);
    if (due.length) await forward(receiver, due, now);
  }
}
