import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { providerEndpoint, pushSummary, deliver } from "../lib/fleet-push.ts";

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
