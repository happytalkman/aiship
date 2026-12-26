import { env } from "cloudflare:workers";
import { z } from "zod";
import { providerEndpoint } from "@/lib/fleet-push";
import { acknowledge } from "@/lib/repeat";
import { currentAdmin, digest } from "../access";

export const subscriptionSchema = z.object({
  endpoint: z.string().max(2048).refine(providerEndpoint),
  expirationTime: z.number().nullable().default(null),
  keys: z.object({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z.string().regex(/^[\w-]{87}$/),
  }),
});
export const cookie = "__Host-aiship-alerts";
export async function alertProfile(request: Request, now: number) {
  const admin = await currentAdmin(request);
  const token = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((s) => s.startsWith(cookie + "="))
    ?.slice(cookie.length + 1);
  const device = token && /^[0-9a-f]{64}$/.test(token) ? digest(token) : null;
  const id = admin
    ? "admin"
    : device
    ? await env.DB.prepare(
        "SELECT profile FROM fleet_alert_devices WHERE token_hash=? AND expires>? AND profile!='admin'"
      )
        .bind(device, now)
        .first<string>("profile")
    : null;

  return { admin, device, profile: id };
}

// Only an authenticated profile or proof of this exact subscription can
// acknowledge its reminders. Never use a client-provided profile identifier.
export async function syncRepeats(
  profile: string | null,
  sub: z.infer<typeof subscriptionSchema> | undefined,
  ids?: string[]
) {
  let id: number | null = null;
  if (sub) {
    const row = await env.DB.prepare(
      "SELECT id,repeat_scope FROM fleet_push WHERE endpoint_hash=? AND subscription=?"
    )
      .bind(digest(sub.endpoint), JSON.stringify(sub))
      .first<{ id: number; repeat_scope: string | null }>();
    if (row) {
      id = row.id;
      if (row.repeat_scope !== profile)
        await env.DB.prepare(
          "UPDATE fleet_push SET repeat_scope=? WHERE id=? AND endpoint_hash=?"
        )
          .bind(profile, id, digest(sub.endpoint))
          .run();
    }
  }
  if (!id && !profile) return [];
  if (ids?.length)
    await env.DB.prepare(acknowledge)
      .bind(JSON.stringify(ids), profile, id)
      .run();
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT event_id FROM fleet_repeat
    WHERE push_id IN (SELECT id FROM fleet_push WHERE repeat_scope=? OR id=?) ORDER BY due LIMIT 50`
  )
    .bind(profile, id)
    .all<{ event_id: string }>();
  return results.map((row) => row.event_id);
}
