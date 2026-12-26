import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";

const api = "/api/alerts/push";
type State = "checking" | "unsupported" | "blocked" | "off" | "on" | "error";
type Result = {
  publicKey?: string;
  enabled?: boolean;
  test?: "pending" | "failed" | "sent";
  error?: string;
};
async function request(
  action?: string,
  subscription?: PushSubscription
): Promise<Result> {
  const response = await fetch(api, {
    cache: "no-store",
    method: action ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "X-Portal": "push" },
    body: action ? JSON.stringify({ action, subscription }) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const result = (await response.json()) as Result;
  if (!response.ok)
    throw new Error(result.error || "푸시 설정을 확인하지 못했습니다.");
  return result;
}

function supportsPush() {
  return (
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}
async function existing() {
  const worker = await navigator.serviceWorker.getRegistration("/dashboard");
  return worker?.pushManager.getSubscription();
}

export function PushSettings({ demo }: { demo: boolean }) {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [expanded, expand] = useState(false);
  const [retry, check] = useState(0);
  useEffect(() => {
    let active = true;
    async function inspect() {
      if (!supportsPush()) return setState("unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      if (Notification.permission !== "granted") return setState("off");
      const subscription = await existing();
      const status = subscription && (await request("status", subscription));
      if (!active) return;
      setState(status?.enabled ? "on" : "off");
      setPending(status?.test === "pending");
      if (status?.test === "failed")
        setMessage("테스트 발송에 실패했습니다. 잠시 후 다시 시도하세요.");
      if (status?.test === "sent")
        setMessage(
          "푸시 서비스에 전달했습니다. 기기의 알림 센터를 확인하세요."
        );
    }
    inspect().catch(() => {
      if (active) setState("error");
    });
    return () => {
      active = false;
    };
  }, [retry]);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => check((n) => n + 1), 4000);
    return () => clearInterval(timer);
  }, [pending]);
  async function change(action: "enable" | "disable" | "test") {
    setBusy(true);
    setMessage("");
    try {
      if (action === "enable") {
        // Ask directly inside the button gesture, including on iOS.
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setState(permission === "denied" ? "blocked" : "off");
          setMessage("알림을 받으려면 이 사이트의 알림 권한을 허용하세요.");
          return;
        }
        const { publicKey } = await request();
        if (!publicKey) throw Error("푸시 서버 설정을 확인해 주세요.");
        await navigator.serviceWorker.register("/fleet-push.js", {
          scope: "/dashboard",
        });
        const worker = await navigator.serviceWorker.ready;
        let sub = await worker.pushManager.getSubscription();
        const bytes = Uint8Array.from(
          atob(publicKey.replace(/-/g, "+").replace(/_/g, "/") + "="),
          (c) => c.charCodeAt(0)
        );
        const previous = sub?.options.applicationServerKey;
        if (
          sub &&
          previous &&
          new Uint8Array(previous).some((n, i) => n !== bytes[i])
        ) {
          await request("disable", sub);
          await sub.unsubscribe();
          sub = null;
        }
        sub ??= await worker.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: bytes,
        });
        await request("enable", sub);
        setState("on");
        setMessage("이 기기의 푸시 알림을 켰습니다.");
      } else {
        const sub = await existing();
        if (!sub) {
          setState("off");
          return;
        }
        await request(action, sub);
        if (action === "disable") {
          setPending(false);
          setState("off");
          await sub.unsubscribe();
          setMessage("이 기기의 푸시 알림을 껐습니다.");
        } else {
          setPending(true);
        }
      }
    } catch (error) {
      setMessage(
        error instanceof Error && /[가-힣]/.test(error.message)
          ? error.message
          : "푸시 서비스에 연결하지 못했습니다. 네트워크와 브라우저 권한을 확인하세요."
      );
    } finally {
      setBusy(false);
    }
  }
  const label = {
    on: "켜짐",
    off: "꺼짐",
    checking: "확인 중",
    unsupported: "지원 안내",
    blocked: "권한 차단",
    error: "연결 확인",
  }[state];
  return (
    <div className="fleet-push">
      <div>
        <button
          className="push-toggle"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <BellRing />이 기기 푸시 알림{" "}
          <span data-on={state === "on"}>{label}</span>
        </button>
        {state === "on" && (
          <button
            className="filter"
            disabled={busy || pending}
            onClick={() => change("test")}
          >
            수신 테스트
          </button>
        )}
        {state === "off" || state === "on" ? (
          <button
            className="filter"
            disabled={busy}
            onClick={() => change(state === "on" ? "disable" : "enable")}
          >
            {busy ? "처리 중" : state === "on" ? "푸시 끄기" : "푸시 켜기"}
          </button>
        ) : (
          state !== "checking" && (
            <button
              className="filter"
              onClick={() => {
                expand(true);
                check((n) => n + 1);
              }}
            >
              확인하기
            </button>
          )
        )}
      </div>
      {demo && <p>시뮬레이션 중에는 테스트만 발송합니다.</p>}
      {state === "blocked" && (
        <p>브라우저의 사이트 설정에서 알림을 허용한 뒤 다시 확인하세요.</p>
      )}
      {(expanded || state === "unsupported") && (
        <p>
          실측 장애와 복구 건수를 기기 알림으로 받습니다. iPhone·iPad는
          Safari에서 홈 화면에 추가한 후 해당 앱을 여세요. 브라우저나 운영체제의
          백그라운드 실행 제한에 따라 수신이 지연될 수 있습니다.
        </p>
      )}
      {state === "unsupported" && (
        <p>현재 환경에서는 웹 푸시를 사용할 수 없습니다.</p>
      )}
      <p role="status">
        {pending
          ? "테스트를 요청했습니다. 약 10초 뒤 알림을 확인하세요."
          : message}
      </p>
    </div>
  );
}
