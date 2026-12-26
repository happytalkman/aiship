import { z } from "zod";
import { severity, severityLevels } from "./severity.mjs";
import type { FleetAlert } from "./fleet-alerts";

export const pushLabels = [
  "장애 발생",
  "장애 복구",
  "연결 끊김",
  "연결 복구",
] as const satisfies readonly FleetAlert["label"][];

// null means all current and future values. An empty selection is an
// unfinished edit, never a wildcard.
function choices<T extends z.ZodTypeAny>(item: T, max: number) {
  return z
    .array(item)
    .min(1)
    .max(max)
    .refine((values) => new Set(values).size === values.length)
    .nullable();
}

export const dayNames = ["월", "화", "수", "목", "금", "토", "일"];
export const daily = [1, 2, 3, 4, 5, 6, 7];
export const maxWindows = 14;
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const windowSchema = z
  .object({
    days: z
      .array(z.number().int().min(1).max(7))
      .min(1)
      .max(7)
      .refine((days) => new Set(days).size === days.length),
    range: z
      .object({ start: clock, end: clock })
      .strict()
      .refine(({ start, end }) => start !== end)
      .nullable(),
  })
  .strict();
export const pushHours = z.array(windowSchema).min(1).max(maxWindows);
export type PushWindow = z.infer<typeof windowSchema>;

export function describeWindow({ days, range }: PushWindow) {
  const ordered = [...days].sort((a, b) => a - b);
  const key = ordered.join("");
  const label =
    key === "1234567"
      ? "매일"
      : key === "12345"
      ? "평일"
      : key === "67"
      ? "주말"
      : ordered.map((day) => dayNames[day - 1]).join("·");
  if (!range) return label + " 하루 종일";
  const { start, end } = range;
  return label + " " + start + "–" + (end < start ? "다음 날 " : "") + end;
}

// The selected weekday is the start of the duty period. Keep the clock
// independent of the Worker and browser time zones, including Sunday nights.
function matches(windows: PushWindow[], timestamp: number) {
  const kst = new Date(timestamp + 9 * 3600000);
  const day = kst.getUTCDay() || 7;
  const hhmm = kst.toISOString().slice(11, 16);
  return windows.some(({ days, range }) => {
    if (!range) return days.includes(day);
    const { start, end } = range;
    if (start < end) return days.includes(day) && hhmm >= start && hhmm < end;
    return (
      (days.includes(day) && hhmm >= start) ||
      (days.includes(day === 1 ? 7 : day - 1) && hhmm < end)
    );
  });
}

// Cap the provider's five-minute offline queue at the next quiet period.
// Checking minute boundaries also handles adjacent and overlapping shifts.
export function pushDeadline(windows: PushWindow[] | undefined, now: number) {
  const limit = now + 300000;
  if (!windows) return limit;
  if (!matches(windows, now)) return null;
  for (
    let minute = (Math.floor(now / 60000) + 1) * 60000;
    minute < limit;
    minute += 60000
  ) {
    if (!matches(windows, minute)) return minute;
  }
  return limit;
}

export const repeatMinutes = [1, 5, 10, 15, 30, 60] as const;
const minutes = z
  .number()
  .int()
  .refine((n) => repeatMinutes.some((m) => m === n))
  .optional();
export const pushFilters = z
  .object({
    hours: pushHours.optional(),
    repeatMinutes: minutes,
    escalationMinutes: minutes,
    escalationLevel: z
      .union([z.literal(1), z.literal(2), z.literal(3)])
      .optional(),
    severities: choices(severity, severityLevels.length).optional(),
    ships: choices(z.string().trim().min(1).max(40), 100),
    labels: choices(z.enum(pushLabels), pushLabels.length),
    titles: choices(z.string().trim().min(1).max(80), 100),
  })
  .strict()
  .refine((f) => !f.escalationLevel || !!f.escalationMinutes)
  .refine(
    (f) =>
      !(f.repeatMinutes || f.escalationMinutes) ||
      (!(f.repeatMinutes && f.escalationMinutes) &&
        (!f.severities || f.severities.includes("긴급")) &&
        (!f.labels ||
          f.labels.some((l) => l === "장애 발생" || l === "연결 끊김")))
  );

export type PushFilters = z.infer<typeof pushFilters>;
export const allPush: PushFilters = { ships: null, labels: null, titles: null };

export function readFilters(raw: string | null) {
  return raw === null ? allPush : pushFilters.parse(JSON.parse(raw));
}
