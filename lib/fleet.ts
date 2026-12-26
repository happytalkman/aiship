import { z } from "zod";
import { telemetrySeverity } from "./severity.mjs";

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
const stamp = z
  .string()
  .datetime({ offset: true })
  .refine((s) => Number.isFinite(Date.parse(s)));
const incident = z
  .object({
    title: z.string().trim().min(1).max(80),
    severity: telemetrySeverity.optional(),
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
    networkSeverity: telemetrySeverity.optional(),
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
  activeUrgent?: import("./fleet-alerts").AlertEvent[];
};
export const fleetLimit = 1024 * 1024;
export const futureTolerance = 5000;

export function fleetVersion(report: Report) {
  return report.mode === "demo"
    ? "demo"
    : String(Date.parse(report.fleet.measuredAt));
}

export function previewFleet(text: string, base: Report, now: number): Fleet {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("JSON 형식을 확인해 주세요.");
  }
  const result = fleetSchema.safeParse(json);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue.path.join(".") || "전체 데이터";
    throw new Error(
      field +
        " 항목을 확인해 주세요. 함정명과 장비명 중복, 수량, 시각 및 필수 항목을 점검하세요."
    );
  }
  const time = Date.parse(result.data.measuredAt);
  if (time > now + futureTolerance)
    throw new Error("측정 시각이 서버 시각보다 5초 넘게 앞섭니다.");
  if (base.mode === "telemetry" && time <= Date.parse(base.fleet.measuredAt))
    throw new Error("현재보다 새로운 측정값만 등록할 수 있습니다.");
  return result.data;
}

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
  const condition: "장애" | "주의" | "정상" =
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

export type RosterOrder =
  | "기본순"
  | "장애 우선"
  | "가동률 낮은 순"
  | "응답 느린 순";

export function orderedFleet(vessels: Vessel[], order: RosterOrder) {
  const rows = vessels.map((v) => ({ ...summarize(v), name: v.name }));
  if (order === "기본순") return rows;
  const rank = { 장애: 0, 주의: 1, 정상: 2 };
  return rows.sort((a, b) => {
    if (order === "가동률 낮은 순") return a.counts.percent - b.counts.percent;
    if (order === "응답 느린 순")
      return (
        (b.status.ms ?? Number.MAX_VALUE) - (a.status.ms ?? Number.MAX_VALUE)
      );
    return (
      rank[a.condition] - rank[b.condition] ||
      Number(b.status.ms === null) - Number(a.status.ms === null) ||
      b.active - a.active ||
      a.counts.percent - b.counts.percent
    );
  });
}

export function handoverSummary(vessels: Vessel[]) {
  const counts = totals(vessels.flatMap((v) => v.equipment));
  const attention = vessels.flatMap((v) => {
    const { state, ms } = network(v);
    const items = v.equipment
      .filter((e) => e.running < e.total)
      .map((e) => e.name + " " + (e.total - e.running) + "대 미가동");
    if (state !== "정상")
      items.unshift(
        ms === null ? "네트워크 끊김" : "네트워크 지연 " + ms + "ms"
      );
    return items.length ? [v.name + " · " + items.join(", ")] : [];
  });
  return { counts, attention };
}
