import { env } from "cloudflare:workers";
import { adminOnly, sessionDigest } from "../../access";
import {
  actionRequest,
  receiptDetails,
  saveAction,
  priorActions,
  currentActions,
  type ActionRecord,
} from "@/lib/emergency-actions";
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

function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
  });
}
export const GET = adminOnly(async (request) => {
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
  const older = await env.DB.prepare(
    `SELECT l.event_id AS id,ship,detail,label,occurred AS time,detected AS detectedAt,
    duty_count AS dutyCount,duty_last AS dutyLast FROM fleet_emergency_log l JOIN (${currentActions}) c ON c.event_id=l.event_id
    WHERE l.event_id NOT IN (SELECT value FROM json_each(?))
    ORDER BY c.status='조치 완료',c.updated DESC,l.event_id LIMIT 50`
  )
    .bind(ids)
    .all<Incident>();
  events.push(...older.results);
  const allIds = JSON.stringify(events.map((e) => e.id));
  const [steps, ack, counts] = await env.DB.batch([
    env.DB.prepare(
      `SELECT h.*,s.devices FROM (${stepHistory}) h LEFT JOIN fleet_escalation_steps s
  ON h.event_id=s.event_id AND h.level=s.level WHERE h.event_id IN (SELECT value FROM json_each(?))`
    ).bind(allIds),
    env.DB.prepare(receiptDetails).bind(
      sessionDigest(request),
      Date.now(),
      allIds
    ),
    env.DB.prepare(roundTotals).bind(allIds),
  ]);
  return reply({
    records: combineHistory(
      events,
      active,
      steps.results as Step[],
      ack.results as Receipt[],
      counts.results as Totals[]
    ),
  });
}, true);

export const POST = adminOnly(async (request) => {
  if (
    request.headers.get("x-portal") !== "alerts" ||
    !request.headers.get("content-type")?.startsWith("application/json") ||
    Number(request.headers.get("content-length") || Infinity) > 16384
  )
    return reply({ error: "관제 알림에서 다시 시도해 주세요." }, 403);
  const parsed = actionRequest.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return reply(
      { error: "처리 상태와 조치 내용(1~1,000자)을 확인해 주세요." },
      400
    );
  const body = parsed.data;
  if (body.action === "changes") {
    const { results } = await env.DB.prepare(priorActions)
      .bind(body.eventId, body.confirmed, body.before)
      .all<ActionRecord>();
    return reply({ changes: results });
  }
  const now = Date.now();
  const key = sessionDigest(request);
  const saved = await env.DB.prepare(saveAction)
    .bind(
      key,
      now,
      body.status,
      body.note,
      now,
      body.eventId,
      body.confirmed,
      body.revision
    )
    .first<ActionRecord>();
  if (saved) return reply({ saved });
  const receipt = await env.DB.prepare(receiptDetails)
    .bind(key, Date.now(), JSON.stringify([body.eventId]))
    .first<Receipt>();
  if (!receipt?.editable)
    return reply({ error: "최초 확인자만 조치를 등록할 수 있습니다." }, 403);
  return reply(
    {
      error:
        "다른 기기에서 기록이 변경됐습니다. 최신 이력을 확인한 뒤 다시 작성해 주세요.",
    },
    409
  );
}, true);
