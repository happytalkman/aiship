import { z } from "zod";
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

export const pushFilters = z
  .object({
    ships: choices(z.string().trim().min(1).max(40), 100),
    labels: choices(z.enum(pushLabels), pushLabels.length),
    titles: choices(z.string().trim().min(1).max(80), 100),
  })
  .strict();

export type PushFilters = z.infer<typeof pushFilters>;
export const allPush: PushFilters = { ships: null, labels: null, titles: null };

export function readFilters(raw: string | null) {
  return raw === null ? allPush : pushFilters.parse(JSON.parse(raw));
}
