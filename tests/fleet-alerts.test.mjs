import assert from "node:assert/strict";
import test from "node:test";
import { updateAlerts, markRead, alertLimit } from "../lib/fleet-alerts.ts";

const at = (seconds) =>
  new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
const incident = (start, end = null, title = "단말 응답 없음") => ({
  title,
  startedAt: at(start),
  resolvedAt: end === null ? null : at(end),
});
function report(time, incidents = [], ms = 21, name = "한바다함") {
  return {
    mode: "telemetry",
    serverTime: Date.parse(at(time)),
    fleet: {
      measuredAt: at(time),
      vessels: [
        {
          name,
          incidents,
          rttMs: [ms],
          equipment: [{ name: "단말", total: 3, running: 2 }],
        },
      ],
    },
  };
}
const begin = updateAlerts(undefined, report(0));
const labels = (log) => log.items.map((item) => item.label);
test("최초 장애, 소급 이력, 새 함정은 신규 알림에서 제외", () => {
  const first = updateAlerts(undefined, report(0, [incident(-1)], null));
  assert.deepEqual(labels(first), []);
  const late = updateAlerts(
    first,
    report(10, [incident(-1), incident(-30, -10)], null)
  );
  assert.deepEqual(labels(late), []);
  assert.deepEqual(
    labels(updateAlerts(late, report(20, [incident(15)], 22, "해누리함"))),
    []
  );
});
test("중복 자료와 역순 수신은 무시하고 시간대가 바뀐 장애도 동일 건으로 처리", () => {
  const active = updateAlerts(begin, report(10, [incident(2), incident(2)]));
  assert.deepEqual(labels(active), ["장애 발생"]);
  assert.equal(updateAlerts(active, report(10)), active);
  assert.equal(updateAlerts(active, report(9)), active);
  const recovered = updateAlerts(
    active,
    report(20, [{ ...incident(2, 14), startedAt: "2026-01-01T09:00:02+09:00" }])
  );
  assert.deepEqual(labels(recovered), ["장애 복구", "장애 발생"]);
  assert.deepEqual(
    updateAlerts(recovered, report(30, [incident(2, 14)])).items,
    recovered.items
  );
});
test("두 조회 사이에 끝난 장애도 발생과 복구 모두 기록", () => {
  const result = updateAlerts(begin, report(10, [incident(2, 5)]));
  assert.deepEqual(labels(result), ["장애 복구", "장애 발생"]);
  assert.equal(result.items[0].time, Date.parse(at(5)));
});
test("항목 누락만으로 복구 알림을 생성하지 않음", () => {
  const result = updateAlerts(begin, report(10, [incident(2)]));
  assert.deepEqual(labels(updateAlerts(result, report(20))), ["장애 발생"]);
});
test("응답 지연과 연결 끊김을 구별하고 연결 변화만 기록", () => {
  const slow = updateAlerts(begin, report(10, [], 130));
  const down = updateAlerts(slow, report(20, [], null));
  const unchanged = updateAlerts(down, report(30, [], null));
  const up = updateAlerts(unchanged, report(40, [], 0));
  assert.deepEqual(labels(up), ["연결 복구", "연결 끊김"]);
});
test("동일 시각에 같은 장애가 난 함정은 각각 집계, 확인 상태는 탭의 기록에만 반영", () => {
  const next = report(10, [incident(5)]);
  next.fleet.vessels.push(
    report(10, [incident(5)], 20, "해누리함").fleet.vessels[0]
  );
  const initial = report(0);
  initial.fleet.vessels.push(report(0, [], 20, "해누리함").fleet.vessels[0]);
  const log = updateAlerts(updateAlerts(undefined, initial), next);
  const one = markRead(log, log.items[0].id);
  assert.deepEqual(
    one.items.map((i) => i.read),
    [true, false]
  );
  assert.ok(markRead(one).items.every((i) => i.read));
  assert.ok(log.items.every((i) => !i.read));
  assert.equal(next.fleet.vessels[0].incidents[0].resolvedAt, null);
});
test("최근 50건 유지, 자료 구분 전환 시 이전 기록 제거", () => {
  const items = Array.from({ length: 60 }, (_, i) => incident(i + 1));
  const log = updateAlerts(begin, report(70, items));
  assert.equal(log.items.length, alertLimit);
  assert.equal(log.items.at(-1).time, Date.parse(at(11)));
  assert.equal(
    updateAlerts(log, { ...report(80, items), mode: "demo" }).items.length,
    0
  );
});
