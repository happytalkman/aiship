// This worker handles notifications only. Never intercept dashboard requests.
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting())
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim())
);
self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data?.json();
  } catch {}
  const test = data?.type === "test";
  const urgent = data?.type === "fleet" && data.urgent === true;
  const counts = [];
  if (data?.type === "fleet") {
    if (Number.isInteger(data.alarm) && data.alarm > 0)
      counts.push("장애·연결 끊김 " + data.alarm + "건");
    if (Number.isInteger(data.recovered) && data.recovered > 0)
      counts.push("복구 " + data.recovered + "건");
  }
  event.waitUntil(
    self.registration.showNotification(
      test
        ? "관제 알림 · 수신 테스트"
        : urgent && data.allLevels
        ? "전체 관리자 반복 · 미확인 긴급 장애"
        : urgent && data.escalation
        ? (data.escalationLevel ?? 1) +
          "단계 상위 관리자 전달 · 미확인 긴급 장애"
        : urgent && data.reminder
        ? "미확인 긴급 장애 · 반복 알림"
        : urgent
        ? data.alarm > 0
          ? "긴급 · 함정 통합 관제"
          : "긴급 장애 복구 · 함정 통합 관제"
        : "함정 통합 관제",
      {
        body: test
          ? "이 기기에서 푸시 알림을 받을 수 있습니다."
          : counts.join(" · ") || "새 관제 알림을 확인하세요.",
        icon: "/aiship-web.png",
        lang: "ko",
        renotify: urgent && data.reminder === true,
        tag: test
          ? "fleet-test"
          : urgent && data.allLevels
          ? "fleet-all-levels"
          : urgent && data.escalation
          ? "fleet-escalation-" + data.time
          : urgent && data.reminder
          ? "fleet-reminder"
          : (urgent ? "fleet-urgent-" : "fleet-") + (data?.time ?? Date.now()),
      }
    )
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const dashboard = windows.find(
        (client) => new URL(client.url).pathname === "/dashboard"
      );
      if (dashboard) {
        await dashboard.focus();
        dashboard.postMessage({ type: "open-fleet-alerts" });
        return;
      }
      await self.clients.openWindow("/dashboard#alerts");
    })()
  );
});
