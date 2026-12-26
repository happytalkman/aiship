import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {
  rememberEvents,
  confirmEvents,
  recordRound,
  recordDuty,
  latestEvents,
  roundTotals,
  recentIncidents,
  combineHistory,
  recentIds,
} from "../lib/emergency-history.ts";
import { recordStep } from "../lib/repeat.ts";

const event = {
  id: "a",
  ship: "한바다함",
  label: "장애 발생",
  detail: "통신",
  severity: "긴급",
  time: 5,
  detectedAt: 10,
  observedAt: 6,
};
function database(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys=ON");
  const apply = (name) =>
    db.exec(
      readFileSync(
        new URL("../drizzle/" + name + ".sql", import.meta.url),
        "utf8"
      )
    );
  for (const name of [
    "0002_fleet_push",
    "0003_fleet_push_filters",
    "0004_fleet_repeat",
    "0005_fleet_escalation",
    "0006_fleet_escalation_steps",
    "0007_fleet_escalation_repeat",
  ])
    apply(name);
  db.exec(
    "INSERT INTO fleet_escalation_ack VALUES('old',7);INSERT INTO fleet_escalation_steps VALUES('old',1,4)"
  );
  apply("0008_emergency_history");
  db.prepare(
    "INSERT INTO fleet_push(id,endpoint_hash,subscription,filters,updated,supervisor_since) VALUES(1,'endpoint','sub',?,1,1)"
  ).run(JSON.stringify({ escalationLevel: 2 }));
  db.prepare(rememberEvents).run(
    JSON.stringify([event, { ...event, id: "b" }])
  );
  return db;
}

test("단계별 최초 수락과 기기 수를 기록하고 이전 이력의 미상 값은 보존한다", (t) => {
  const db = database(t);
  const mark = db.prepare(recordStep);
  mark.run(1, 14, '["a","b"]');
  mark.run(1, 16, '["a"]');
  mark.run(2, 20, '["a"]');
  const rows = db
    .prepare("SELECT * FROM fleet_escalation_steps ORDER BY event_id,level")
    .all();
  assert.deepEqual(
    rows.map((r) => [r.event_id, r.level, r.sent, r.devices]),
    [
      ["a", 1, 14, 2],
      ["a", 2, 20, 1],
      ["b", 1, 14, 1],
      ["old", 1, 4, null],
    ]
  );
  assert.equal(
    db
      .prepare("SELECT username FROM fleet_escalation_ack WHERE event_id='old'")
      .get().username,
    null
  );
});

test("전체 반복을 장애별로 집계하며 동일 회차 여러 기기, 부분 전달, 지연 수락을 구별한다", (t) => {
  const db = database(t);
  const add = (level, at, scheduled, ids) =>
    db
      .prepare(recordRound)
      .run(
        at,
        JSON.stringify(ids.map((event_id) => ({ event_id, scheduled }))),
        level
      );
  add(1, 101, 100, ["a", "b"]);
  add(1, 102, 100, ["a"]);
  add(2, 105, 100, ["a", "b"]);
  add(3, 203, 200, ["a"]);
  add(3, 204, 100, ["a"]);
  db.exec("DELETE FROM fleet_push");
  const totals = db.prepare(roundTotals).all('["a","b"]');
  assert.deepEqual(
    totals.map((r) => [r.event_id, r.rounds, r.latest, r.one, r.two, r.three]),
    [
      ["a", 2, 203, 2, 1, 2],
      ["b", 1, 101, 1, 1, 0],
    ]
  );
  assert.equal(db.prepare(roundTotals).all('["absent"]').length, 0);
});

test("최초 확인 계정·기기 단계·시각은 다시 확인하거나 구독 해지해도 유지된다", (t) => {
  const db = database(t);
  const mark = db.prepare(confirmEvents);
  mark.run(90, "duty", "endpoint", "sub", '["a","old"]');
  mark.run(110, "other", "endpoint", "wrong", '["a","b"]');
  db.exec("DELETE FROM fleet_push");
  assert.deepEqual(
    db
      .prepare("SELECT * FROM fleet_escalation_ack ORDER BY event_id")
      .all()
      .map((r) => [r.event_id, r.confirmed, r.username, r.supervisor_level]),
    [
      ["a", 90, "duty", 2],
      ["b", 110, "other", null],
      ["old", 7, null, null],
    ]
  );
});

test("당직 반복과 전체 반복 횟수를 분리하고 같은 이벤트가 재수집돼도 집계가 유지된다", (t) => {
  const db = database(t);
  db.prepare(recordDuty).run(100, '["a","b"]');
  db.prepare(recordDuty).run(105, '["a"]');
  db.prepare(rememberEvents).run(JSON.stringify([event]));
  const incidents = db.prepare(latestEvents).all();
  assert.deepEqual(
    incidents.map((e) => [e.id, e.dutyCount, e.dutyLast]),
    [
      ["a", 2, 105],
      ["b", 1, 100],
    ]
  );
  const result = combineHistory(
    incidents,
    [event],
    [],
    [{ event_id: "b", username: "test" }],
    []
  );
  assert(result[0].active && !result[0].ack && !result[0].repeat);
  assert(!result[1].active && result[1].ack.username === "test");
});

test("서버 이력과 관제 원본의 중복 제거, 복구·일반 제외 및 최신 50건 유지", (t) => {
  const db = database(t);
  const legacy = { ...event, id: "legacy", detectedAt: undefined };
  const merged = recentIncidents(
    db.prepare(latestEvents).all(),
    [
      legacy,
      { ...event, id: "x", label: "장애 복구" },
      { ...event, id: "y", severity: "일반" },
    ],
    [event]
  );
  assert.deepEqual(
    merged.map((r) => r.id),
    ["a", "b", "legacy"]
  );
  assert.equal(merged[2].dutyCount, undefined);
  const batch = Array.from({ length: 60 }, (_, i) => ({
    ...event,
    id: String(i),
    detectedAt: 100 + i,
  }));
  db.prepare(rememberEvents).run(JSON.stringify(batch));
  const ids = db
    .prepare(recentIds)
    .all()
    .map((e) => e.event_id);
  assert.deepEqual(
    ids,
    batch
      .slice(-50)
      .reverse()
      .map((e) => e.id)
  );
  assert.deepEqual(
    recentIncidents([], batch, []).map((e) => e.id),
    ids
  );
});
