import { Buffer } from "node:buffer";
import { env, waitUntil } from "cloudflare:workers";
import { z } from "zod";
import { digest, sameSite } from "../../access";
import { providerEndpoint } from "@/lib/fleet-push";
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
  action: z.enum(["enable", "disable", "status", "test"]),
  subscription: z.object({
    endpoint: z.string().max(2048).refine(providerEndpoint),
    expirationTime: z.number().nullable().default(null),
    keys: z.object({
      auth: z.string().regex(/^[\w-]{22}$/),
      p256dh: z.string().regex(/^[\w-]{87}$/),
    }),
  }),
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
    Number(request.headers.get("content-length") || Infinity) > 4096
  )
    return fail("요청 형식을 확인해 주세요.", 400);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return fail("이 브라우저의 푸시 구독을 지원하지 않습니다.", 400);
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
      "SELECT test_status,test_at FROM fleet_push WHERE endpoint_hash=? AND subscription=?"
    )
      .bind(hash, json)
      .first<{ test_status: string; test_at: number }>();
    return reply({
      enabled: !!row,
      test: row && now - row.test_at < 60000 ? row.test_status : null,
    });
  }
  if (!pushKeys()) return fail("푸시 서버 설정을 확인해 주세요.", 503);
  if (!(await reserve(request, now)))
    return fail("요청이 많습니다. 잠시 후 다시 시도해 주세요.", 429);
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
      "INSERT OR IGNORE INTO fleet_push(endpoint_hash,subscription,updated) VALUES (?,?,?)"
    )
      .bind(hash, json, now)
      .run();
    const match = await env.DB.prepare(
      "SELECT 1 FROM fleet_push WHERE endpoint_hash=? AND subscription=?"
    )
      .bind(hash, json)
      .first();
    return match
      ? reply({ enabled: true })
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
