import { z } from "zod";
import { severity, severityLevels } from "./severity.mjs";
import type { Report, Vessel } from "./fleet";

export const alertLimit = 50;

export const alertStorageKey = "aiship.fleet-alerts.v1";

const timestamp = z
  .number()
  .int()
  .min(Date.parse("0000-01-01T00:00:00Z"))
  .max(Date.parse("9999-12-31T23:59:59.999Z"));
const shipName = z.string().min(1).max(40);
export const alertHistory = z.object({
  mode: z.enum(["demo", "telemetry"]),
  measuredAt: timestamp,
  items: z
    .array(
      z.object({
        id: z.string().min(1).max(1024),
        ship: shipName,
        label: z.enum(["장애 발생", "장애 복구", "연결 끊김", "연결 복구"]),
        severity: severity.optional(),
        escalated: z.boolean().optional(),
        detail: z.string().min(1).max(80),
        time: timestamp,
        read: z.boolean(),
      })
    )
    .max(alertLimit),
});
const savedLog = alertHistory
  .extend({
    vessels: z
      .array(
        z.object({
          name: shipName,
          down: z.boolean(),
          networkSeverity: severity.optional(),
          levels: z.record(severity).optional(),
          open: z.array(z.string().max(512)).max(200),
        })
      )
      .min(1)
      .max(100),
  })
  .refine(
    (log) =>
      new Set(log.items.map((item) => item.id)).size === log.items.length &&
      log.items.every((item) => item.time <= log.measuredAt)
  );

export type AlertHistory = z.infer<typeof alertHistory>;
export type AlertLog = z.infer<typeof savedLog>;
export type FleetAlert = AlertLog["items"][number];

export type AlertStorage = "browser" | "tab" | "memory";

// Accessing a storage object can itself throw when browser storage is blocked.
function readLog(area: "localStorage" | "sessionStorage") {
  try {
    const raw = window[area].getItem(alertStorageKey);
    if (!raw) return;
    const value = JSON.parse(raw);
    const parsed = savedLog.safeParse(value);
    if (parsed.success) {
      return {
        log: parsed.data,
        savedAt: Number.isSafeInteger(value.savedAt) ? value.savedAt : 0,
      };
    }
  } catch {
    // Try the other store if this one is unavailable or malformed.
  }
}

export function storedAlerts() {
  const browser = readLog("localStorage");
  const tab = readLog("sessionStorage");
  // Legacy tab records have no savedAt. Never let an older tab undo a clear.
  if (
    tab &&
    (!browser || (tab.savedAt > 0 && tab.savedAt >= browser.savedAt))
  ) {
    return { log: tab.log, storage: "tab" as const };
  }
  if (browser)
    return { log: browser.log, storage: "browser" as const, hasLegacy: !!tab };
}

export function restoreAlerts(report: Report): AlertLog {
  const previous = storedAlerts()?.log;
  if (
    previous &&
    previous.mode === report.mode &&
    previous.measuredAt <=
      Math.max(report.serverTime, Date.parse(report.fleet.measuredAt))
  )
    return previous;
  return updateAlerts(undefined, report);
}

export function saveAlerts(log: AlertLog): AlertStorage {
  const raw = JSON.stringify({ ...log, savedAt: Date.now() });
  try {
    window.localStorage.setItem(alertStorageKey, raw);
  } catch {
    try {
      window.sessionStorage.setItem(alertStorageKey, raw);
      return "tab";
    } catch {
      return "memory";
    }
  }
  // Migrate the previous release's tab history only after the write succeeded.
  try {
    window.sessionStorage.removeItem(alertStorageKey);
  } catch {
    // Persistent storage is still available.
  }
  return "browser";
}

type Incident = Vessel["incidents"][number];

type Level = NonNullable<Incident["severity"]>;
function raised(before: Level | undefined, after: Level) {
  return (
    severityLevels.indexOf(after) < severityLevels.indexOf(before ?? "일반")
  );
}

function incidentKey(i: Incident) {
  return JSON.stringify([i.title, Date.parse(i.startedAt)]);
}

function alertBaseline(report: Report): AlertLog {
  // Only retain the fields needed to compare the next measurement.
  return {
    mode: report.mode,
    measuredAt: Date.parse(report.fleet.measuredAt),
    items: [],
    vessels: report.fleet.vessels.map((v) => ({
      name: v.name,
      down: v.rttMs.at(-1) === null,
      networkSeverity: v.networkSeverity ?? "일반",
      levels: Object.fromEntries(
        v.incidents
          .filter((i) => !i.resolvedAt && i.severity)
          .map((i) => [incidentKey(i), i.severity!])
      ) as Record<string, Level>,
      open: v.incidents.filter((i) => !i.resolvedAt).map(incidentKey),
    })),
  };
}

export function updateAlerts(
  previous: AlertLog | undefined,
  report: Report,
  limit = alertLimit
): AlertLog {
  const now = Date.parse(report.fleet.measuredAt);
  const sameMode = previous && previous.mode === report.mode;
  if (sameMode && now <= previous.measuredAt) return previous;

  const baseline = alertBaseline(report);
  if (!sameMode && report.mode === "demo") return baseline;
  const priorLog = sameMode ? previous : undefined;
  const lastTime = priorLog?.measuredAt ?? -Infinity;
  const before = new Map(priorLog?.vessels.map((v) => [v.name, v]));
  const added = new Map<string, FleetAlert>();
  for (const vessel of report.fleet.vessels) {
    const ship = vessel.name;
    const prior = before.get(ship);

    function add(
      label: FleetAlert["label"],
      detail: string,
      time: number,
      key: string,
      severity: Level,
      escalated = false
    ) {
      const id = JSON.stringify(
        escalated ? [ship, label, key, "raised", time] : [ship, label, key]
      );
      added.set(id, {
        id,
        ship,
        label,
        detail,
        time,
        severity,
        ...(escalated ? { escalated: true } : {}),
        read: false,
      });
    }

    const down = vessel.rttMs.at(-1) === null;
    const networkLevel = vessel.networkSeverity ?? "일반";
    if (prior ? down !== prior.down : down && networkLevel === "긴급") {
      add(
        down ? "연결 끊김" : "연결 복구",
        "함정 네트워크",
        now,
        String(now),
        down
          ? networkLevel
          : vessel.networkSeverity ?? prior?.networkSeverity ?? "일반"
      );
    } else if (
      prior?.down &&
      down &&
      raised(prior.networkSeverity, networkLevel)
    ) {
      add("연결 끊김", "함정 네트워크", now, String(now), networkLevel, true);
    }

    const open = new Set(prior?.open);
    for (const incident of vessel.incidents) {
      const key = incidentKey(incident);
      const start = Date.parse(incident.startedAt);
      const level = incident.severity ?? "일반";
      // A newly observed active emergency also counts on a first measurement.
      // Old resolved incidents and ordinary baselines do not trigger alerts.
      if (
        (prior && start > lastTime) ||
        (!open.has(key) && !incident.resolvedAt && level === "긴급")
      ) {
        add("장애 발생", incident.title, start, key, level);
      } else if (
        open.has(key) &&
        !incident.resolvedAt &&
        raised(prior?.levels?.[key], level)
      ) {
        add("장애 발생", incident.title, now, key, level, true);
      }
      if (prior && incident.resolvedAt) {
        const end = Date.parse(incident.resolvedAt);
        if (end > lastTime || open.has(key))
          add(
            "장애 복구",
            incident.title,
            end,
            key,
            incident.severity ?? prior.levels?.[key] ?? "일반"
          );
      }
    }
  }

  if (report.activeUrgent) {
    const canonical = new Map(report.activeUrgent.map((e) => [issueKey(e), e]));
    for (const [id, event] of [...added]) {
      if (event.severity !== "긴급" || event.label.endsWith("복구")) continue;
      const current = canonical.get(issueKey(event));
      if (current) {
        added.delete(id);
        added.set(current.id, current);
      }
    }
  }
  const priorItems = priorLog?.items ?? [];
  if (!added.size) return { ...baseline, items: priorItems };
  const existing = new Set(priorItems.map((item) => item.id));
  const fresh = [...added.values()].filter((item) => !existing.has(item.id));
  const items = [...fresh, ...priorItems]
    .sort(
      (a, b) =>
        b.time - a.time ||
        Number(b.label.endsWith("복구")) - Number(a.label.endsWith("복구"))
    )
    .slice(0, limit);
  return { ...baseline, items };
}

export function markRead(log: AlertLog, id?: string): AlertLog {
  return {
    ...log,
    items: log.items.map((item) =>
      !item.read && (!id || id === item.id) ? { ...item, read: true } : item
    ),
  };
}

// Record when a change was observed, since a late resolution may carry an
// earlier incident timestamp than the last measurement a device has seen.
export type AlertEvent = FleetAlert & {
  observedAt: number;
  detectedAt?: number;
};
export type FleetSnapshot = Report["fleet"] & {
  alertEvents?: AlertEvent[];
  activeUrgent?: AlertEvent[];
};

// An outage keeps its server ID even if the browser missed the first packet.
function issueKey(event: FleetAlert) {
  return JSON.stringify([
    event.ship,
    event.label,
    event.label === "연결 끊김" ? null : JSON.parse(event.id)[2],
  ]);
}
function activeEmergencies(
  fleet: Report["fleet"],
  prior: AlertEvent[],
  incoming: AlertEvent[]
) {
  const active = new Set<string>();
  for (const v of fleet.vessels) {
    if (v.networkSeverity === "긴급" && v.rttMs.at(-1) === null)
      active.add(JSON.stringify([v.name, "연결 끊김", null]));
    for (const i of v.incidents)
      if (i.severity === "긴급" && !i.resolvedAt)
        active.add(JSON.stringify([v.name, "장애 발생", incidentKey(i)]));
  }
  const live = new Map<string, AlertEvent>();
  for (const e of [...prior, ...incoming]) {
    if (e.severity !== "긴급" || e.label.endsWith("복구")) continue;
    const key = issueKey(e);
    if (active.has(key)) live.set(key, e);
  }
  return [...live.values()];
}

export function recordMeasurement(
  previous: FleetSnapshot | undefined,
  report: Report
): FleetSnapshot {
  return prepareMeasurement(previous, report).snapshot;
}

// A large packet can affect more vessels than fit in the history. Filter
// pushes against the full change set before trimming the stored journal.
export function prepareMeasurement(
  previous: FleetSnapshot | undefined,
  report: Report
) {
  const before = previous
    ? alertBaseline({ ...report, fleet: previous })
    : undefined;
  const next = updateAlerts(before, report, Infinity);
  const events = previous?.alertEvents ?? [];
  const known = new Set(events.map((item) => item.id));
  const incoming = next.items
    .filter((item) => !known.has(item.id))
    .map((item) => ({
      ...item,
      observedAt: next.measuredAt,
      ...(item.severity === "긴급" && !item.label.endsWith("복구")
        ? { detectedAt: report.serverTime }
        : {}),
    }));
  return {
    snapshot: {
      ...report.fleet,
      alertEvents: [...incoming, ...events].slice(0, alertLimit),
      activeUrgent: activeEmergencies(
        report.fleet,
        previous?.activeUrgent ?? [],
        incoming
      ),
    },
    incoming,
  };
}

export type AlertChange = { action: "read" | "clear"; ids: string[] };

export function mergeHistory(
  prior: AlertHistory | undefined,
  mode: Report["mode"],
  measuredAt: number,
  events: AlertEvent[],
  change?: AlertChange
): AlertHistory {
  const base = prior?.mode === mode ? prior : undefined;
  const items = new Map(base?.items.map((item) => [item.id, item]));
  for (const { observedAt, ...item } of events) {
    if ((!base || observedAt > base.measuredAt) && !items.has(item.id))
      items.set(item.id, item);
  }
  // Apply only the IDs the operator actually saw, even on a retried write.
  for (const id of change?.ids ?? []) {
    const item = items.get(id);
    if (change?.action === "clear") items.delete(id);
    else if (item) items.set(id, { ...item, read: true });
  }
  return {
    mode,
    measuredAt: Math.max(measuredAt, base?.measuredAt ?? measuredAt),
    items: [...items.values()]
      .sort((a, b) => b.time - a.time)
      .slice(0, alertLimit),
  };
}
