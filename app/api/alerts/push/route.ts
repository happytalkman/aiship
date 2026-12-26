import { Buffer } from "node:buffer";
import { env, waitUntil } from "cloudflare:workers";
import { z } from "zod";
import { digest, sameSite, sessionDigest } from "../../access";
import { pushFilters, readFilters, allPush } from "@/lib/push-filters";
import { subscriptionSchema, alertProfile } from "../profile";
import { activeEvents } from "./reminders";
import { matchesReminder } from "@/lib/repeat";
import { pushKeys, sendTest } from "./send";

export const dynamic = "force-dynamic";
function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
const fail = (error: string, status: number) => reply({ error }, status);

export function GET() {
  const keys = pushKeys();
  return keys
    ? reply({ publicKey: keys.publicKey })
    : fail("푸시 서버 설정을 확인해 주세요.", 503);
}

const input = z.object({
  action: z.enum(["enable", "configure", "disable", "status", "test"]),
  filters: pushFilters.optional(),
  revision: z.number().int().positive().optional(),
  subscription: subscriptionSchema,
});

async function reserve(request: Request, now: number) {
  const source = digest(request.headers.get("cf-connecting-ip") || "local");
  const [, limit] = await env.DB.batch([
    env.DB.prepare("DELETE FROM fleet_push_limits WHERE expires<=?").bind(now),
    env.DB.prepare(
      "INSERT INTO fleet_push_limits VALUES (?,1,?) ON CONFLICT(source) DO UPDATE SET attempts=attempts+1 WHERE attempts<30 RETURNING attempts"
    ).bind(source, now + 300000),
  ]);
  return limit.results.length > 0;
}

export async function POST(request: Request) {
  if (!sameSite(request) || request.headers.get("x-portal") !== "push")
    return fail("포털에서 다시 시도해 주세요.", 403);
  if (
    !request.headers.get("content-type")?.startsWith("application/json") ||
    Number(request.headers.get("content-length") || Infinity) > 96 * 1024
  )
    return fail("요청 형식을 확인해 주세요.", 400);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return fail("푸시 구독과 수신 조건을 확인해 주세요.", 400);
  const { action, subscription } = parsed.data;
  const hash = digest(subscription.endpoint);
  const json = JSON.stringify(subscription);
  const now = Date.now();
  // A device must present its complete subscription, including the auth secret.
  if (action === "disable") {
    await env.DB.prepare(
      "DELETE FROM fleet_push WHERE endpoint_hash=? AND subscription=?"
    )
      .bind(hash, json)
      .run();
    return reply({ enabled: false });
  }
  if (action === "status") {
    const row = await env.DB.prepare(
      "SELECT test_status,test_at,filters,updated FROM fleet_push WHERE endpoint_hash=? AND subscription=?"
    )
      .bind(hash, json)
      .first<{
        test_status: string;
        test_at: number;
        filters: string | null;
        updated: number;
      }>();
    return reply({
      enabled: !!row,
      filters: row ? readFilters(row.filters) : undefined,
      revision: row?.updated,
      test: row && now - row.test_at < 60000 ? row.test_status : null,
    });
  }
  if (!pushKeys()) return fail("푸시 서버 설정을 확인해 주세요.", 503);
  if (!(await reserve(request, now)))
    return fail("요청이 많습니다. 잠시 후 다시 시도해 주세요.", 429);
  const { filters, revision } = parsed.data;
  const identity = filters ? await alertProfile(request, now) : null;
  if (filters?.escalationMinutes && !identity?.admin)
    return fail("상위 관리자 수신은 관리자 로그인 후 지정할 수 있습니다.", 403);
  const actor = identity?.admin;
  if (
    actor?.level &&
    filters?.escalationMinutes &&
    (filters.escalationLevel ?? 1) !== actor.level
  )
    return fail("본인에게 지정된 단계만 등록할 수 있습니다.", 403);
  const owner = filters?.escalationMinutes
    ? (actor?.supervisor_id ?? null)
    : null;
  // Account changes can race a request whose session was already checked.
  const allowed =
    "(? IS NULL OR EXISTS(SELECT 1 FROM fleet_supervisor_accounts WHERE id=? AND enabled=1 AND temporary=0 AND salt=? AND level=? AND EXISTS (SELECT 1 FROM admin_sessions WHERE digest=? AND expires>? AND supervisor_id=fleet_supervisor_accounts.id)))";
  const guard = [
    owner,
    owner,
    actor?.salt ?? null,
    actor?.level ?? null,
    sessionDigest(request),
    Date.now(),
  ];
  const profile = filters?.repeatMinutes ? identity?.profile : null;
  if (action === "configure") {
    if (!filters || !revision) return fail("수신 조건을 확인해 주세요.", 400);
    if (
      await env.DB.prepare(
        "SELECT 1 FROM fleet_push WHERE endpoint_hash=? AND subscription=? AND supervisor_since IS NOT NULL AND (?=0 OR supervisor_id IS NOT ?)"
      )
        .bind(hash, json, actor ? 1 : 0, actor?.supervisor_id ?? null)
        .first()
    )
      return fail(
        "등록한 관리자 계정으로 로그인하거나 이 기기의 푸시를 끈 뒤 다시 등록해 주세요.",
        403
      );
    const keep = filters.repeatMinutes
      ? (await activeEvents())
          .filter((e) => matchesReminder(e, filters))
          .map((e) => e.id)
      : [];
    // Restrict every statement to the old revision. A stale edit cannot reset
    // another tab's schedule or resurrect an acknowledgement.
    const where =
      "SELECT id FROM fleet_push WHERE endpoint_hash=? AND subscription=? AND updated=?";
    const result = await env.DB.batch<{ updated: number }>([
      env.DB.prepare(
        `DELETE FROM fleet_repeat WHERE push_id IN (${where}) AND event_id NOT IN (SELECT value FROM json_each(?))`
      ).bind(hash, json, revision, JSON.stringify(keep)),
      env.DB.prepare(
        `UPDATE fleet_repeat SET due=? WHERE push_id IN (${where})`
      ).bind(now + (filters.repeatMinutes ?? 0) * 60000, hash, json, revision),
      env.DB.prepare(
        "UPDATE fleet_push SET filters=?,repeat_scope=?,supervisor_id=?,supervisor_since=CASE WHEN ?=0 THEN NULL WHEN COALESCE(json_extract(filters,'$.escalationLevel'),1)=? THEN COALESCE(supervisor_since,?) ELSE ? END,updated=MAX(updated+1,?) WHERE endpoint_hash=? AND subscription=? AND updated=? AND " +
          allowed +
          " RETURNING updated"
      ).bind(
        JSON.stringify(filters),
        profile,
        owner,
        filters.escalationMinutes ?? 0,
        filters.escalationLevel ?? 1,
        now,
        now,
        now,
        hash,
        json,
        revision,
        ...guard
      ),
    ]);
    const row = result[2].results[0];
    return row
      ? reply({ enabled: true, filters, revision: row.updated })
      : fail("구독 설정이 변경됐습니다. 알림 창을 다시 열어 주세요.", 409);
  }
  if (action === "enable") {
    try {
      const key = Buffer.from(subscription.keys.p256dh, "base64url");
      if (key[0] !== 4) throw Error();
      await crypto.subtle.importKey(
        "raw",
        key,
        { name: "ECDH", namedCurve: "P-256" },
        false,
        []
      );
    } catch {
      return fail("구독 키가 올바르지 않습니다.", 400);
    }
    await env.DB.prepare(
      "INSERT OR IGNORE INTO fleet_push(endpoint_hash,subscription,updated,filters,repeat_scope,supervisor_since,supervisor_id) SELECT ?,?,?,?,?,?,? WHERE " +
        allowed
    )
      .bind(
        hash,
        json,
        now,
        JSON.stringify(filters ?? allPush),
        profile,
        filters?.escalationMinutes ? now : null,
        owner,
        ...guard
      )
      .run();
    const match = await env.DB.prepare(
      "SELECT updated,filters FROM fleet_push WHERE endpoint_hash=? AND subscription=?"
    )
      .bind(hash, json)
      .first<{ updated: number; filters: string | null }>();
    return match
      ? reply({
          enabled: true,
          revision: match.updated,
          filters: readFilters(match.filters),
        })
      : fail("구독이 변경되었습니다. 다시 연결해 주세요.", 409);
  }
  const result = await env.DB.prepare(
    "UPDATE fleet_push SET test_at=?,test_status='pending' WHERE endpoint_hash=? AND subscription=? AND test_at<?"
  )
    .bind(now, hash, json, now - 30000)
    .run();
  if (!result.meta.changes)
    return fail("구독을 확인하고 30초 후 다시 시도해 주세요.", 429);
  waitUntil(
    sendTest(hash, now).catch(() => console.warn("Fleet push test failed"))
  );
  return reply({ enabled: true, test: "pending" }, 202);
}
