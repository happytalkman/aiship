import type { Report, Vessel } from "./fleet";

export const alertLimit = 50;

export type FleetAlert = {
  id: string;
  ship: string;
  label: "장애 발생" | "장애 복구" | "연결 끊김" | "연결 복구";
  detail: string;
  time: number;
  read: boolean;
};

export type AlertLog = {
  report: Report;
  items: FleetAlert[];
};

type Incident = Vessel["incidents"][number];

function incidentKey(i: Incident) {
  return JSON.stringify([i.title, Date.parse(i.startedAt)]);
}

export function updateAlerts(
  previous: AlertLog | undefined,
  report: Report
): AlertLog {
  if (!previous || previous.report.mode !== report.mode)
    return { report, items: [] };

  const lastTime = Date.parse(previous.report.fleet.measuredAt);
  const now = Date.parse(report.fleet.measuredAt);
  if (now <= lastTime) return previous;

  const before = new Map(previous.report.fleet.vessels.map((v) => [v.name, v]));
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

    const wasDown = prior.rttMs.at(-1) === null;
    const down = vessel.rttMs.at(-1) === null;
    if (down !== wasDown)
      add(down ? "연결 끊김" : "연결 복구", "함정 네트워크", now, String(now));

    const known = new Map(prior.incidents.map((i) => [incidentKey(i), i]));
    for (const incident of vessel.incidents) {
      const key = incidentKey(incident);
      const earlier = known.get(key);
      const start = Date.parse(incident.startedAt);
      // An incident may start and finish between polls. Backfilled history
      // and dropped rows alone are not evidence of a new state change.
      if (!earlier && start > lastTime)
        add("장애 발생", incident.title, start, key);
      if (incident.resolvedAt && !earlier?.resolvedAt) {
        const end = Date.parse(incident.resolvedAt);
        if (end > lastTime || earlier)
          add("장애 복구", incident.title, end, key);
      }
    }
  }

  if (!added.size) return { report, items: previous.items };
  const existing = new Set(previous.items.map((item) => item.id));
  const fresh = [...added.values()].filter((item) => !existing.has(item.id));
  const items = [...fresh, ...previous.items]
    .sort(
      (a, b) =>
        b.time - a.time ||
        Number(b.label.endsWith("복구")) - Number(a.label.endsWith("복구"))
    )
    .slice(0, alertLimit);
  return { report, items };
}

export function markRead(log: AlertLog, id?: string): AlertLog {
  return {
    ...log,
    items: log.items.map((item) =>
      !item.read && (!id || id === item.id) ? { ...item, read: true } : item
    ),
  };
}
