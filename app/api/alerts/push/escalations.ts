import { env } from "cloudflare:workers";
import type { AlertEvent } from "@/lib/fleet-alerts";
import { readFilters } from "@/lib/push-filters";
import {
  claimEscalations,
  readyEscalations,
  escalationDue,
  type EscalationStatus,
  type StageTimes,
  escalationStatus,
  stepHistory,
  recordStep,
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

async function stageTimes() {
  const { results } = await env.DB.prepare(stepHistory).all<
    EventRow & { level: number; sent: number }
  >();
  const history = new Map<string, StageTimes>();
  for (const r of results) {
    const times = history.get(r.event_id) ?? new Map<number, number>();
    times.set(r.level, r.sent);
    history.set(r.event_id, times);
  }
  return history;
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
  const rules = receivers.map((row) => ({
    filters: readFilters(row.filters),
    since: row.supervisor_since,
  }));
  const [ack, history] = await Promise.all([acknowledgements(), stageTimes()]);
  const states: EscalationStatus[] = [];
  for (const e of active) {
    if (ack.has(e.id)) continue;
    const status = escalationStatus(e, rules, history.get(e.id));
    if (status) states.push(status);
  }
  return states
    .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity))
    .slice(0, 50);
}

async function forward(
  row: Receiver,
  due: string[],
  now: number,
  level: number
) {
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
    escalationLevel: level,
  });
  if (status === "sent") {
    const accepted = Date.now();
    const delivered = JSON.stringify(ready.results.map((r) => r.event_id));
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE fleet_escalation_delivery SET sent=? WHERE push_id=? AND claimed=? AND event_id IN (SELECT value FROM json_each(?))"
      ).bind(accepted, row.id, now, delivered),
      env.DB.prepare(recordStep).bind(level, accepted, delivered),
    ]);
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
        "DELETE FROM fleet_escalation_steps WHERE sent<? AND event_id NOT IN (SELECT value FROM json_each(?))"
      ).bind(cutoff, live),
      env.DB.prepare(
        "DELETE FROM fleet_escalation_ack WHERE confirmed<? AND event_id NOT IN (SELECT value FROM json_each(?))"
      ).bind(cutoff, live),
      env.DB.prepare(
        "DELETE FROM fleet_escalation_delivery WHERE claimed<? AND event_id NOT IN (SELECT value FROM json_each(?))"
      ).bind(cutoff, live),
    ]);
  }
  if (!events.length || !receivers.length) return;
  // Freeze the successful levels for this tick, independent of device order.
  const [ack, history] = await Promise.all([acknowledgements(), stageTimes()]);
  for (const receiver of receivers) {
    const filters = readFilters(receiver.filters);
    const due = events
      .filter(
        (e) =>
          !ack.has(e.id) &&
          (escalationDue(
            e,
            filters,
            receiver.supervisor_since,
            history.get(e.id)
          ) ?? Infinity) <= now
      )
      .map((e) => e.id);
    if (due.length)
      await forward(receiver, due, now, filters.escalationLevel ?? 1);
  }
}
