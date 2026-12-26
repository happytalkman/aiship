import test from "node:test";
import assert from "node:assert/strict";
import { fleetSchema } from "../lib/fleet.ts";
import {
  prepareMeasurement,
  updateAlerts,
  mergeHistory,
  alertHistory,
} from "../lib/fleet-alerts.ts";
import {
  allPush,
  pushFilters,
  readFilters,
  pushDeadline,
} from "../lib/push-filters.ts";
import { planPush } from "../lib/fleet-push.ts";

const iso = (time) => new Date(time).toISOString();
const issue = (severity, end = null) => ({
  title: "전원",
  startedAt: iso(1),
  resolvedAt: end && iso(end),
  severity,
});
function report(time, incidents, networkSeverity, down = false) {
  return {
    mode: "telemetry",
    serverTime: time,
    fleet: fleetSchema.parse({
      measuredAt: iso(time),
      vessels: [
        {
          name: "가함",
          equipment: [{ name: "서버", total: 1, running: 1 }],
          rttMs: [down ? null : 10],
          networkSeverity,
          incidents,
        },
      ],
    }),
  };
}

test("실측 심각도와 수신 조건 검증 및 기존 구독 호환", () => {
  for (const [alias, level] of [
    ["critical", "긴급"],
    ["major", "중요"],
    ["normal", "일반"],
  ]) {
    const [ship] = report(10, [issue(alias)], alias).fleet.vessels;
    assert.equal(ship.incidents[0].severity, level);
    assert.equal(ship.networkSeverity, level);
  }
  assert.throws(() => report(10, [issue("unknown")]));
  assert.throws(() => report(10, [], "unknown"));
  for (const severities of [[], ["긴급", "긴급"], ["unknown"]]) {
    assert.equal(
      pushFilters.safeParse({ ...allPush, severities }).success,
      false
    );
  }
  assert.deepEqual(readFilters(JSON.stringify(allPush)), allPush);
  const legacy = [{ label: "장애 발생", observedAt: 10 }];
  assert.equal(
    planPush(legacy, 10, { ...allPush, severities: ["일반"] }, 11).length,
    1
  );
  assert.deepEqual(
    planPush(legacy, 10, { ...allPush, severities: ["긴급"] }, 11),
    []
  );
});

test("첫 관측에서도 진행 중인 긴급만 알리고 동일 상태와 과거 복구는 제외", () => {
  const initial = report(
    10,
    [
      issue("긴급"),
      { ...issue("긴급", 4), title: "과거" },
      { ...issue("중요"), title: "장비" },
    ],
    "긴급",
    true
  );
  const first = prepareMeasurement(undefined, initial);
  assert.deepEqual(
    first.incoming.map((e) => e.detail),
    ["함정 네트워크", "전원"]
  );
  assert.deepEqual(
    updateAlerts(undefined, initial).items.map((e) => e.id),
    first.incoming.map((e) => e.id)
  );
  const next = report(20, [issue("긴급")], "긴급", true);
  assert.deepEqual(prepareMeasurement(first.snapshot, next).incoming, []);
  const prior = report(5, []).fleet;
  prior.vessels[0].name = "나함";
  assert.equal(prepareMeasurement(prior, next).incoming.length, 2);
});

test("기존 장애와 연결 끊김의 심각도 상향, 반복 측정, 하향, 확인 상태 및 복구", () => {
  const base = report(10, [issue(undefined)], undefined, true);
  const major = prepareMeasurement(
    base.fleet,
    report(20, [issue("중요")], "중요", true)
  );
  const high = prepareMeasurement(
    major.snapshot,
    report(30, [issue("긴급")], "긴급", true)
  );
  for (const batch of [major, high]) {
    assert.equal(batch.incoming.length, 2);
    assert(batch.incoming.every((e) => e.escalated && e.observedAt === e.time));
  }
  const history = alertHistory.parse(
    mergeHistory(undefined, "telemetry", 30, high.snapshot.alertEvents, {
      action: "read",
      ids: major.incoming.map((e) => e.id),
    })
  );
  assert.deepEqual(
    history.items.map((e) => e.read),
    [false, false, true, true]
  );
  for (const level of ["긴급", "중요"]) {
    assert.deepEqual(
      prepareMeasurement(high.snapshot, report(40, [issue(level)], level, true))
        .incoming,
      []
    );
  }
  const recovery = prepareMeasurement(
    high.snapshot,
    report(50, [issue(undefined, 45)])
  );
  assert.deepEqual(
    recovery.incoming.map((e) => [e.label, e.severity]),
    [
      ["연결 복구", "긴급"],
      ["장애 복구", "긴급"],
    ]
  );
  assert.equal(
    planPush(recovery.incoming, 50, allPush, null)[0].notice.recovered,
    2
  );
});

test("긴급은 시간만 예외로 두며 혼합 수신 건수와 만료 시각을 분리", () => {
  const event = {
    ship: "가함",
    detail: "전원",
    label: "장애 발생",
    severity: "긴급",
    observedAt: 10,
  };
  const events = [
    event,
    { ...event, ship: "나함" },
    { ...event, detail: "다른 장애" },
    { ...event, label: "장애 복구" },
    { ...event, observedAt: 9 },
    { ...event, severity: "중요" },
    { ...event, severity: "일반" },
  ];
  const filters = readFilters(
    JSON.stringify({
      ships: ["가함"],
      labels: ["장애 발생"],
      titles: ["전원"],
      severities: ["긴급", "중요"],
      hours: [{ days: [1], range: { start: "09:00", end: "10:00" } }],
    })
  );
  const expired = pushDeadline(
    filters.hours,
    Date.parse("2026-01-05T10:00:00+09:00")
  );
  assert.equal(expired, null);
  const notice = { type: "fleet", time: 10, alarm: 1, recovered: 0 };
  const urgent = { notice: { ...notice, urgent: true } };
  assert.deepEqual(planPush(events, 10, filters, expired), [urgent]);
  assert.deepEqual(
    planPush(events, 10, { ...filters, severities: ["중요"] }, expired),
    []
  );
  assert.deepEqual(
    planPush(events, 10, { ...filters, severities: undefined }, expired),
    [urgent]
  );
  assert.deepEqual(planPush(events, 10, filters, 12), [
    urgent,
    { notice, deadline: 12 },
  ]);
});
