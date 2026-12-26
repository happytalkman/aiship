import { z } from "zod";
import type { Report, Vessel } from "./fleet";

export const alertLimit = 50;

export const alertStorageKey = "aiship.fleet-alerts.v1";

const timestamp = z
  .number()
  .int()
  .min(Date.parse("0000-01-01T00:00:00Z"))
  .max(Date.parse("9999-12-31T23:59:59.999Z"));
const shipName = z.string().min(1).max(40);
const savedLog = z
  .object({
    mode: z.enum(["demo", "telemetry"]),
    measuredAt: timestamp,
    vessels: z
      .array(
        z.object({
          name: shipName,
          down: z.boolean(),
          open: z.array(z.string().max(512)).max(200),
        })
      )
      .min(1)
      .max(100),
    items: z
      .array(
        z.object({
          id: z.string().min(1).max(1024),
          ship: shipName,
          label: z.enum(["장애 발생", "장애 복구", "연결 끊김", "연결 복구"]),
          detail: z.string().min(1).max(80),
          time: timestamp,
          read: z.boolean(),
        })
      )
      .max(alertLimit),
  })
  .refine(
    (log) =>
      new Set(log.items.map((item) => item.id)).size === log.items.length &&
      log.items.every((item) => item.time <= log.measuredAt)
  );

export type AlertLog = z.infer<typeof savedLog>;
export type FleetAlert = AlertLog["items"][number];

// Browsers can deny access to sessionStorage itself, not just its methods.
export function restoreAlerts(report: Report): AlertLog {
  try {
    const raw = window.sessionStorage.getItem(alertStorageKey);
    if (raw) {
      const result = savedLog.safeParse(JSON.parse(raw));
      if (
        result.success &&
        result.data.mode === report.mode &&
        result.data.measuredAt <=
          Math.max(report.serverTime, Date.parse(report.fleet.measuredAt))
      )
        return result.data;
    }
  } catch {
    // Missing or unreadable state starts a fresh comparison on this tab.
  }
  return updateAlerts(undefined, report);
}

export function saveAlerts(log: AlertLog) {
  try {
    window.sessionStorage.setItem(alertStorageKey, JSON.stringify(log));
    return true;
  } catch {
    return false;
  }
}

type Incident = Vessel["incidents"][number];

function incidentKey(i: Incident) {
  return JSON.stringify([i.title, Date.parse(i.startedAt)]);
}

export function updateAlerts(
  previous: AlertLog | undefined,
  report: Report
): AlertLog {
  const now = Date.parse(report.fleet.measuredAt);
  const sameMode = previous && previous.mode === report.mode;
  if (sameMode && now <= previous.measuredAt) return previous;

  // Only retain the fields needed to compare the next measurement.
  const baseline = {
    mode: report.mode,
    measuredAt: now,
    vessels: report.fleet.vessels.map((v) => ({
      name: v.name,
      down: v.rttMs.at(-1) === null,
      open: v.incidents.filter((i) => !i.resolvedAt).map(incidentKey),
    })),
  };
  if (!sameMode) return { ...baseline, items: [] };

  const lastTime = previous.measuredAt;
  const before = new Map(previous.vessels.map((v) => [v.name, v]));
  const added = new Map<string, FleetAlert>();
  for (const vessel of report.fleet.vessels) {
    const ship = vessel.name;
    const prior = before.get(ship);
    if (!prior) continue;

    function add(
      label: FleetAlert["label"],
      detail: string,
      time: number,
      key: string
    ) {
      const id = JSON.stringify([ship, label, key]);
      added.set(id, { id, ship, label, detail, time, read: false });
    }

    const down = vessel.rttMs.at(-1) === null;
    if (down !== prior.down)
      add(down ? "연결 끊김" : "연결 복구", "함정 네트워크", now, String(now));

    const open = new Set(prior.open);
    for (const incident of vessel.incidents) {
      const key = incidentKey(incident);
      const start = Date.parse(incident.startedAt);
      // An incident may start and finish between polls. Backfilled history
      // and dropped rows alone are not evidence of a new state change.
      if (start > lastTime) add("장애 발생", incident.title, start, key);
      if (incident.resolvedAt) {
        const end = Date.parse(incident.resolvedAt);
        if (end > lastTime || open.has(key))
          add("장애 복구", incident.title, end, key);
      }
    }
  }

  if (!added.size) return { ...baseline, items: previous.items };
  const existing = new Set(previous.items.map((item) => item.id));
  const fresh = [...added.values()].filter((item) => !existing.has(item.id));
  const items = [...fresh, ...previous.items]
    .sort(
      (a, b) =>
        b.time - a.time ||
        Number(b.label.endsWith("복구")) - Number(a.label.endsWith("복구"))
    )
    .slice(0, alertLimit);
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
