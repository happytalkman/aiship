import type { Vessel } from "./fleet";

export type EventRow = Vessel["incidents"][number] & { ship: string };
export type IncidentFilter = "전체" | "미해결" | "복구";

export function recentIncidents(
  vessels: Vessel[],
  measured: number
): EventRow[] {
  const cutoff = measured - 86_400_000;
  return vessels
    .flatMap((v) =>
      v.incidents
        .filter((i) => !i.resolvedAt || Date.parse(i.resolvedAt) > cutoff)
        .map((i) => ({ ...i, ship: v.name }))
    )
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

function normalized(text: string) {
  return text.normalize("NFC").toLowerCase().replace(/\s+/g, "");
}

export function filterIncidents(
  events: EventRow[],
  filter: IncidentFilter,
  query: string
) {
  const keyword = normalized(query);
  return events.filter(
    (e) =>
      (filter === "전체" || (e.resolvedAt ? "복구" : "미해결") === filter) &&
      (!keyword ||
        normalized(e.title).includes(keyword) ||
        normalized(e.ship).includes(keyword))
  );
}

export function duration(event: EventRow, measured: number) {
  const end = event.resolvedAt ? Date.parse(event.resolvedAt) : measured;
  const minutes = Math.floor((end - Date.parse(event.startedAt)) / 60000);
  if (!minutes) return "1분 미만";
  return [
    Math.floor(minutes / 1440) + "일",
    (Math.floor(minutes / 60) % 24) + "시간",
    (minutes % 60) + "분",
  ]
    .filter((part) => !part.startsWith("0"))
    .join(" ");
}

export function kstTime(ms: number) {
  return new Date(ms + 9 * 3600000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

function csvField(text: string) {
  const safe = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/.test(text)
    ? "'" + text
    : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function incidentCsv(rows: EventRow[], measured: number, demo: boolean) {
  const header = [
    "자료 구분",
    "측정 시각(KST)",
    "함정명",
    "장애명",
    "상태",
    "발생 시각(KST)",
    "복구 시각(KST)",
    "지속 시간",
  ];
  const body = rows.map((e) => [
    demo ? "시뮬레이션" : "관제 서버",
    kstTime(measured),
    e.ship,
    e.title,
    e.resolvedAt ? "복구" : "미해결",
    kstTime(Date.parse(e.startedAt)),
    e.resolvedAt ? kstTime(Date.parse(e.resolvedAt)) : "",
    duration(e, measured),
  ]);
  return (
    "\uFEFF" +
    [header, ...body].map((row) => row.map(csvField).join(",")).join("\r\n")
  );
}

export function handoverIncidents(vessels: Vessel[], measured: number) {
  const events = recentIncidents(vessels, measured);
  const open = events.filter((e) => !e.resolvedAt).reverse();
  return {
    recovered: events.length - open.length,
    open: open.map(
      (e) =>
        e.ship +
        " · " +
        e.title +
        " · " +
        kstTime(Date.parse(e.startedAt)) +
        " 발생 · " +
        duration(e, measured) +
        " 경과"
    ),
  };
}
