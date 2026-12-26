import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { allPush, pushFilters, readFilters } from "../lib/push-filters.ts";
import {
  escalationDue,
  claimEscalations,
  readyEscalations,
} from "../lib/repeat.ts";
import { planPush } from "../lib/fleet-push.ts";
import { prepareMeasurement } from "../lib/fleet-alerts.ts";

const filters = { ...allPush, escalationMinutes: 5 };
const alarm = {
  ship: "가함",
  label: "장애 발생",
  severity: "긴급",
  time: 1000,
  observedAt: 2000,
  detectedAt: 3000,
  detail: "전원",
};
test("상위 관리자 모드는 반복 수신과 중복되지 않고 유효한 긴급 발생 조건만 허용", () => {
  for (const m of [1, 5, 10, 15, 30, 60]) {
    const f = { ...allPush, escalationMinutes: m };
    assert.deepEqual(readFilters(JSON.stringify(f)), f);
  }
  for (const option of [
    { escalationMinutes: 0 },
    { escalationMinutes: 2 },
    { escalationMinutes: "1" },
    { repeatMinutes: 1 },
    { labels: ["장애 복구"] },
    { severities: ["일반"] },
  ])
    assert(!pushFilters.safeParse({ ...filters, ...option }).success);
  assert.equal(escalationDue(alarm, allPush, 0), null);
  assert.equal(escalationDue(alarm, filters, 3001), null);
  assert.equal(
    escalationDue({ ...alarm, detectedAt: undefined }, filters, 0),
    null
  );
  assert.equal(escalationDue(alarm, filters, 3000), 301000);
  for (const filter of [
    { ships: ["나함"] },
    { titles: ["기타"] },
    { labels: ["연결 끊김"] },
  ]) {
    assert.equal(escalationDue(alarm, { ...filters, ...filter }, 0), null);
  }
  assert.equal(
    escalationDue(
      { ...alarm, label: "연결 끊김" },
      { ...filters, titles: ["기타"] },
      0
    ),
    301000
  );
  for (const changes of [
    { severity: "중요" },
    { label: "장애 복구" },
    { label: "연결 복구" },
  ])
    assert.equal(escalationDue({ ...alarm, ...changes }, filters, 0), null);
});

test("당직자는 즉시 수신, 상위 관리자는 기한 이후 수신하며 복구와 낮은 등급은 기존 설정 유지", () => {
  assert.equal(planPush([alarm], 2000, allPush, null).length, 1);
  assert.equal(planPush([alarm], 2000, filters, 3000).length, 0);
  const mixed = [
    alarm,
    { ...alarm, severity: "일반" },
    { ...alarm, label: "장애 복구" },
  ];
  const plans = planPush(mixed, 2000, filters, 3000);
  assert.deepEqual(
    plans.map((p) => [p.notice.alarm, p.notice.recovered]),
    [
      [0, 1],
      [1, 0],
    ]
  );
  assert.equal(planPush(mixed, 2000, filters, null).length, 1);
});

test("긴급 상향 시각부터 계산하고 재측정이나 일지 회전으로 연장하지 않는다", () => {
  const report = (t, severity) => ({
    mode: "telemetry",
    serverTime: t + 500,
    fleet: {
      measuredAt: new Date(t).toISOString(),
      vessels: [
        {
          name: "가함",
          rttMs: [20],
          incidents: [
            {
              title: "열",
              startedAt: new Date(0).toISOString(),
              severity,
              resolvedAt: null,
            },
          ],
        },
      ],
    },
  });
  const start = prepareMeasurement(
    report(1, "중요").fleet,
    report(1000, "긴급")
  );
  const next = prepareMeasurement(start.snapshot, report(3000, "긴급"));
  const e = next.snapshot.activeUrgent[0];
  assert.equal(e.detectedAt, 1500);
  assert.equal(escalationDue(e, filters, 500), 301000);
  assert.equal(
    prepareMeasurement(next.snapshot, report(5000, "일반")).snapshot
      .activeUrgent.length,
    0
  );
});

test("동시 점검, 발송 직전 확인, 설정 변경, 전달 성공·재시도와 구독 해지", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  for (const name of [
    "0002_fleet_push",
    "0003_fleet_push_filters",
    "0004_fleet_repeat",
    "0005_fleet_escalation",
  ]) {
    db.exec(
      readFileSync(
        new URL("../drizzle/" + name + ".sql", import.meta.url),
        "utf8"
      )
    );
  }
  for (const i of [1, 2, 3])
    db.prepare(
      "INSERT INTO fleet_push(id,endpoint_hash,subscription,updated,supervisor_since) VALUES(?,?,?,10,?)"
    ).run(i, String(i), "{}", i === 3 ? null : 5);
  const ids = '["pending","ack","sent"]';
  const claim = (n, id = 1, rev = 10) =>
    db
      .prepare(claimEscalations)
      .all(n, ids, id, rev)
      .map((e) => e.event_id);
  assert.deepEqual(claim(1, 3), []);
  assert.deepEqual(claim(1, 2, 9), []);
  assert.equal(claim(10).length, 3);
  assert.equal(claim(10).length, 0);
  db.exec("INSERT INTO fleet_escalation_ack VALUES ('ack',11)");
  const ready = () =>
    db
      .prepare(readyEscalations)
      .all(1, 10, 10, ids)
      .map((e) => e.event_id)
      .sort();
  assert.deepEqual(ready(), ["pending", "sent"]);
  db.exec("UPDATE fleet_escalation_delivery SET sent=12 WHERE event_id='sent'");
  assert.deepEqual(claim(120009), []);
  assert.deepEqual(claim(120010), ["pending"]);
  assert.equal(claim(120010, 2).length, 2);
  db.exec("UPDATE fleet_push SET updated=11 WHERE id=1");
  assert.equal(db.prepare(readyEscalations).all(1, 10, 120010, ids).length, 0);
  db.exec("DELETE FROM fleet_push WHERE id=1");
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM fleet_escalation_delivery WHERE push_id=1"
      )
      .get().n,
    0
  );
  db.close();
});
