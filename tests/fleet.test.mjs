import test from "node:test";
import assert from "node:assert/strict";
import {
  orderedFleet,
  handoverSummary,
  fleetVersion,
  previewFleet,
  hour,
} from "../lib/fleet.ts";
import {
  handoverIncidents,
  duration,
  filterIncidents,
  recentIncidents,
  incidentCsv,
  kstTime,
} from "../lib/incidents.ts";

const now = Date.parse("2026-01-01T00:00:30+09:00");
const at = (offset) => new Date(now + offset).toISOString();
const vessel = {
  name: "한바다함",
  equipment: [{ name: "서버", total: 2, running: 1 }],
  rttMs: [20, null],
  incidents: [
    { title: "접속 지연", startedAt: at(-26 * hour), resolvedAt: null },
    {
      title: "복구 경계",
      startedAt: at(-25 * hour),
      resolvedAt: at(-24 * hour),
    },
    {
      title: "서버 점검",
      startedAt: at(-27 * hour),
      resolvedAt: at(-23 * hour),
    },
    { title: "WiFi 오류", startedAt: at(-30000), resolvedAt: null },
  ],
};
const fleet = { measuredAt: at(0), vessels: [vessel] };
const report = { mode: "telemetry", serverTime: now, fleet };
const demo = { ...report, mode: "demo" };
const rows = recentIncidents([vessel], now);
test("24시간 이전에 발생한 미해결 장애와 최근 복구 건을 포함한다", () => {
  assert.deepEqual(
    rows.map((e) => e.title),
    ["WiFi 오류", "접속 지연", "서버 점검"]
  );
});
test("상태, 함정명, 공백, 영문 대소문자를 함께 처리한다", () => {
  assert.equal(filterIncidents(rows, "미해결", " 한 바다 ").length, 2);
  assert.equal(filterIncidents(rows, "복구", "서버점검").length, 1);
  assert.equal(filterIncidents(rows, "전체", "wifi").length, 1);
  assert.equal(filterIncidents(rows, "복구", "wifi").length, 0);
});
test("미해결은 측정 시각, 복구는 종료 시각까지 계산한다", () => {
  assert.deepEqual(
    rows.map((e) => duration(e, now)),
    ["1분 미만", "1일 2시간", "4시간"]
  );
});
test("CSV는 시뮬레이션을 구분하고 KST 날짜와 특수 문자를 보존한다", () => {
  assert.equal(kstTime(now), "2026-01-01 00:00:30");
  const csv = incidentCsv(
    [{ ...rows[0], ship: "=1+1", title: '장애, "단말"\n점검' }],
    now,
    true
  );
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"시뮬레이션"'));
  assert.ok(csv.includes(`"'=1+1"`));
  assert.ok(csv.includes('"장애, ""단말""\n점검"'));
});
test("최초 저장과 이후 저장의 기준 버전을 구분한다", () => {
  assert.equal(fleetVersion(demo), "demo");
  assert.equal(fleetVersion(report), String(now));
  assert.deepEqual(previewFleet(JSON.stringify(fleet), demo, now), fleet);
});
test("중복, 과거, 미래 측정값을 거부한다", () => {
  for (const ms of [0, -1, 5001])
    assert.throws(() =>
      previewFleet(
        JSON.stringify({ ...fleet, measuredAt: at(ms) }),
        report,
        now
      )
    );
  assert.equal(
    previewFleet(
      JSON.stringify({ ...fleet, measuredAt: at(1000) }),
      report,
      now
    ).measuredAt,
    at(1000)
  );
});
test("잘못된 JSON, 시각, 중복 함정, 장비 수량 오류를 거부한다", () => {
  assert.throws(() => previewFleet("{", demo, now), /JSON/);
  for (const bad of [
    { ...fleet, measuredAt: "2026-01-01T00:00:00+99:00" },
    { ...fleet, vessels: [vessel, vessel] },
    {
      ...fleet,
      vessels: [
        { ...vessel, equipment: [{ name: "서버", running: 3, total: 2 }] },
      ],
    },
    {
      ...fleet,
      vessels: [
        {
          ...vessel,
          incidents: [{ title: "미래", startedAt: at(1), resolvedAt: null }],
        },
      ],
    },
  ])
    assert.throws(() => previewFleet(JSON.stringify(bad), demo, now));
});

const slow = {
  ...vessel,
  name: "지연함",
  rttMs: [80],
  incidents: [],
  equipment: [{ name: "서버", total: 4, running: 4 }],
};
const normal = { ...slow, name: "정상함", rttMs: [20] };
const fleetRows = [normal, slow, vessel];

test("장애와 주의를 우선 정렬하고 기본 순서를 유지한다", () => {
  const names = (order) => orderedFleet(fleetRows, order).map((r) => r.name);
  assert.deepEqual(names("장애 우선"), ["한바다함", "지연함", "정상함"]);
  assert.deepEqual(names("가동률 낮은 순"), ["한바다함", "정상함", "지연함"]);
  assert.deepEqual(names("응답 느린 순"), ["한바다함", "지연함", "정상함"]);
  assert.deepEqual(names("기본순"), ["정상함", "지연함", "한바다함"]);
});
test("인수인계는 미해결 장애를 오래된 순으로 나열하고 복구 시각으로 집계한다", () => {
  const { open, recovered } = handoverIncidents(fleetRows, now);
  assert.equal(open.length, 2);
  assert.match(open[0], /접속 지연.*1일 2시간 경과/);
  assert.equal(recovered, 1);
  assert.deepEqual(handoverIncidents([normal], now), {
    open: [],
    recovered: 0,
  });
});
test("인수인계 범위별 미가동 장비와 지연, 끊김을 집계한다", () => {
  const { counts, attention } = handoverSummary(fleetRows);
  assert.equal(counts.percent, 90);
  assert.deepEqual(attention, [
    "지연함 · 네트워크 지연 80ms",
    "한바다함 · 네트워크 끊김, 서버 1대 미가동",
  ]);
  assert.deepEqual(handoverSummary([normal]).attention, []);
  assert.equal(handoverSummary([vessel]).counts.percent, 50);
});
