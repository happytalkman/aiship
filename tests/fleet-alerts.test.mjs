import assert from "node:assert/strict";
import test from "node:test";
import {
  updateAlerts,
  mergeHistory,
  recordMeasurement,
  markRead,
  alertLimit,
  restoreAlerts,
  saveAlerts,
  alertStorageKey,
} from "../lib/fleet-alerts.ts";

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
test("동일 시각에 같은 장애가 난 함정은 각각 집계, 확인 상태는 브라우저 기록에만 반영", () => {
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

function mockStorage(data = new Map()) {
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}

function useBrowser(t) {
  const data = new Map();
  globalThis.window = {
    localStorage: mockStorage(data),
    sessionStorage: mockStorage(),
  };
  t.after(() => {
    delete globalThis.window;
  });
  return data;
}

test("새로고침 후 개별 확인과 모두 확인을 유지하고 장비 대장 및 응답 이력을 저장하지 않음", (t) => {
  const data = useBrowser(t);
  const current = report(10, [incident(1)], null);
  const active = updateAlerts(begin, current);
  const read = markRead(active, active.items[0].id);
  assert.ok(saveAlerts(read));
  assert.doesNotMatch(data.get(alertStorageKey), /equipment|rttMs|serverTime/);
  assert.deepEqual(restoreAlerts(current), read);
  assert.ok(saveAlerts(markRead(read)));
  assert.ok(restoreAlerts(current).items.every((item) => item.read));
});

test("새로고침 도중 복구된 연결과 장애를 한 번만 추가", (t) => {
  useBrowser(t);
  const first = markRead(updateAlerts(begin, report(10, [incident(1)], null)));
  saveAlerts(first);
  const next = report(20, [incident(1, 15)]);
  const restored = updateAlerts(restoreAlerts(next), next);
  assert.deepEqual(labels(restored), [
    "연결 복구",
    "장애 복구",
    "연결 끊김",
    "장애 발생",
  ]);
  assert.deepEqual(
    restored.items.map((i) => i.read),
    [false, false, true, true]
  );
  saveAlerts(restored);
  assert.deepEqual(updateAlerts(restoreAlerts(next), next), restored);
});

test("측정값이 뒤늦게 도착해도 저장한 알림을 덮어쓰지 않음", (t) => {
  useBrowser(t);
  const active = updateAlerts(begin, report(10, [incident(3)]));
  saveAlerts(active);
  const stale = { ...report(8), serverTime: Date.parse(at(20)) };
  assert.deepEqual(updateAlerts(restoreAlerts(stale), stale), active);
});

test("시뮬레이션과 실측 기록을 분리하고 손상된 저장값은 초기화", (t) => {
  const data = useBrowser(t);
  const active = updateAlerts(begin, report(10, [incident(3)]));
  saveAlerts(active);
  assert.deepEqual(restoreAlerts({ ...report(20), mode: "demo" }).items, []);
  for (const raw of [
    "{broken",
    "null",
    JSON.stringify({ ...active, items: [{}] }),
    JSON.stringify({ ...active, items: [active.items[0], active.items[0]] }),
    JSON.stringify({ ...active, items: [{ ...active.items[0], time: 1e22 }] }),
  ]) {
    data.set(alertStorageKey, raw);
    assert.deepEqual(
      restoreAlerts(report(20)),
      updateAlerts(undefined, report(20))
    );
  }
});

test("기록을 비운 뒤 같은 측정값으로 재접속해도 지운 알림이 생성되지 않음", (t) => {
  useBrowser(t);
  const current = report(10, [incident(2)], null);
  const first = updateAlerts(begin, current);
  saveAlerts({ ...first, items: [] });
  assert.deepEqual(updateAlerts(restoreAlerts(current), current).items, []);
  const later = report(20, [incident(2, 18)]);
  assert.deepEqual(labels(updateAlerts(restoreAlerts(later), later)), [
    "연결 복구",
    "장애 복구",
  ]);
});

test("브라우저 종료로 탭 저장소가 사라져도 최근 50건과 확인 상태를 복원", (t) => {
  const data = useBrowser(t);
  const packet = report(
    70,
    Array.from({ length: 60 }, (_, i) => incident(i + 1))
  );
  const alerts = updateAlerts(begin, packet);
  const partial = markRead(alerts, alerts.items[3].id);
  assert.equal(saveAlerts(partial), "browser");
  globalThis.window = {
    localStorage: mockStorage(data),
    sessionStorage: mockStorage(),
  };
  const restored = restoreAlerts(packet);
  assert.deepEqual(restored, partial);
  assert.equal(restored.items.length, 50);
  assert.equal(restored.items.filter((i) => !i.read).length, 49);
  assert.equal(updateAlerts(restored, packet), restored);
});

test("이전 버전의 탭 기록은 브라우저에 저장한 뒤에만 정리", (t) => {
  const data = useBrowser(t);
  const packet = report(10, [incident(5)]);
  const old = markRead(updateAlerts(begin, packet));
  window.sessionStorage.setItem(alertStorageKey, JSON.stringify(old));
  const restored = restoreAlerts(packet);
  assert.deepEqual(restored, old);
  assert.ok(window.sessionStorage.getItem(alertStorageKey));
  assert.equal(saveAlerts(restored), "browser");
  assert.ok(data.has(alertStorageKey));
  assert.equal(window.sessionStorage.getItem(alertStorageKey), null);
  assert.deepEqual(restoreAlerts(packet), old);
});

test("다른 탭의 예전 기록이 삭제한 알림을 되살리지 않음", (t) => {
  useBrowser(t);
  const packet = report(10, [incident(5)]);
  const old = updateAlerts(begin, packet);
  saveAlerts({ ...old, items: [] });
  window.sessionStorage.setItem(alertStorageKey, JSON.stringify(old));
  assert.deepEqual(restoreAlerts(packet).items, []);
});

test("영구 저장 실패 시 탭 저장소에 보관하고 재시도 시 브라우저로 이전", (t) => {
  const data = useBrowser(t);
  const packet = report(10, [incident(1)]);
  const current = updateAlerts(begin, packet);
  saveAlerts(current);
  window.localStorage.setItem = () => {
    throw Error("QuotaExceededError");
  };
  assert.equal(saveAlerts(markRead(current)), "tab");
  assert.deepEqual(restoreAlerts(packet), markRead(current));
  window.localStorage = mockStorage(data);
  assert.equal(saveAlerts(restoreAlerts(packet)), "browser");
  assert.equal(window.sessionStorage.getItem(alertStorageKey), null);
  assert.deepEqual(restoreAlerts(packet), markRead(current));
});

test("두 저장소 접근이 차단되어도 메모리에서 관제 가능", (t) => {
  useBrowser(t);
  for (const name of ["localStorage", "sessionStorage"]) {
    Object.defineProperty(window, name, {
      get() {
        throw Error("SecurityError");
      },
    });
  }
  const initial = restoreAlerts(report(0));
  assert.equal(saveAlerts(initial), "memory");
  assert.deepEqual(labels(updateAlerts(initial, report(10, [incident(2)]))), [
    "장애 발생",
  ]);
});

function synchronize(previous, snapshot, change) {
  return mergeHistory(
    previous,
    "telemetry",
    Date.parse(snapshot.measuredAt),
    snapshot.alertEvents,
    change
  );
}

test("미접속 중 수신한 실측값의 장애와 연결 변화는 최근 50건까지 서버에 남는다", () => {
  let snapshot = recordMeasurement(undefined, report(0));
  assert.deepEqual(snapshot.alertEvents, []);
  snapshot = recordMeasurement(snapshot, report(10, [incident(1)], null));
  snapshot = recordMeasurement(snapshot, report(20, [incident(1, 19)]));
  assert.deepEqual(labels(synchronize(undefined, snapshot)), [
    "연결 복구",
    "장애 복구",
    "연결 끊김",
    "장애 발생",
  ]);
  for (let n = 21; n <= 90; n++)
    snapshot = recordMeasurement(snapshot, report(n, [], n % 2 ? null : 25));
  assert.equal(snapshot.alertEvents.length, alertLimit);
  assert.equal(snapshot.alertEvents.at(-1).time, Date.parse(at(41)));
});

test("같은 알림을 다시 받아도 확인과 삭제가 유지되고 늦게 보고된 복구를 놓치지 않는다", () => {
  const active = recordMeasurement(
    report(0).fleet,
    report(10, [incident(1)], null)
  );
  const first = synchronize(undefined, active);
  const [down, opened] = first.items;
  const read = synchronize(first, active, { action: "read", ids: [down.id] });
  const cleared = synchronize(read, active, {
    action: "clear",
    ids: [opened.id],
  });
  const late = recordMeasurement(active, report(20, [incident(1, 7)], null));
  const next = synchronize(cleared, late);
  assert.deepEqual(labels(next), ["연결 끊김", "장애 복구"]);
  assert.deepEqual(
    next.items.map((i) => i.read),
    [true, false]
  );
  assert.deepEqual(synchronize(next, active), next);
});

test("다른 기기의 모두 확인·지우기 재시도는 이후 추가된 알림까지 바꾸지 않는다", () => {
  const before = recordMeasurement(report(0).fleet, report(10, [incident(3)]));
  const seen = synchronize(undefined, before);
  const ids = seen.items.map((i) => i.id);
  const current = recordMeasurement(before, report(20, [incident(3, 15)]));
  const read = synchronize(seen, current, { action: "read", ids });
  assert.deepEqual(
    read.items.map((i) => i.read),
    [false, true]
  );
  const cleared = synchronize(read, current, { action: "clear", ids });
  assert.deepEqual(labels(cleared), ["장애 복구"]);
  assert.deepEqual(
    synchronize(cleared, current, { action: "read", ids }),
    cleared
  );
  assert.deepEqual(mergeHistory(cleared, "demo", 0, []).items, []);
});
