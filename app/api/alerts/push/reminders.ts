import { env } from "cloudflare:workers";
import { readFilters } from "@/lib/push-filters";
import { recordDuty } from "@/lib/emergency-history";
import { matchesReminder, claimDue } from "@/lib/repeat";
import type { AlertEvent, FleetSnapshot } from "@/lib/fleet-alerts";
import { send, pushKeys } from "./send";

export async function activeEvents() {
  const data = await env.BUCKET.get("telemetry/fleet.json");
  return (await data?.json<FleetSnapshot>())?.activeUrgent ?? [];
}

type Row = {
  id: number;
  subscription: string;
  filters: string;
  updated: number;
};
export async function dispatchReminders(now: number) {
  if (!pushKeys()) throw new Error("Missing push configuration");
  let active: Map<string, AlertEvent> | undefined;
  let failed = 0;
  for (;;) {
    const { results } = await env.DB.prepare(
      `SELECT id,subscription,filters,updated FROM fleet_push
      WHERE id IN (SELECT push_id FROM fleet_repeat WHERE due<=? ORDER BY due LIMIT 100)
      LIMIT 5`
    )
      .bind(now)
      .all<Row>();
    if (!results.length) break;
    active ??= new Map((await activeEvents()).map((e) => [e.id, e]));
    const live = active;
    await Promise.all(
      results.map(async (row) => {
        const filters = readFilters(row.filters);
        const interval = filters.repeatMinutes ?? 1;
        const next =
          Math.max(Math.floor(now / 60000) * 60000, now - 5000) +
          interval * 60000;
        const { results: claimed } = await env.DB.prepare(claimDue)
          .bind(next, row.id, now, row.updated)
          .all<{ event_id: string }>();
        const stale: string[] = [];
        for (const { event_id } of claimed) {
          const e = live.get(event_id);
          if (!e || !matchesReminder(e, filters)) stale.push(event_id);
        }
        if (stale.length)
          await env.DB.prepare(
            "DELETE FROM fleet_repeat WHERE push_id=? AND due=? AND event_id IN (SELECT value FROM json_each(?))"
          )
            .bind(row.id, next, JSON.stringify(stale))
            .run();
        if (claimed.length === stale.length) return;
        const ready = await env.DB.prepare(
          `SELECT r.event_id FROM fleet_repeat r JOIN fleet_push p ON p.id=r.push_id
        WHERE p.id=? AND p.updated=? AND r.due=? AND r.event_id IN (SELECT value FROM json_each(?))`
        )
          .bind(
            row.id,
            row.updated,
            next,
            JSON.stringify(claimed.map((c) => c.event_id))
          )
          .all<{ event_id: string }>();
        if (!ready.results.length) return;
        const status = await send(
          row,
          {
            type: "fleet",
            urgent: true,
            reminder: true,
            time: now,
            alarm: ready.results.length,
            recovered: 0,
          },
          Math.min(next, Date.now() + 60000)
        );
        if (status === "failed") failed++;
        if (status === "sent")
          await env.DB.prepare(recordDuty)
            .bind(
              Date.now(),
              JSON.stringify(ready.results.map((r) => r.event_id))
            )
            .run()
            .catch(() => console.warn("Repeat history write failed"));
      })
    );
  }
  await env.DB.prepare(
    "INSERT INTO fleet_repeat_clock(id,checked) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET checked=MAX(checked,excluded.checked)"
  )
    .bind(now)
    .run();
  if (failed) console.warn("Reminder delivery failures", failed);
}
