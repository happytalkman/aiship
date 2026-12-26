import {
  buildPushPayload,
  type VapidKeys,
  type PushSubscription,
} from "@block65/webcrypto-web-push";
import type { PushFilters } from "./push-filters";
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

export function pushSummary(
  events: AlertEvent[],
  time: number,
  filters?: PushFilters
) {
  const ships = filters?.ships && new Set(filters.ships);
  const titles = filters?.titles && new Set(filters.titles);
  let alarm = 0,
    recovered = 0;
  for (const event of events) {
    if (event.observedAt !== time || (ships && !ships.has(event.ship)))
      continue;
    if (filters?.labels && !filters.labels.includes(event.label)) continue;
    if (
      filters?.severities &&
      !filters.severities.includes(event.severity ?? "일반")
    )
      continue;
    if (titles && event.label.startsWith("장애") && !titles.has(event.detail))
      continue;
    if (event.label.endsWith("복구")) recovered++;
    else alarm++;
  }
  if (!alarm && !recovered) return;
  return {
    type: "fleet" as const,
    time,
    alarm,
    recovered,
  };
}
export type Notice =
  | (NonNullable<ReturnType<typeof pushSummary>> & {
      urgent?: boolean;
      reminder?: boolean;
      escalation?: boolean;
      escalationLevel?: number;
      allLevels?: boolean;
    })
  | { type: "test" };

// Split before aggregation: a single urgent incident must never wake the
// recipient for an unrelated, scheduled incident in the same measurement.
export function planPush(
  events: AlertEvent[],
  time: number,
  filters: PushFilters,
  deadline: number | null
) {
  const plans: { notice: Notice; deadline?: number }[] = [];
  const urgent = pushSummary(
    events.filter(
      (e) =>
        e.severity === "긴급" &&
        (!filters.escalationMinutes || e.label.endsWith("복구"))
    ),
    time,
    filters
  );
  if (urgent) plans.push({ notice: { ...urgent, urgent: true } });
  if (deadline !== null) {
    const normal = pushSummary(
      events.filter((e) => e.severity !== "긴급"),
      time,
      filters
    );
    if (normal) plans.push({ notice: normal, deadline });
  }
  return plans;
}

export async function deliver(
  subscription: PushSubscription,
  keys: VapidKeys,
  notice: Notice,
  request: typeof fetch = fetch,
  deadline?: number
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
    if (deadline !== undefined) {
      const left = deadline - Date.now();
      if (left <= 0) return "skipped";
      payload.headers.ttl = String(Math.min(300, Math.floor(left / 1000)));
    }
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
