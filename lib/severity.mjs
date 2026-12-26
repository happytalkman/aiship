import { z } from "zod";

// Keep a single vocabulary for telemetry, history, and subscription choices.
export const severityLevels = /** @type {const} */ (["긴급", "중요", "일반"]);
export const severity = z.enum(severityLevels);
const aliases = /** @type {const} */ ({
  critical: "긴급",
  major: "중요",
  normal: "일반",
});
export const telemetrySeverity = severity.or(
  z.enum(["critical", "major", "normal"]).transform((value) => aliases[value])
);
