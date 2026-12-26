import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { providerEndpoint, pushSummary, deliver } from "../lib/fleet-push.ts";
import {
  allPush,
  readFilters,
  pushFilters,
  pushDeadline,
  describeWindow,
  daily,
} from "../lib/push-filters.ts";
import { prepareMeasurement } from "../lib/fleet-alerts.ts";

test("같은 측정의 변화만 집계하며 잠금 화면에 함정명과 상세를 보내지 않는다", () => {
  const events = [
    { observedAt: 4, label: "장애 발생" },
    { observedAt: 5, label: "연결 끊김", ship: "함정", detail: "상세" },
    { observedAt: 5, label: "장애 복구" },
  ];
  assert.equal(pushSummary(events, 6), undefined);
  assert.deepEqual(pushSummary(events, 5), {
    type: "fleet",
    alarm: 1,
    recovered: 1,
    time: 5,
  });
});

test("공인 푸시 주소 이외의 요청은 보내지 않는다", () => {
  for (const url of [
    "https://web.push.apple.com/token",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://fcm.googleapis.com/fcm/send/abc:xyz",
    "https://wns2.notify.windows.com/w/?token=abc",
  ])
    assert(providerEndpoint(url));
  for (const url of [
    "https://localhost/test",
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com.example.org/fcm/send/a",
    "https://example.org@web.push.apple.com/abc",
    "https://web.push.apple.com:3000/a",
    "https://fcm.googleapis.com/other/path",
  ])
    assert.equal(providerEndpoint(url), false);
});

function keys() {
  const { privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const { x, y, d } = privateKey.export({ format: "jwk" });
  return {
    publicKey: Buffer.concat([
      Buffer.from([4]),
      Buffer.from(x, "base64url"),
      Buffer.from(y, "base64url"),
    ]).toString("base64url"),
    privateKey: d,
    subject: "https://example.org",
  };
}

test("VAPID 서명과 암호화 후 전송하고 만료 응답만 정리한다", async () => {
  const server = keys();
  const sub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    expirationTime: null,
    keys: {
      auth: randomBytes(16).toString("base64url"),
      p256dh: keys().publicKey,
    },
  };
  for (const [status, result] of [
    [201, "sent"],
    [410, "expired"],
    [404, "expired"],
    [503, "failed"],
    [302, "failed"],
  ]) {
    let captured;
    const actual = await deliver(
      sub,
      server,
      { type: "test" },
      async (url, init) => {
        captured = { url, ...init };
        return new Response(null, { status });
      }
    );
    assert.equal(actual, result);
    assert.equal(captured.url, sub.endpoint);
    assert.equal(captured.redirect, "manual");
    assert.match(captured.headers.authorization, /^vapid t=/);
    assert.equal(captured.headers["content-encoding"], "aes128gcm");
    assert.equal(captured.body.length, 4096);
  }
});

test("서비스 워커는 테스트와 실측을 구별하고 클릭하면 관제 알림을 연다", async () => {
  const handlers = {},
    notices = [],
    urls = [];
  const self = {
    addEventListener: (name, fn) => (handlers[name] = fn),
    registration: {
      showNotification: (title, opts) => notices.push({ title, ...opts }),
    },
    clients: {
      matchAll: async () => [],
      openWindow: async (url) => urls.push(url),
    },
  };
  runInNewContext(
    readFileSync(new URL("../public/fleet-push.js", import.meta.url), "utf8"),
    { self, URL }
  );
  let pending;
  const waitUntil = (p) => (pending = p);
  for (const payload of [
    { type: "test" },
    { type: "fleet", alarm: 2, recovered: 1, time: 9 },
    { type: "fleet", alarm: 1, recovered: 0, time: 9, urgent: true },
    { type: "fleet", alarm: 0, recovered: 1, time: 10, urgent: true },
    {
      type: "fleet",
      alarm: 2,
      recovered: 0,
      time: 11,
      urgent: true,
      reminder: true,
    },
    {
      type: "fleet",
      alarm: 1,
      recovered: 0,
      time: 11,
      urgent: true,
      escalation: true,
    },
    {
      type: "fleet",
      alarm: 1,
      recovered: 0,
      time: 13,
      urgent: true,
      escalation: true,
      escalationLevel: 3,
    },
    {
      type: "fleet",
      alarm: 1,
      recovered: 0,
      time: 14,
      urgent: true,
      reminder: true,
      allLevels: true,
    },
  ]) {
    handlers.push({ data: { json: () => payload }, waitUntil });
    await pending;
  }
  assert.match(notices[0].title, /테스트/);
  assert.match(notices[1].body, /2건.*복구 1건/);
  assert.match(notices[2].title, /^긴급/);
  assert.notEqual(notices[2].tag, notices[1].tag);
  assert.match(notices[3].title, /긴급.*복구/);
  assert.match(notices[4].title, /미확인 긴급.*반복/);
  assert.equal(notices[4].renotify, true);
  assert.notEqual(notices[4].tag, notices[2].tag);
  assert.match(notices[5].title, /^1단계 상위 관리자 전달/);
  assert.match(notices[6].title, /^3단계 상위 관리자 전달/);
  assert.equal(notices[6].body, notices[5].body);
  assert.match(notices[7].title, /전체 관리자 반복/);
  assert.equal(notices[7].renotify, true);
  assert.notEqual(notices[7].tag, notices[4].tag);
  assert.equal(notices[7].body, notices[5].body);
  assert.notEqual(notices[5].tag, notices[4].tag);
  assert.equal(notices[5].body, "장애·연결 끊김 1건");
  handlers.notificationclick({ notification: { close() {} }, waitUntil });
  await pending;
  assert.deepEqual(urls, ["/dashboard#alerts"]);
  let message;
  self.clients.matchAll = async () => [
    {
      url: "https://example.org/dashboard",
      focus: async () => {},
      postMessage: (m) => (message = m.type),
    },
  ];
  handlers.notificationclick({ notification: { close() {} }, waitUntil });
  await pending;
  assert.equal(message, "open-fleet-alerts");
  assert.equal(urls.length, 1);
});

const batch = [
  {
    ship: "가함",
    label: "장애 발생",
    detail: "서버 응답 지연",
    observedAt: 10,
  },
  { ship: "가함", label: "장애 복구", detail: "무선 장애", observedAt: 10 },
  {
    ship: "나함",
    label: "장애 발생",
    detail: "서버 응답 지연",
    observedAt: 10,
  },
  { ship: "나함", label: "연결 끊김", detail: "함정 네트워크", observedAt: 10 },
  { ship: "가함", label: "연결 복구", detail: "함정 네트워크", observedAt: 10 },
  { ship: "가함", label: "장애 발생", detail: "무선 장애", observedAt: 9 },
];

test("기존 구독과 전체 선택은 신규 함정과 장애명을 포함한다", () => {
  assert.deepEqual(readFilters(null), allPush);
  assert.deepEqual(pushSummary(batch, 10, readFilters(null)), {
    type: "fleet",
    time: 10,
    alarm: 3,
    recovered: 2,
  });
  assert.deepEqual(
    pushSummary(batch, 10, readFilters(JSON.stringify(allPush))),
    pushSummary(batch, 10)
  );
});
test("함정과 유형이 동시에 일치하는 신규 변화만 기기별로 집계한다", () => {
  const first = {
    ships: ["가함"],
    labels: ["장애 발생", "장애 복구"],
    titles: ["무선 장애"],
  };
  assert.deepEqual(pushSummary(batch, 10, first), {
    type: "fleet",
    time: 10,
    alarm: 0,
    recovered: 1,
  });
  assert.equal(
    pushSummary(batch, 10, { ...first, ships: ["나함"] }),
    undefined
  );
  assert.equal(
    pushSummary(batch, 10, { ...first, labels: ["장애 발생"] }),
    undefined
  );
  assert.equal(pushSummary(batch, 10, { ...first, ships: ["가"] }), undefined);
  assert.deepEqual(
    pushSummary(batch, 10, { ...first, titles: null, ships: ["가함", "나함"] }),
    { type: "fleet", time: 10, alarm: 2, recovered: 1 }
  );
});
test("세부 장애명은 연결 변화에 적용하지 않으며 복구 유형도 구분한다", () => {
  const filters = {
    ships: ["나함"],
    labels: ["연결 끊김", "장애 복구"],
    titles: ["다른 장애"],
  };
  assert.deepEqual(pushSummary(batch, 10, filters), {
    type: "fleet",
    time: 10,
    alarm: 1,
    recovered: 0,
  });
  assert.equal(
    pushSummary(batch, 10, { ...filters, labels: ["연결 복구"] }),
    undefined
  );
});
test("빈 선택, 중복, 알 수 없는 유형, 과도한 길이는 전체 수신으로 처리하지 않는다", () => {
  for (const invalid of [
    { ships: [] },
    { labels: ["모두"] },
    { labels: [] },
    { titles: [" "] },
    { ships: ["가함", " 가함 "] },
    { titles: ["x".repeat(81)] },
    { ships: ["x".repeat(41)] },
    { unexpected: true },
  ]) {
    assert.equal(
      pushFilters.safeParse({ ...allPush, ...invalid }).success,
      false
    );
  }
  assert.throws(() => readFilters("{"));
});
test("다수의 함정이 동시에 끊겨도 50건 내역 제한으로 푸시가 누락되지 않는다", () => {
  const fleet = (measuredAt, ms) => ({
    measuredAt,
    vessels: Array.from({ length: 80 }, (_, i) => ({
      name: "함정" + i,
      rttMs: [ms],
      incidents: [],
    })),
  });
  const before = fleet("2026-01-01T00:00:00Z", 20);
  const after = fleet("2026-01-01T00:00:10Z", null);
  const time = Date.parse(after.measuredAt);
  const { snapshot, incoming } = prepareMeasurement(before, {
    mode: "telemetry",
    serverTime: time,
    fleet: after,
  });
  assert.equal(snapshot.alertEvents.length, 50);
  assert.equal(incoming.length, 80);
  assert.equal(
    pushSummary(incoming, time, { ...allPush, ships: ["함정79"] }).alarm,
    1
  );
});

const kst = (value) => Date.parse("2026-01-" + value + "+09:00");
const hours = (days, start, end) => [{ days, range: { start, end } }];
const allowed = (windows, value) => pushDeadline(windows, kst(value)) !== null;

test("기존 구독은 모든 시간에 받고 함정·장애 조건과 시간대를 함께 저장한다", () => {
  const legacy = { ...allPush, ships: ["한바다함"], labels: ["연결 끊김"] };
  const saved = readFilters(JSON.stringify(legacy));
  assert.deepEqual(saved, legacy);
  assert.equal(pushDeadline(saved.hours, 0), 300000);
  const next = { ...legacy, hours: hours([1, 3], "09:00", "17:00") };
  assert.deepEqual(readFilters(JSON.stringify(next)), next);
  assert.equal(describeWindow(next.hours[0]), "월·수 09:00–17:00");
});

test("한국 시간의 시작 분은 포함하고 종료 분은 제외한다", () => {
  const windows = hours([1, 2, 3, 4, 5], "09:00", "18:00");
  assert.equal(allowed(windows, "05T08:59:59.999"), false);
  assert.equal(allowed(windows, "05T09:00"), true);
  assert.equal(allowed(windows, "09T17:59:59"), true);
  assert.equal(allowed(windows, "09T18:00"), false);
  assert.equal(allowed(windows, "10T10:30"), false);
  assert.equal(describeWindow(windows[0]), "평일 09:00–18:00");
});
test("자정을 넘기는 야간 당직은 시작 요일 기준이며 일요일부터 월요일도 처리한다", () => {
  const windows = hours([7], "22:00", "06:00");
  assert.equal(allowed(windows, "04T02:00"), false);
  assert.equal(allowed(windows, "04T22:00"), true);
  assert.equal(allowed(windows, "05T00:00"), true);
  assert.equal(allowed(windows, "05T05:59"), true);
  assert.equal(allowed(windows, "05T06:00"), false);
  assert.equal(allowed(windows, "05T22:00"), false);
  assert.equal(describeWindow(windows[0]), "일 22:00–다음 날 06:00");
  assert.equal(allowed(hours([1], "16:00", "00:00"), "06T00:00"), false);
});
test("복수 시간대와 주말 종일, 겹침, 인접 구간은 하나의 발송 허용 구간으로 계산한다", () => {
  const windows = [
    ...hours([1], "08:00", "11:59"),
    ...hours([1], "11:58", "12:00"),
    ...hours([1], "12:00", "12:01"),
    ...hours([1], "14:00", "15:00"),
    { days: [6, 7], range: null },
  ];
  assert.equal(pushDeadline(windows, kst("05T11:57:15")), kst("05T12:01"));
  assert.equal(allowed(windows, "05T12:15"), false);
  assert.equal(allowed(windows, "05T14:00"), true);
  assert.equal(allowed(windows, "04T00:00"), true);
  assert.equal(allowed(windows, "05T00:00"), false);
  assert.equal(pushDeadline(windows, kst("04T23:59:59.750")), kst("05T00:00"));
  assert.equal(describeWindow(windows.at(-1)), "주말 하루 종일");
});
test("시간 형식 오류·빈 선택·중복 요일·같은 시작과 종료를 거절한다", () => {
  for (const invalid of [
    null,
    [],
    hours([], "10:00", "15:00"),
    hours([1, 1], "10:00", "11:00"),
    hours([0], "08:00", "09:00"),
    hours([8], "08:00", "09:00"),
    hours(daily, "09:00", "09:00"),
    hours(daily, "25:00", "01:00"),
    hours(daily, "19:60", "21:00"),
    hours(daily, "9:00", "11:00"),
    Array(15).fill({ days: [1], range: null }),
  ]) {
    assert.equal(
      pushFilters.safeParse({ ...allPush, hours: invalid }).success,
      false
    );
  }
});
test("발송 대기를 종료 시각까지 제한하고 종료 후에는 요청하지 않는다", async () => {
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    expirationTime: null,
    keys: {
      auth: randomBytes(16).toString("base64url"),
      p256dh: keys().publicKey,
    },
  };
  const notice = { type: "fleet", time: 100, alarm: 1, recovered: 0 };
  let calls = 0,
    ttl;
  const send = async (_, options) => {
    calls++;
    ttl = Number(options.headers.ttl);
    return new Response(null, { status: 201 });
  };
  assert.equal(
    await deliver(subscription, keys(), notice, send, Date.now() + 45000),
    "sent"
  );
  assert.ok(ttl > 0 && ttl <= 45);
  assert.equal(
    await deliver(subscription, keys(), notice, send, Date.now() - 1000),
    "skipped"
  );
  assert.equal(calls, 1);
});
