import { adminOnly } from "../access";
import { env } from "cloudflare:workers";
import {
  fleetLimit,
  futureTolerance,
  fleetSchema,
  type Fleet,
  type Report,
} from "@/lib/fleet";
import { simulation } from "./demo";

export const dynamic = "force-dynamic";
const key = "telemetry/fleet.json";
export async function GET() {
  const object = await env.BUCKET.get(key);
  const serverTime = Date.now();
  const report: Report = object
    ? { mode: "telemetry", fleet: await object.json<Fleet>(), serverTime }
    : { mode: "demo", fleet: simulation(serverTime), serverTime };
  return Response.json(report, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

// Never let delayed packets replace a newer observation.
export const PUT = adminOnly(async (request: Request) => {
  if (
    request.headers.get("x-portal") !== "fleet" ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    return new Response(null, { status: 415 });
  const size = Number(request.headers.get("content-length"));
  if (!size || size > fleetLimit) return new Response(null, { status: 413 });
  const result = fleetSchema.safeParse(await request.json().catch(() => null));
  if (
    !result.success ||
    Date.parse(result.data.measuredAt) > Date.now() + futureTolerance
  )
    return new Response(null, { status: 400 });
  const previous = await env.BUCKET.head(key);
  // A manual import is approved against the snapshot seen in the preview.
  const base = request.headers.get("x-fleet-base");
  if (
    base !== null &&
    base !== (previous ? previous.customMetadata?.time : "demo")
  )
    return new Response(null, { status: 409 });
  const time = Date.parse(result.data.measuredAt);
  if (previous && Number(previous.customMetadata?.time) >= time)
    return new Response(null, { status: 409 });
  const saved = await env.BUCKET.put(key, JSON.stringify(result.data), {
    customMetadata: { time: String(time) },
    onlyIf: previous
      ? { etagMatches: previous.etag }
      : { etagDoesNotMatch: "*" },
  });
  return new Response(null, { status: saved ? 204 : 409 });
});
