import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import {
  actionRequest,
  saveAction,
  receiptDetails,
  priorActions,
  retainedActions,
} from "../lib/emergency-actions.ts";
import { confirmEvents, createSupervisor } from "../lib/supervisors.ts";
import { recentIds } from "../lib/emergency-history.ts";

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys=ON");
  const folder = new URL("../drizzle/", import.meta.url);
  for (const name of readdirSync(folder)
    .filter((n) => /^\d+.*\.sql$/.test(n))
    .sort())
    db.exec(readFileSync(new URL(name, folder), "utf8"));
  db.exec(`INSERT INTO portal_admin VALUES(1,'root','s','hash','김운영','관제실');
 INSERT INTO admin_sessions VALUES('owner','s',500,null);
 INSERT INTO fleet_escalation_ack(event_id,confirmed,username) VALUES('legacy',10,'root');`);
  for (const n of [1, 2]) {
    db.prepare(createSupervisor).run(
      "user" + n,
      "담당" + n,
      "관제" + n,
      1,
      "salt" + n,
      "hash"
    );
    db.prepare("INSERT INTO admin_sessions VALUES(?,?,500,?)").run(
      "session" + n,
      "salt" + n,
      n
    );
  }
  db.exec("UPDATE fleet_supervisor_accounts SET temporary=0");
  const ack = db.prepare(confirmEvents);
  ack.run(20, "session1", 20, '["a","b"]');
  ack.run(20, "owner", 20, '["c"]');
  const save = (
    revision,
    status,
    at,
    { key = "session1", id = "a", note = "통신 점검", confirmed = 20 } = {}
  ) =>
    db
      .prepare(saveAction)
      .get(key, at, status, note, at, id, confirmed, revision);
  const read = (key, id = "a") =>
    db.prepare(receiptDetails).get(key, 30, JSON.stringify([id]));
  return { db, save, read };
}

test("조치 요청은 처리 상태와 1~1000자 내용을 검증하고 대리 입력·완료 시각 지정을 거부한다", () => {
  const base = {
    action: "save",
    eventId: "a",
    confirmed: 1,
    revision: 0,
    note: " 점검\n완료 ",
    status: "조치 완료",
  };
  assert.equal(actionRequest.parse(base).note, "점검\n완료");
  for (const status of ["조치 중", "보류", "조치 완료"])
    assert(
      actionRequest.safeParse({ ...base, status, note: "가".repeat(1000) })
        .success
    );
  for (const patch of [
    { status: "복구" },
    { note: " \n " },
    { note: "x".repeat(1001) },
    { note: "a\u0000b" },
    { revision: -1 },
    { completed: 1 },
    { supervisor_id: 1 },
    { username: "root" },
    { eventId: "" },
  ])
    assert(!actionRequest.safeParse({ ...base, ...patch }).success);
});

test("동일 단계, 포털 관리자, 확인 전인 건 및 이전 공용 기록은 최초 확인자를 대신할 수 없다", (t) => {
  const { save, read } = fixture(t);
  assert.equal(read("session1").editable, 1);
  assert.equal(read("session2").editable, 0);
  assert.equal(read("owner").editable, 0);
  assert.equal(read("owner", "legacy").editable, 0);
  for (const args of [
    { key: "session2" },
    { key: "owner" },
    { key: "absent" },
    { id: "unknown" },
    { id: "c" },
    { confirmed: 15 },
    { key: "owner", id: "legacy", confirmed: 10 },
  ])
    assert.equal(save(0, "조치 중", 40, args), undefined);
  assert.equal(
    save(0, "조치 완료", 40, { id: "c", key: "owner" }).completed,
    40
  );
  assert.equal(read("session1", "c").editable, 0);
});

test("계정이 만료·중지되거나 임시 비밀번호로 전환되면 편집할 수 없다", (t) => {
  const { db, save } = fixture(t);
  assert.equal(save(0, "조치 중", 500), undefined);
  db.exec("UPDATE fleet_supervisor_accounts SET temporary=1");
  assert.equal(save(0, "보류", 30), undefined);
  db.exec("UPDATE fleet_supervisor_accounts SET temporary=0,enabled=0");
  assert.equal(save(0, "조치 중", 31), undefined);
  db.exec("DELETE FROM admin_sessions");
  assert.equal(save(0, "조치 중", 32), undefined);
});

test("완료 시각은 최초 완료 시 고정하고 재개 후 새 시각을 남기며 이전 기록도 보존한다", (t) => {
  const { db, save, read } = fixture(t);
  assert.equal(save(0, "조치 중", 25).completed, null);
  assert.equal(save(1, "보류", 30).completed, null);
  assert.equal(save(2, "조치 완료", 40).completed, 40);
  assert.equal(save(3, "조치 완료", 42, { note: "내용 보완" }).completed, 40);
  assert.equal(save(4, "조치 중", 43).completed, null);
  assert.equal(save(5, "조치 완료", 55).completed, 55);
  const result = read("session2");
  assert.equal(result.confirmed, 20);
  assert.equal(result.completed, 55);
  assert.equal(result.revision, 6);
  assert.equal(read("session1", "b").revision, null);
  const changes = db.prepare(priorActions).all("a", 20, 6);
  assert.deepEqual(
    changes.map((r) => r.completed),
    [null, 40, 40, null, null]
  );
  assert.equal(changes[1].note, "내용 보완");
  assert.equal(db.prepare(priorActions).all("a", 10, 6).length, 0);
});

test("동시 저장과 오래된 수정, 확인 이전의 시각을 차단하고 이전 기록을 10건씩 조회한다", (t) => {
  const { db, save } = fixture(t);
  assert.equal(save(0, "조치 중", 15), undefined);
  for (let i = 0; i < 13; i++) {
    assert.equal(
      save(i, "조치 중", 40 + i, { note: String(i) }).revision,
      i + 1
    );
    assert.equal(save(i, "보류", 45 + i), undefined);
  }
  assert.equal(save(13, "조치 중", 41), undefined);
  const read = db.prepare(priorActions);
  const page = read.all("a", 20, 13);
  assert.equal(page.length, 10);
  assert.deepEqual(
    read.all("a", 20, page.at(-1).revision).map((r) => r.revision),
    [2, 1]
  );
});

test("최근 목록 순환 후에도 보류된 건과 최근 조치를 유지하고 확인 이력과 함께 정리한다", (t) => {
  const { db, save } = fixture(t);
  save(0, "보류", 35);
  save(0, "조치 완료", 36, { id: "b" });
  for (let i = 0; i < 55; i++) {
    const id = "new" + i;
    db.prepare(confirmEvents).run(37, "session1", 37, JSON.stringify([id]));
    assert(save(0, "조치 완료", 40 + i, { id, confirmed: 37 }));
  }
  const retained = `SELECT * FROM (${recentIds}) UNION ${retainedActions}`;
  const ids = db
    .prepare(retained)
    .all()
    .map((r) => r.event_id);
  assert.equal(ids.length, 51);
  assert(ids.includes("a") && !ids.includes("b"));
  db.exec(
    `DELETE FROM fleet_escalation_ack WHERE event_id NOT IN (${retained})`
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM fleet_emergency_actions").get().n,
    51
  );
});
