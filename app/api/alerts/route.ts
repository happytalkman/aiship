import {
  cookie,
  alertProfile,
  subscriptionSchema,
  syncRepeats,
} from "./profile";
import { confirmEvents, sessionActor } from "@/lib/supervisors";
import { savePolicy } from "@/lib/all-levels";
import { repeatMinutes } from "@/lib/push-filters";
import { adminEscalations, currentPolicy } from "./push/escalations";
import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { digest, sameSite, sessionDigest } from "../access";
import { simulation } from "../fleet/demo";
import {
  alertHistory,
  alertLimit,
  mergeHistory,
  recordMeasurement,
  type AlertHistory,
  type FleetSnapshot,
} from "@/lib/fleet-alerts";

export const dynamic = "force-dynamic";

const day = 86400000;
const lifetime = 180 * day;
const linkDuration = 5 * 60000;
const generate = () => randomBytes(32).toString("hex");
const input = z
  .object({
    mode: z.enum(["demo", "telemetry"]),
    scope: z.string().max(64).optional(),
    initial: alertHistory.optional(),
    subscription: subscriptionSchema.optional(),
  })
  .and(
    z.discriminatedUnion("action", [
      z.object({ action: z.literal("sync") }),
      z.object({
        action: z.literal("allLevels"),
        minutes: z
          .number()
          .int()
          .refine((n) => n === 0 || repeatMinutes.some((v) => v === n)),
        revision: z.number().int().nonnegative().safe(),
      }),
      z.object({ action: z.literal("issue") }),
      z.object({
        action: z.literal("join"),
        code: z.string().regex(/^[a-f0-9]{16}$/),
      }),
      z.object({ action: z.literal("unlink") }),
      z.object({
        action: z.enum(["read", "clear"]),
        ids: z.array(z.string().max(1024)).min(1).max(alertLimit),
      }),
    ])
  );

function reply(data: object, status = 200, token?: string) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
  });
  if (token !== undefined)
    headers.set(
      "Set-Cookie",
      cookie +
        "=" +
        token +
        "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" +
        (token ? lifetime / 1000 : 0)
    );
  return Response.json(data, { status, headers });
}
const fail = (error: string, status = 400) => reply({ error }, status);
const conflict = () =>
  fail("연결 상태가 변경됐습니다. 다시 동기화해 주세요.", 409);
type Row = { history: string; version: number; updated: number };

async function allowIssue(request: Request, now: number) {
  const source = digest(request.headers.get("cf-connecting-ip") || "local");
  const results = await env.DB.batch([
    env.DB.prepare("DELETE FROM fleet_alert_issuers WHERE expires<=?").bind(
      now
    ),
    env.DB.prepare(
      "DELETE FROM fleet_alert_profiles WHERE updated<? AND id!='admin'"
    ).bind(now - lifetime),
    env.DB.prepare("DELETE FROM fleet_alert_devices WHERE expires<=?").bind(
      now
    ),
    env.DB.prepare(
      "INSERT INTO fleet_alert_issuers VALUES (?,1,?) ON CONFLICT(source) DO UPDATE SET attempts=attempts+1 WHERE attempts<12 RETURNING attempts"
    ).bind(source, now + linkDuration),
  ]);
  return !!results[3].results.length;
}

export async function POST(request: Request) {
  if (!sameSite(request) || request.headers.get("x-portal") !== "alerts")
    return fail("포털에서 다시 시도해 주세요.", 403);
  if (
    !request.headers.get("content-type")?.startsWith("application/json") ||
    Number(request.headers.get("content-length") || Infinity) > 384 * 1024
  )
    return fail("요청 형식을 확인해 주세요.", 413);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("요청 내용이나 연결 코드를 확인해 주세요.");
  const body = parsed.data;
  const now = Date.now();
  const { admin, device, profile } = await alertProfile(request, now);
  let id = profile;
  const { action, mode } = body;
  // Shared alarm state, session-specific authority. An old tab must not
  // confirm a pending alarm on behalf of the next person to sign in.
  const scope = admin
    ? digest("alerts:" + sessionDigest(request))
    : id
      ? digest(id)
      : "local";
  if (action === "allLevels" && (!admin || admin.supervisor_id !== null))
    return fail("포털 관리자만 전체 반복 설정을 변경할 수 있습니다.", 403);
  if (action !== "sync" && scope !== body.scope) return conflict();
  if (admin && ["issue", "join", "unlink"].includes(action))
    return fail("관리자는 같은 계정으로 로그인해 주세요.", 403);
  if (action === "unlink") {
    if (device && id)
      await env.DB.batch([
        env.DB.prepare(
          "DELETE FROM fleet_alert_devices WHERE token_hash=?"
        ).bind(device),
        env.DB.prepare(
          "UPDATE fleet_alert_profiles SET code_hash=NULL,code_until=NULL WHERE id=?"
        ).bind(id),
      ]);
    await syncRepeats(null, body.subscription);
    return reply({ scope: "local" }, 200, "");
  }
  const ids =
    body.action === "read" || body.action === "clear" ? body.ids : undefined;
  if (!id && (action === "sync" || ids)) {
    const repeating = await syncRepeats(null, body.subscription, ids);
    return reply({ scope: "local", repeating });
  }
  if (action === "issue" && !(await allowIssue(request, now)))
    return fail("코드 발급이 많습니다. 5분 후 다시 시도해 주세요.", 429);
  const fresh = action === "issue" && !id;
  if (fresh) id = generate();
  if (!id && action !== "join") return conflict();
  const object = await env.BUCKET.get("telemetry/fleet.json");
  if (!!object !== (mode === "telemetry"))
    return fail("관제 자료가 전환됐습니다. 화면을 새로고침해 주세요.", 409);
  if (action === "join") {
    if (id) return conflict();
    // Claim and invalidate in one statement, including concurrent redeemers.
    id = await env.DB.prepare(
      "UPDATE fleet_alert_profiles SET code_hash=NULL,code_until=NULL WHERE code_hash=? AND code_until>? AND id!='admin' RETURNING id"
    )
      .bind(digest(body.code), now)
      .first<string>("id");
    if (!id)
      return fail(
        "코드가 올바르지 않거나 만료됐습니다. 새 코드를 발급해 주세요."
      );
  }
  if (!id) return conflict();
  const fleet: FleetSnapshot = object
    ? await object.json<FleetSnapshot>()
    : simulation(now);
  const measuredAt = Date.parse(fleet.measuredAt);
  if (body.action === "allLevels") {
    const saved = await env.DB.prepare(savePolicy)
      .bind(body.minutes, Math.max(now, body.revision + 1), body.revision)
      .first();
    if (!saved)
      return fail(
        "다른 관리자가 설정을 변경했습니다. 최신 설정을 확인해 주세요.",
        409
      );
  }
  if (admin && object && body.action === "read") {
    const known = new Set(
      [...(fleet.activeUrgent ?? []), ...(fleet.alertEvents ?? [])]
        .filter((e) => e.severity === "긴급" && !e.label.endsWith("복구"))
        .map((e) => e.id)
    );
    const confirmed = [...new Set(body.ids.filter((id) => known.has(id)))];
    if (confirmed.length) {
      if (!admin.display_name || !admin.affiliation)
        return fail(
          "포털 관리에서 본인 이름과 소속을 등록하거나 개인 계정으로 로그인해 주세요.",
          403
        );
      const key = sessionDigest(request);
      const at = Date.now();
      const [valid] = await env.DB.batch([
        env.DB.prepare(sessionActor).bind(key, at),
        env.DB.prepare(confirmEvents).bind(
          at,
          key,
          at,
          JSON.stringify(confirmed)
        ),
      ]);
      if (!valid.results.length) return conflict();
    }
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await env.DB.prepare(
      "SELECT history,version,updated FROM fleet_alert_profiles WHERE id=?"
    )
      .bind(id)
      .first<Row>();
    if (!row && !fresh && !admin) return conflict();
    // Bootstrap only an empty profile. A stale client cannot overwrite the
    // shared history with its own browser cache after another device clears it.
    const initial =
      body.initial?.mode === mode &&
      body.initial.measuredAt <= measuredAt &&
      body.initial.items.every((item) => item.time <= body.initial!.measuredAt)
        ? body.initial
        : undefined;
    const previous: AlertHistory | undefined = row
      ? JSON.parse(row.history)
      : initial;
    if (previous?.mode === "telemetry" && mode === "demo") return conflict();
    const events = object
      ? fleet.alertEvents
      : previous?.mode === "demo" && previous.measuredAt < measuredAt
        ? recordMeasurement(simulation(previous.measuredAt), {
            mode,
            serverTime: now,
            fleet,
          }).alertEvents
        : [];
    // Include the full retained R2 journal on first connection, keeping
    // matching acknowledgements from the original browser.
    const history = mergeHistory(
      !row && object && previous
        ? { ...previous, measuredAt: Number.MIN_SAFE_INTEGER }
        : previous,
      mode,
      measuredAt,
      events ?? [],
      body.action === "read" || body.action === "clear" ? body : undefined
    );
    const json = JSON.stringify(history);
    // Do not write identical snapshots on every poll. Replay mutations against
    // the latest version if another operator committed between SELECT and UPDATE.
    if (!row) {
      const insert = await env.DB.prepare(
        "INSERT OR IGNORE INTO fleet_alert_profiles(id,history,updated) VALUES (?,?,?)"
      )
        .bind(id, json, now)
        .run();
      if (!insert.meta.changes) continue;
    } else if (
      (row.history !== json &&
        (mode === "telemetry" ||
          events?.length ||
          action === "read" ||
          action === "clear")) ||
      now - row.updated > day
    ) {
      const result = await env.DB.prepare(
        "UPDATE fleet_alert_profiles SET history=?,version=version+1,updated=? WHERE id=? AND version=?"
      )
        .bind(json, now, id, row.version)
        .run();
      if (!result.meta.changes) continue;
    }
    const code =
      action === "issue" ? randomBytes(8).toString("hex") : undefined;
    if (code)
      await env.DB.prepare(
        "UPDATE fleet_alert_profiles SET code_hash=?,code_until=? WHERE id=?"
      )
        .bind(digest(code), now + linkDuration, id)
        .run();
    const newToken = fresh || action === "join" ? generate() : undefined;
    if (newToken)
      await env.DB.prepare("INSERT INTO fleet_alert_devices VALUES (?,?,?)")
        .bind(digest(newToken), id, now + lifetime)
        .run();
    const allLevels = admin ? await currentPolicy() : undefined;
    return reply(
      {
        allLevels,
        escalations:
          allLevels && object
            ? await adminEscalations(fleet.activeUrgent ?? [], allLevels)
            : undefined,
        repeating: await syncRepeats(id, body.subscription, ids),
        scope: admin ? scope : digest(id),
        operator: admin
          ? {
              username: admin.username,
              name: admin.display_name,
              affiliation: admin.affiliation,
              level: admin.level,
            }
          : undefined,
        kind: admin ? "admin" : "linked",
        items: history.items,
        code,
      },
      200,
      newToken
    );
  }
  return conflict();
}
