import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { prepareMeasurement, updateAlerts } from "../lib/fleet-alerts.ts";
import { allPush, pushFilters, readFilters } from "../lib/push-filters.ts";
import { matchesReminder, claimDue, acknowledge } from "../lib/repeat.ts";

const iso = (n) => new Date(n).toISOString();
function report(t, level, down = true, resolvedAt = null) {
  return {
    mode: "telemetry",
    serverTime: t,
    fleet: {
      measuredAt: iso(t),
      vessels: [
        {
          name: "가함",
          networkSeverity: level,
          rttMs: [down ? null : 1],
          incidents: [
            { title: "전원", severity: level, startedAt: iso(1), resolvedAt },
          ],
        },
      ],
    },
  };
}
const filters = { ...allPush, repeatMinutes: 5 };

test("기존 구독은 1회, 반복은 긴급 발생·끊김에만 허용", () => {
  for (const repeatMinutes of [1, 5, 10, 15, 30, 60]) {
    const f = { ...allPush, repeatMinutes };
    assert.deepEqual(readFilters(JSON.stringify(f)), f);
  }
  for (const bad of [0, -1, 3, 1.5, "1", null, 1440])
    assert(!pushFilters.safeParse({ ...filters, repeatMinutes: bad }).success);
  for (const bad of [
    { severities: ["일반", "중요"] },
    { labels: ["장애 복구", "연결 복구"] },
  ])
    assert(!pushFilters.safeParse({ ...filters, ...bad }).success);
  const e = {
    ship: "가함",
    detail: "전원",
    label: "장애 발생",
    severity: "긴급",
  };
  assert(!matchesReminder(e, allPush));
  assert(
    matchesReminder(e, { ...filters, hours: [{ days: [1], range: null }] })
  );
  for (const f of [
    { ships: ["나함"] },
    { titles: ["망"] },
    { labels: ["연결 끊김"] },
  ])
    assert(!matchesReminder(e, { ...filters, ...f }));
  assert(
    matchesReminder(
      { ...e, label: "연결 끊김" },
      { ...filters, titles: ["망"] }
    )
  );
  for (const change of [
    { severity: "중요" },
    { severity: "일반" },
    { label: "장애 복구" },
    { label: "연결 복구" },
  ])
    assert(!matchesReminder({ ...e, ...change }, filters));
});

test("긴급 상향의 원본 ID를 유지하고 복구·하향·함정 제외 시 반복 대상에서 제거", () => {
  const first = report(2, "중요");
  const high = prepareMeasurement(first.fleet, report(3, "긴급"));
  const current = prepareMeasurement(high.snapshot, report(4, "긴급"));
  assert.equal(current.incoming.length, 0);
  assert.deepEqual(current.snapshot.activeUrgent, high.incoming);
  const later = {
    ...report(4, "긴급"),
    activeUrgent: current.snapshot.activeUrgent,
  };
  const ids = (arr) => arr.map((e) => e.id).sort();
  assert.deepEqual(
    ids(updateAlerts(updateAlerts(undefined, first), later).items),
    ids(high.incoming)
  );
  assert.deepEqual(
    ids(updateAlerts(undefined, later).items),
    ids(high.incoming)
  );
  const removed = report(5, "긴급");
  removed.fleet.vessels = [];
  for (const next of [
    removed,
    report(5, "중요"),
    report(5, "긴급", false, iso(5)),
  ])
    assert.deepEqual(
      prepareMeasurement(current.snapshot, next).snapshot.activeUrgent,
      []
    );
  const down = prepareMeasurement(current.snapshot, report(6, "일반"));
  const again = prepareMeasurement(down.snapshot, report(7, "긴급"));
  assert.equal(again.snapshot.activeUrgent.length, 2);
  assert(
    !again.snapshot.activeUrgent.some((e) => ids(high.incoming).includes(e.id))
  );
});

test("반복 대기열은 50건 일지 제한과 무관하며 복구 이력은 제외", () => {
  const r = report(100, "긴급");
  r.fleet.vessels[0].incidents = Array.from({ length: 70 }, (_, i) => ({
    ...r.fleet.vessels[0].incidents[0],
    title: String(i),
  }));
  const { snapshot } = prepareMeasurement(undefined, r);
  assert.equal(snapshot.alertEvents.length, 50);
  assert.equal(snapshot.activeUrgent.length, 71);
});

test("예약 시각·구독 버전·동시 실행, 개별 및 연결 기기 확인과 구독 해지", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  for (const name of [
    "0002_fleet_push",
    "0003_fleet_push_filters",
    "0004_fleet_repeat",
  ]) {
    db.exec(
      readFileSync(
        new URL("../drizzle/" + name + ".sql", import.meta.url),
        "utf8"
      )
    );
  }
  for (const [id, scope] of [
    [1, "team"],
    [2, "team"],
    [3, null],
    [4, "other"],
  ]) {
    db.prepare(
      "INSERT INTO fleet_push(id,endpoint_hash,subscription,updated,repeat_scope) VALUES(?,?,?,1,?)"
    ).run(id, String(id), "{}", scope);
    for (const e of ["a", "b"])
      db.prepare("INSERT INTO fleet_repeat VALUES(?,?,60)").run(id, e);
  }
  const claim = (t, version) =>
    db.prepare(claimDue).all(120, 1, t, version).length;
  assert.equal(claim(59, 1), 0);
  assert.equal(claim(60, 2), 0);
  assert.equal(claim(60, 1), 2);
  assert.equal(claim(60, 1), 0);
  const ack = (scope, id) =>
    db.prepare(acknowledge).run('["a"]', scope, id).changes;
  assert.equal(ack(null, null), 0);
  assert.equal(ack(null, 3), 1);
  assert.equal(ack("team", null), 2);
  assert.equal(ack("team", 1), 0);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM fleet_repeat WHERE push_id=4").get()
      .n,
    2
  );
  db.exec("DELETE FROM fleet_push WHERE id=4");
  assert.equal(db.prepare("SELECT count(*) AS n FROM fleet_repeat").get().n, 3);
  db.close();
});

test("예약 Worker는 정해진 주소에만 인증하고 리디렉션을 따라가지 않는다", async (t) => {
  const worker = (await import("../scheduler/clock.mjs")).default;
  let status = 204;
  const call = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://aiship.codeface.co/api/alerts/push/tick");
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, "Bearer dummy");
    assert.equal(init.redirect, "manual");
    return new Response(null, { status });
  });
  const env = { FLEET_CLOCK_KEY: "dummy" };
  await assert.rejects(worker.scheduled({}, {}), /missing/);
  await worker.scheduled({}, env);
  status = 302;
  await assert.rejects(worker.scheduled({}, env), /302/);
  assert.equal(call.mock.callCount(), 2);
});
