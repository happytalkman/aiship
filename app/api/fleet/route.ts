import { adminOnly } from "../access";
import { rememberEvents } from "@/lib/emergency-history";
import { broadcast } from "../alerts/push/send";
import { env, waitUntil } from "cloudflare:workers";
import {
  fleetLimit,
  futureTolerance,
  fleetSchema,
  type Report,
} from "@/lib/fleet";
import { prepareMeasurement, type FleetSnapshot } from "@/lib/fleet-alerts";
import { simulation } from "./demo";

export const dynamic = "force-dynamic";
const key = "telemetry/fleet.json";
export async function GET() {
  const object = await env.BUCKET.get(key);
  const serverTime = Date.now();
  const snapshot = await object?.json<FleetSnapshot>();
  const report: Report = snapshot
    ? {
        mode: "telemetry",
        fleet: { measuredAt: snapshot.measuredAt, vessels: snapshot.vessels },
        serverTime,
        activeUrgent: snapshot.activeUrgent,
      }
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
  const previous = await env.BUCKET.get(key);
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
  // Keep the journal and measurement in the same conditional R2 write.
  const { snapshot, incoming } = prepareMeasurement(
    await previous?.json<FleetSnapshot>(),
    {
      mode: "telemetry",
      fleet: result.data,
      serverTime: Date.now(),
    }
  );
  const saved = await env.BUCKET.put(key, JSON.stringify(snapshot), {
    customMetadata: { time: String(time) },
    onlyIf: previous
      ? { etagMatches: previous.etag }
      : { etagDoesNotMatch: "*" },
  });
  if (saved && incoming.length) {
    const emergencies = incoming.filter((e) => e.detectedAt !== undefined);
    if (emergencies.length)
      waitUntil(
        env.DB.prepare(rememberEvents)
          .bind(JSON.stringify(emergencies))
          .run()
          .catch(() => console.warn("Emergency history write failed"))
      );
    waitUntil(
      broadcast(incoming, time, Date.now(), snapshot.activeUrgent).catch(() =>
        console.warn("Fleet push dispatch failed")
      )
    );
  }
  return new Response(null, { status: saved ? 204 : 409 });
});
