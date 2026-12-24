import { z } from "zod";

const count = z.number().int().min(0).max(100000);
const label = z.string().trim().min(1).max(40);
const equipment = z
  .object({
    name: label,
    total: count.min(1),
    running: count,
  })
  .strict()
  .refine((row) => row.running <= row.total);
const stamp = z.string().datetime({ offset: true });
const incident = z
  .object({
    title: z.string().trim().min(1).max(80),
    startedAt: stamp,
    resolvedAt: stamp.nullable(),
  })
  .strict()
  .refine(
    (i) => !i.resolvedAt || Date.parse(i.resolvedAt) >= Date.parse(i.startedAt)
  );
const vessel = z
  .object({
    name: label,
    equipment: z.array(equipment).min(1).max(30),
    // Oldest first. The last measurement is current, null means the link is down.
    rttMs: z
      .array(z.number().finite().min(0).max(120000).nullable())
      .min(1)
      .max(30),
    incidents: z.array(incident).max(200),
  })
  .strict()
  .refine(
    (v) => new Set(v.equipment.map((e) => e.name)).size === v.equipment.length
  );
export const fleetSchema = z
  .object({
    measuredAt: stamp,
    vessels: z.array(vessel).min(1).max(100),
  })
  .strict()
  .refine((f) => {
    const time = Date.parse(f.measuredAt);
    return (
      new Set(f.vessels.map((v) => v.name)).size === f.vessels.length &&
      f.vessels.every((v) =>
        v.incidents.every(
          (i) => Date.parse(i.resolvedAt ?? i.startedAt) <= time
        )
      )
    );
  });
export type Fleet = z.infer<typeof fleetSchema>;
export type Vessel = Fleet["vessels"][number];
export type Report = {
  mode: "demo" | "telemetry";
  fleet: Fleet;
  serverTime: number;
};
export const interval = 10_000;
export const delayedAfter = 60_000;
export const slowMs = 80;
export const hour = 3600000;
export function network(v: Vessel) {
  const ms = v.rttMs.at(-1)!;
  return { ms, state: ms === null ? "끊김" : ms >= slowMs ? "지연" : "정상" };
}
export function totals(rows: Vessel["equipment"]) {
  const running = rows.reduce((n, row) => n + row.running, 0);
  const total = rows.reduce((n, row) => n + row.total, 0);
  return { total, running, percent: (100 * running) / total };
}
export function summarize(v: Vessel) {
  const status = network(v);
  const counts = totals(v.equipment);
  const active = v.incidents.filter((i) => !i.resolvedAt).length;
  const condition =
    status.ms === null || active
      ? "장애"
      : status.state === "지연" || counts.running < counts.total
      ? "주의"
      : "정상";
  return { status, counts, active, condition };
}
export function mean(values: (number | null)[]) {
  const numbers = values.filter((x): x is number => x !== null);
  return numbers.length
    ? numbers.reduce((n, x) => n + x, 0) / numbers.length
    : null;
}
