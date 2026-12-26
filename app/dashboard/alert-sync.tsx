import { useCallback, useEffect, useRef, useState } from "react";
import { EmergencyHistory } from "./emergency-history";
import { AllLevelsSettings } from "./all-levels-settings";
import type { AllLevelsPolicy } from "@/lib/all-levels";
import { CloudCheck, Link2, RefreshCw } from "lucide-react";
import type { AlertLog, AlertChange, FleetAlert } from "@/lib/fleet-alerts";
import type { Report } from "@/lib/fleet";

type Snapshot = {
  scope: string;
  kind?: "admin" | "linked";
  items?: FleetAlert[];
  repeating?: string[];
  operator?: {
    username: string;
    name: string | null;
    affiliation: string | null;
    level: 1 | 2 | 3 | null;
  };
  allLevels?: AllLevelsPolicy;
  escalations?: import("@/lib/repeat").EscalationStatus[];
};
type Command =
  | { action: "allLevels"; minutes: number; revision: number }
  | AlertChange
  | { action: "sync" | "issue" | "unlink" }
  | { action: "join"; code: string };
export function useAlertSync(
  report: Report,
  admin: boolean,
  local: AlertLog,
  dismiss: (id: string) => void
) {
  const [remote, update] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState("");
  const [code, setCode] = useState("");
  const active = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const snapshot = useRef<Snapshot | undefined>(undefined);
  const cache = useRef(local);
  cache.current = local;
  const run = useCallback(
    async (command: Command = { action: "sync" }) => {
      const mutation = command.action !== "sync";
      if (writing.current || (!mutation && active.current)) return;
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      writing.current = mutation;
      if (mutation) {
        setBusy(true);
        warn("");
      }
      const timer = setTimeout(() => controller.abort(), 8000);
      const prev = snapshot.current;
      try {
        const { items, mode, measuredAt } = cache.current;
        const bootstrap =
          (!prev && admin) || (command.action === "issue" && !prev?.kind);
        const subscription =
          typeof Notification !== "undefined" &&
          Notification.permission === "granted"
            ? await navigator.serviceWorker
                ?.getRegistration("/dashboard")
                .then((worker) => worker?.pushManager?.getSubscription())
                .catch(() => undefined)
            : undefined;
        const response = await fetch("/api/alerts", {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json", "X-Portal": "alerts" },
          signal: controller.signal,
          body: JSON.stringify({
            ...command,
            subscription: subscription ?? undefined,
            mode,
            scope: prev?.scope,
            initial: bootstrap ? { mode, items, measuredAt } : undefined,
          }),
        });
        const result = (await response.json()) as Snapshot & {
          code?: string;
          error?: string;
        };
        if (active.current !== controller) return;
        if (!response.ok || !result.scope) {
          warn(result.error || "동기화에 실패했습니다. 다시 시도해 주세요.");
          return;
        }
        if (result.scope !== prev?.scope) {
          dismiss((result.items ?? cache.current.items)[0]?.id ?? "");
          setCode("");
        }
        if (result.code) setCode(result.code);
        const next = {
          scope: result.scope,
          kind: result.kind,
          items: result.items,
          repeating: result.repeating,
          operator: result.operator,
          allLevels: result.allLevels,
          escalations: result.escalations,
        };
        snapshot.current = next;
        update(next);
        warn("");
        return true;
      } catch {
        if (active.current === controller)
          warn("서버에 연결하지 못했습니다. 변경 여부를 다시 확인해 주세요.");
      } finally {
        clearTimeout(timer);
        if (active.current === controller) {
          active.current = null;
          writing.current = false;
          setBusy(false);
        }
      }
    },
    [admin, dismiss]
  );
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    []
  );
  useEffect(() => {
    void run();
  }, [report, run]);
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => setCode(""), 300000);
    return () => clearTimeout(timer);
  }, [code]);
  return { remote, run, error, busy, code, setCode };
}

export function AlertSync({ sync }: { sync: ReturnType<typeof useAlertSync> }) {
  const { run, remote, busy, code, error } = sync;
  const [expanded, expand] = useState(false);
  const [entered, enter] = useState("");
  const clean = entered.toLowerCase().replace(/[\s-]/g, "");
  const linked = remote?.kind === "linked";
  return (
    <div className="alert-sync">
      <div>
        <span>
          {remote?.kind ? (
            <>
              <CloudCheck />
              {linked ? "연결된 기기" : "관리자 계정"} · 서버 동기화
            </>
          ) : remote ? (
            "이 브라우저에서 사용 중"
          ) : (
            "동기화 상태 확인 중"
          )}
        </span>
        {remote?.kind === "admin" && <EmergencyHistory />}
        {remote?.kind === "admin" &&
          !remote.operator?.level &&
          remote.allLevels && (
            <AllLevelsSettings
              policy={remote.allLevels}
              busy={busy}
              error={error}
              save={(minutes, revision) =>
                run({ action: "allLevels", minutes, revision })
              }
            />
          )}
        {remote && remote.kind !== "admin" && (
          <button
            className="filter"
            disabled={busy}
            aria-expanded={expanded}
            onClick={() => {
              expand(!expanded);
              sync.setCode("");
            }}
          >
            <Link2 />
            {expanded ? "접기" : "기기 연결"}
          </button>
        )}
        {(remote?.kind || error) && (
          <button
            className="filter"
            aria-label="알림 다시 동기화"
            disabled={busy}
            onClick={() => void run()}
          >
            <RefreshCw />
          </button>
        )}
      </div>
      {remote?.operator && (
        <p className="operator-info">
          {remote.operator.level
            ? remote.operator.level + "단계"
            : "포털 관리자"}{" "}
          ·{" "}
          {remote.operator.name ? (
            remote.operator.name + " · " + remote.operator.affiliation
          ) : (
            <a href="/admin?supervisors=1">긴급 확인용 이름·소속 등록</a>
          )}{" "}
          ({remote.operator.username}) <a href="/admin">내 계정</a>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {expanded && remote && remote.kind !== "admin" && (
        <section>
          <p>
            {linked
              ? "추가 기기에서 같은 기록을 보려면 코드를 발급하세요. 연결을 해제하면 이 브라우저의 기존 기록으로 돌아갑니다."
              : "기존 기기에서 코드를 발급하면 현재 알림을 서버에 저장합니다. 새 기기에서 코드를 입력하면 기존 기기의 기록을 함께 사용합니다."}
          </p>
          <div>
            <button
              className="filter"
              disabled={busy}
              onClick={() => void run({ action: "issue" })}
            >
              {code ? "코드 재발급" : "연결 코드 발급"}
            </button>
            {code && <output>{code.match(/.{4}/g)?.join("-")}</output>}
            {linked && (
              <button
                className="filter"
                disabled={busy}
                onClick={async () => {
                  if (await run({ action: "unlink" })) expand(false);
                }}
              >
                이 기기 연결 해제
              </button>
            )}
          </div>
          {code && (
            <p>
              5분간 한 번만 사용할 수 있습니다. 확인과 삭제 권한도 공유되므로
              본인 기기에만 입력하세요.
            </p>
          )}
          {!linked && (
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                if (await run({ action: "join", code: clean })) {
                  enter("");
                  expand(false);
                }
              }}
            >
              <input
                aria-label="연결 코드"
                placeholder="다른 기기의 연결 코드"
                autoComplete="off"
                spellCheck={false}
                maxLength={24}
                value={entered}
                onChange={(e) => enter(e.target.value)}
              />
              <button
                className="filter"
                disabled={busy || !/^[0-9a-f]{16}$/.test(clean)}
              >
                연결하기
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
