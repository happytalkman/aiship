import { retainedActions } from "@/lib/emergency-actions";
import { env } from "cloudflare:workers";
import type { AlertEvent } from "@/lib/fleet-alerts";
import { recordRound, recentIds } from "@/lib/emergency-history";
import { readFilters } from "@/lib/push-filters";
import {
  claimEscalations,
  readyEscalations,
  escalationDue,
  type EscalationStatus,
  type StageTimes,
  escalationStatus,
  eligible,
  stepHistory,
  recordStep,
} from "@/lib/repeat";
import { activeEvents } from "./reminders";
import { send } from "./send";
import {
  type AllLevelsPolicy,
  disabledPolicy,
  claimRound,
  readyRound,
  repeatWindow,
} from "@/lib/all-levels";

export async function currentPolicy() {
  return (
    (await env.DB.prepare(
      "SELECT minutes,updated FROM fleet_escalation_policy WHERE id=1"
    ).first<AllLevelsPolicy>()) ?? disabledPolicy
  );
}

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

export async function adminEscalations(
  active: AlertEvent[],
  policy: AllLevelsPolicy
) {
  if (!active.length) return [];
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
    if (!status) continue;
    if (
      status.sentLevel === 3 &&
      rules.some((r) => eligible(e, r.filters, r.since))
    ) {
      status.allLevelsDue = repeatWindow(
        status.sentAt,
        policy,
        Date.now()
      )?.next;
    }
    states.push(status);
  }
  return states
    .sort(
      (a, b) =>
        (a.due ?? a.allLevelsDue ?? Infinity) -
        (b.due ?? b.allLevelsDue ?? Infinity)
    )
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

async function repeatToDevice(
  row: Receiver,
  pending: { id: string; due: number }[],
  policy: AllLevelsPolicy,
  now: number
) {
  const claimed = await env.DB.prepare(claimRound)
    .bind(JSON.stringify(pending), policy.updated, row.id, row.updated)
    .all<EventRow & { scheduled: number }>();
  if (!claimed.results.length) return;
  const live = new Set((await activeEvents()).map((e) => e.id));
  const remaining = claimed.results.filter((e) => live.has(e.event_id));
  if (!remaining.length) return;
  // The previous fetch may have raced an acknowledgement, unsubscribe or policy edit.
  const ready = await env.DB.prepare(readyRound)
    .bind(policy.updated, JSON.stringify(remaining), row.id, row.updated)
    .all<EventRow>();
  if (!ready.results.length) return;
  const status = await send(
    row,
    {
      type: "fleet",
      time: now,
      alarm: ready.results.length,
      recovered: 0,
      urgent: true,
      reminder: true,
      allLevels: true,
    },
    now + 60000
  );
  if (status === "sent") {
    const ids = new Set(ready.results.map((r) => r.event_id));
    const delivered = remaining.filter((r) => ids.has(r.event_id));
    await env.DB.prepare(recordRound)
      .bind(
        Date.now(),
        JSON.stringify(delivered),
        readFilters(row.filters).escalationLevel ?? 1
      )
      .run()
      .catch(() => console.warn("Repeat history write failed"));
  } else if (status === "failed")
    console.warn("All-level push failed, retry at the next interval");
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
    const retained = `SELECT * FROM (${recentIds}) UNION ${retainedActions}`;
    await env.DB.batch([
      env.DB.prepare(
        `DELETE FROM fleet_emergency_log WHERE detected<? AND event_id NOT IN (SELECT value FROM json_each(?)) AND event_id NOT IN (${retained})`
      ).bind(cutoff, live),
      env.DB.prepare(
        `DELETE FROM fleet_escalation_rounds WHERE sent<? AND event_id NOT IN (SELECT value FROM json_each(?)) AND event_id NOT IN (${retained})`
      ).bind(cutoff, live),
      env.DB.prepare(
        "DELETE FROM fleet_escalation_repeat WHERE scheduled<? AND event_id NOT IN (SELECT value FROM json_each(?))"
      ).bind(cutoff, live),
      env.DB.prepare(
        `DELETE FROM fleet_escalation_steps WHERE sent<? AND event_id NOT IN (SELECT value FROM json_each(?)) AND event_id NOT IN (${retained})`
      ).bind(cutoff, live),
      env.DB.prepare(
        `DELETE FROM fleet_escalation_ack WHERE confirmed<? AND event_id NOT IN (SELECT value FROM json_each(?)) AND event_id NOT IN (${retained})`
      ).bind(cutoff, live),
      env.DB.prepare(
        "DELETE FROM fleet_escalation_delivery WHERE claimed<? AND event_id NOT IN (SELECT value FROM json_each(?))"
      ).bind(cutoff, live),
    ]);
  }
  if (!events.length || !receivers.length) return;
  // Freeze the successful levels for this tick, independent of device order.
  const [ack, history, policy] = await Promise.all([
    acknowledgements(),
    stageTimes(),
    currentPolicy(),
  ]);
  const candidates = events
    .filter((e) => !ack.has(e.id))
    .map((e) => {
      const times = history.get(e.id);
      return { e, times, round: repeatWindow(times?.get(3), policy, now)?.due };
    });
  for (const receiver of receivers) {
    const filters = readFilters(receiver.filters);
    const due: string[] = [];
    const rounds: { id: string; due: number }[] = [];
    for (const { e, times, round } of candidates) {
      if (round !== undefined) {
        // Once the common interval starts, suppress any late individual
        // stage-three push for this event on this same device.
        if (eligible(e, filters, receiver.supervisor_since))
          rounds.push({ id: e.id, due: round });
      } else if (
        (escalationDue(e, filters, receiver.supervisor_since, times) ??
          Infinity) <= now
      ) {
        due.push(e.id);
      }
    }
    if (due.length)
      await forward(receiver, due, now, filters.escalationLevel ?? 1);
    if (rounds.length) await repeatToDevice(receiver, rounds, policy, now);
  }
}
