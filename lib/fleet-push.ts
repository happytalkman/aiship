import {
  buildPushPayload,
  type VapidKeys,
  type PushSubscription,
} from "@block65/webcrypto-web-push";
import type { AlertEvent } from "./fleet-alerts";

// These URLs come from public clients. Never follow a redirect or allow an
// arbitrary destination for a signed server-side request.
export function providerEndpoint(value: string) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.hash ||
      url.href !== value
    )
      return false;
    if (url.hostname === "fcm.googleapis.com")
      return /^\/(fcm\/send|wp)\/[\w:-]+$/.test(url.pathname) && !url.search;
    if (url.hostname === "updates.push.services.mozilla.com")
      return /^\/wpush\/v[12]\/[\w-]+$/.test(url.pathname) && !url.search;
    if (url.hostname === "web.push.apple.com")
      return /^\/[\w-]+$/.test(url.pathname) && !url.search;
    return (
      /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname) &&
      url.pathname === "/w/" &&
      !!url.searchParams.get("token")
    );
  } catch {
    return false;
  }
}

export function pushSummary(events: AlertEvent[], time: number) {
  const fresh = events.filter((event) => event.observedAt === time);
  if (!fresh.length) return;
  const recovered = fresh.filter((event) =>
    event.label.endsWith("복구")
  ).length;
  return {
    type: "fleet" as const,
    time,
    alarm: fresh.length - recovered,
    recovered,
  };
}
export type Notice =
  | NonNullable<ReturnType<typeof pushSummary>>
  | { type: "test" };

export async function deliver(
  subscription: PushSubscription,
  keys: VapidKeys,
  notice: Notice,
  request: typeof fetch = fetch
) {
  if (!providerEndpoint(subscription.endpoint)) return "expired";
  let phase = "encrypt";
  try {
    const payload = await buildPushPayload(
      {
        data: notice,
        options: { ttl: notice.type === "test" ? 60 : 300, urgency: "high" },
      },
      subscription,
      keys
    );
    phase = "dispatch";
    const response = await request(subscription.endpoint, {
      ...payload,
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (response.status === 404 || response.status === 410) return "expired";
    if (response.ok) return "sent";
    console.warn("Push provider status", response.status);
  } catch (error) {
    console.warn(
      "Push processing failed",
      phase,
      error instanceof Error ? error.name : "unknown"
    );
    // Endpoint URLs and subscription keys are private. Do not log exceptions.
  }
  return "failed";
}
