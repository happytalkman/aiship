import { env } from "cloudflare:workers";
import { adminOnly } from "../../access";
import type { FleetSnapshot } from "@/lib/fleet-alerts";
import { stepHistory } from "@/lib/repeat";
import {
  latestEvents,
  recentIncidents,
  combineHistory,
  roundTotals,
  type Incident,
  type Step,
  type Receipt,
  type Totals,
} from "@/lib/emergency-history";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async () => {
  const object = await env.BUCKET.get("telemetry/fleet.json");
  const snapshot = await object?.json<FleetSnapshot>();
  const active = snapshot?.activeUrgent ?? [];
  const saved = await env.DB.prepare(latestEvents).all<Incident>();
  const events = recentIncidents(
    saved.results,
    snapshot?.alertEvents ?? [],
    active
  );
  const ids = JSON.stringify(events.map((e) => e.id));
  const [steps, ack, counts] = await env.DB.batch([
    env.DB.prepare(
      `SELECT h.*,s.devices FROM (${stepHistory}) h LEFT JOIN fleet_escalation_steps s
  ON h.event_id=s.event_id AND h.level=s.level WHERE h.event_id IN (SELECT value FROM json_each(?))`
    ).bind(ids),
    env.DB.prepare(
      "SELECT event_id,confirmed,username,supervisor_level,display_name,affiliation FROM fleet_escalation_ack WHERE event_id IN (SELECT value FROM json_each(?))"
    ).bind(ids),
    env.DB.prepare(roundTotals).bind(ids),
  ]);
  return Response.json(
    {
      records: combineHistory(
        events,
        active,
        steps.results as Step[],
        ack.results as Receipt[],
        counts.results as Totals[]
      ),
    },
    { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } }
  );
}, true);
