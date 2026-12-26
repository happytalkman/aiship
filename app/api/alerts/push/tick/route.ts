import { env } from "cloudflare:workers";
import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { digest } from "../../../access";
import { dispatchEscalations } from "../escalations";
import { dispatchReminders } from "../reminders";

export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const key = (env as Cloudflare.Env & { FLEET_CLOCK_KEY?: string })
    .FLEET_CLOCK_KEY;
  return (
    !!key &&
    timingSafeEqual(
      Buffer.from(digest("Bearer " + key)),
      Buffer.from(digest(request.headers.get("Authorization") ?? ""))
    )
  );
}

export async function GET(request: Request) {
  if (!authorized(request)) return new Response(null, { status: 403 });
  const checked = await env.DB.prepare(
    "SELECT checked FROM fleet_repeat_clock WHERE id=1"
  ).first<number>("checked");
  return Response.json(
    { checked },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
export async function POST(request: Request) {
  if (!authorized(request)) return new Response(null, { status: 403 });
  const now = Date.now();
  await Promise.all([dispatchReminders(now), dispatchEscalations(now)]);
  return new Response(null, { status: 204 });
}
