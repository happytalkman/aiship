import { env } from "cloudflare:workers";
import { matchesReminder } from "@/lib/repeat";
import {
  pushDeadline,
  readFilters,
  type PushFilters,
} from "@/lib/push-filters";
import type { AlertEvent } from "@/lib/fleet-alerts";
import { deliver, planPush, type Notice } from "@/lib/fleet-push";

export function pushKeys() {
  const { PUSH_PUBLIC_KEY: publicKey, PUSH_PRIVATE_KEY: privateKey } =
    env as Cloudflare.Env & {
      PUSH_PUBLIC_KEY?: string;
      PUSH_PRIVATE_KEY?: string;
    };
  return publicKey && privateKey
    ? { publicKey, privateKey, subject: "https://aiship.codeface.co" }
    : null;
}
type Device = { id: number; subscription: string; updated: number };

export async function send(row: Device, notice: Notice, deadline?: number) {
  const keys = pushKeys();
  if (!keys) return "failed";
  const status = await deliver(
    JSON.parse(row.subscription),
    keys,
    notice,
    fetch,
    deadline
  );
  if (status === "expired") {
    await env.DB.prepare("DELETE FROM fleet_push WHERE id=? AND updated=?")
      .bind(row.id, row.updated)
      .run();
  }
  return status;
}

export async function sendTest(hash: string, at: number) {
  await new Promise((resolve) => setTimeout(resolve, 10000));
  const row = await env.DB.prepare(
    "SELECT id,subscription,updated FROM fleet_push WHERE endpoint_hash=? AND test_at=?"
  )
    .bind(hash, at)
    .first<Device>();
  if (!row) return;
  const status = await send(row, { type: "test" });
  await env.DB.prepare(
    "UPDATE fleet_push SET test_status=? WHERE id=? AND test_at=?"
  )
    .bind(status, row.id, at)
    .run();
}

async function enqueue(
  id: number,
  updated: number,
  events: AlertEvent[],
  filters: PushFilters,
  now: number
) {
  if (!filters.repeatMinutes) return;
  const ids = events
    .filter((e) => matchesReminder(e, filters))
    .map((e) => e.id);
  if (!ids.length) return;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO fleet_repeat(push_id,event_id,due)
    SELECT fleet_push.id,value,? FROM fleet_push CROSS JOIN json_each(?) AS events
    WHERE fleet_push.id=? AND updated=?`
  )
    .bind(now + filters.repeatMinutes * 60000, JSON.stringify(ids), id, updated)
    .run();
}

export async function broadcast(
  events: AlertEvent[],
  time: number,
  cutoff: number,
  urgent: AlertEvent[]
) {
  if (!pushKeys()) return;
  const fresh = urgent.filter((e) => e.observedAt === time);
  let cursor = 0;
  let failed = 0;
  for (;;) {
    const { results } = await env.DB.prepare(
      "SELECT id,subscription,updated,filters FROM fleet_push WHERE id>? AND updated<=? ORDER BY id LIMIT 40"
    )
      .bind(cursor, cutoff)
      .all<Device & { filters: string | null }>();
    for (let i = 0; i < results.length; i += 5) {
      const batch = await Promise.allSettled(
        results.slice(i, i + 5).map(async (row) => {
          const filters = readFilters(row.filters);
          // Use the server's dispatch time for every device in this batch.
          // Delayed telemetry can have a much older measurement timestamp.
          const deadline = pushDeadline(filters.hours, cutoff);
          let failed = false;
          if (filters.repeatMinutes) {
            try {
              await enqueue(row.id, row.updated, fresh, filters, cutoff);
            } catch {
              failed = true;
            } // Still attempt the immediate alert.
          }
          for (const job of planPush(events, time, filters, deadline)) {
            const status = await send(row, job.notice, job.deadline);
            if (status === "expired") return status;
            if (status === "failed") failed = true;
          }
          return failed ? "failed" : "done";
        })
      );
      failed += batch.filter(
        (r) => r.status === "rejected" || r.value === "failed"
      ).length;
    }
    if (results.length < 40) break;
    cursor = results[results.length - 1].id;
  }
  if (failed) console.warn("Fleet push delivery failures", failed);
}
