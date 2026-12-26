import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { providerEndpoint, pushSummary, deliver } from "../lib/fleet-push.ts";
import { allPush, readFilters, pushFilters } from "../lib/push-filters.ts";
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
  ]) {
    handlers.push({ data: { json: () => payload }, waitUntil });
    await pending;
  }
  assert.match(notices[0].title, /테스트/);
  assert.match(notices[1].body, /2건.*복구 1건/);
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
