import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {
  repeatWindow,
  disabledPolicy,
  savePolicy,
  claimRound,
  readyRound,
} from "../lib/all-levels.ts";
import { eligible } from "../lib/repeat.ts";
import { allPush } from "../lib/push-filters.ts";

const policy = { minutes: 1, updated: 1 };
test("3단계 성공 이후 한 간격을 모두 기다리고 놓친 회차는 몰아서 보내지 않는다", () => {
  assert.equal(repeatWindow(undefined, policy, 900000), undefined);
  assert.equal(repeatWindow(100, disabledPolicy, 900000), undefined);
  assert.deepEqual(repeatWindow(100, policy, 60099), {
    due: undefined,
    next: 60100,
  });
  assert.deepEqual(repeatWindow(100, policy, 60100), {
    due: 60100,
    next: 120100,
  });
  assert.deepEqual(repeatWindow(100, policy, 245000), {
    due: 240100,
    next: 300100,
  });
  assert.deepEqual(repeatWindow(100, { updated: 90000, minutes: 5 }, 120100), {
    due: undefined,
    next: 390000,
  });
});

test("각 단계의 지정 기기만 기존 함정·유형·장애명 조건으로 수신한다", () => {
  const event = {
    id: "a",
    ship: "가함",
    label: "장애 발생",
    detail: "전원",
    detectedAt: 4,
    severity: "긴급",
  };
  for (const escalationLevel of [1, 2, 3]) {
    const filters = {
      ...allPush,
      escalationLevel,
      escalationMinutes: 10,
      ships: ["가함"],
      titles: ["전원"],
      labels: ["장애 발생"],
    };
    assert(eligible(event, filters, 4));
    assert(!eligible(event, filters, 5));
    for (const changes of [
      { ship: "나함" },
      { detail: "냉각" },
      { label: "장애 복구" },
      { severity: "중요" },
      { label: "연결 끊김" },
    ])
      assert(!eligible({ ...event, ...changes }, filters, 4));
  }
  assert(!eligible(event, { ...allPush, repeatMinutes: 1 }, 1));
});

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys=ON");
  for (const name of [
    "0002_fleet_push",
    "0003_fleet_push_filters",
    "0004_fleet_repeat",
    "0005_fleet_escalation",
    "0006_fleet_escalation_steps",
    "0007_fleet_escalation_repeat",
  ]) {
    db.exec(
      readFileSync(
        new URL("../drizzle/" + name + ".sql", import.meta.url),
        "utf8"
      )
    );
  }
  db.prepare(savePolicy).get(1, 1, 0);
  for (let id = 1; id <= 4; id++) {
    db.prepare(
      "INSERT INTO fleet_push(id,endpoint_hash,subscription,updated,supervisor_since) VALUES(?,?,?,5,?)"
    ).run(id, String(id), "{}", id === 4 ? null : 1);
  }
  db.exec(
    "INSERT INTO fleet_escalation_steps VALUES('a',3,100),('b',3,100),('c',2,100)"
  );
  const claim = (device, due = 60100, revision = 1) =>
    db
      .prepare(claimRound)
      .all(
        JSON.stringify(["a", "b", "c"].map((id) => ({ id, due }))),
        revision,
        device,
        5
      );
  const ready = (device, rows, revision = 1) =>
    db
      .prepare(readyRound)
      .all(revision, JSON.stringify(rows), device, 5)
      .map((r) => r.event_id)
      .sort();
  return { db, claim, ready };
}

test("1·2·3단계 각각 한 번만 발송하고 앞선 회차 및 늦은 요청은 무시한다", (t) => {
  const { db, claim, ready } = fixture(t);
  assert.equal(claim(4).length, 0);
  for (const device of [1, 2, 3]) {
    assert.equal(claim(device, 60099).length, 0);
    const first = claim(device);
    assert.deepEqual(ready(device, first), ["a", "b"]);
    assert.equal(claim(device).length, 0);
    assert.equal(claim(device, 120100).length, 2);
    assert.equal(ready(device, first).length, 0);
    assert.equal(claim(device).length, 0);
  }
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM fleet_escalation_repeat").get().n,
    6
  );
});

test("발송 직전 개별 확인·구독 변경·해지와 모든 단계의 다음 회차 취소", (t) => {
  const { db, claim, ready } = fixture(t);
  const first = claim(1);
  db.exec("INSERT INTO fleet_escalation_ack VALUES('a',60100)");
  assert.deepEqual(ready(1, first), ["b"]);
  assert.deepEqual(ready(2, claim(2)), ["b"]);
  db.exec("UPDATE fleet_push SET updated=6 WHERE id=1");
  assert.equal(ready(1, first).length, 0);
  db.exec("DELETE FROM fleet_push WHERE id=1");
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM fleet_escalation_repeat WHERE push_id=1"
      )
      .get().n,
    0
  );
  db.exec("INSERT INTO fleet_escalation_ack VALUES('b',61000)");
  for (const id of [1, 2, 3]) assert.equal(claim(id, 120100).length, 0);
});

test("공통 정책 저장 충돌 및 비활성화 시 이전 예약 차단", (t) => {
  const { db, claim, ready } = fixture(t);
  const first = claim(1);
  assert.throws(() => db.prepare(savePolicy).get(7, 22, 1));
  assert.equal(db.prepare(savePolicy).get(15, 30, 0), undefined);
  assert.equal(db.prepare(savePolicy).get(0, 60020, 1).minutes, 0);
  assert.equal(ready(1, first).length, 0);
  assert.equal(claim(2, 120100, 60020).length, 0);
  assert.equal(db.prepare(savePolicy).get(5, 62000, 60020).minutes, 5);
  assert.equal(claim(2, 120100, 62000).length, 0);
  assert.equal(claim(2, 362000, 62000).length, 2);
});
