import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, CircleAlert, CircleCheck, X } from "lucide-react";
import type { Report } from "@/lib/fleet";
import { kstTime } from "@/lib/incidents";
import {
  alertLimit,
  alertStorageKey,
  storedAlerts,
  type AlertLog,
  type AlertStorage,
  type AlertChange,
  updateAlerts,
  restoreAlerts,
  saveAlerts,
} from "@/lib/fleet-alerts";
import { AlertSync, useAlertSync } from "./alert-sync";
import { PushSettings } from "./push-settings";
import "./alerts.css";

// Serialize changes across tabs when Web Locks are available. Browser
// storage policies can also deny access to the lock manager.
async function withAlertLock(run: () => void) {
  let started = false;
  try {
    if (navigator.locks) {
      await navigator.locks.request(alertStorageKey, () => {
        started = true;
        run();
      });
      return;
    }
  } catch (error) {
    if (started) throw error;
  }
  run();
}

function useAlertHistory(report: Report) {
  const [state, show] = useState<{ log: AlertLog; storage: AlertStorage }>(
    () => ({
      log: restoreAlerts(report),
      storage: "browser",
    })
  );
  const current = useRef(state);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    function sync(event: StorageEvent | PageTransitionEvent) {
      if ("key" in event) {
        if (event.key !== alertStorageKey && event.key !== null) return;
      } else if (!event.persisted || current.current.storage === "memory")
        return;
      const saved = storedAlerts();
      const { log, storage } = current.current;
      if (saved && saved.log.mode !== log.mode) return;
      current.current = saved ?? { log: { ...log, items: [] }, storage };
      show(current.current);
    }
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      active.current = false;
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, []);

  const commit = useCallback(
    (change: (prev: AlertLog) => AlertLog, incoming?: Report) => {
      void withAlertLock(() => {
        if (!active.current) return;
        const { log, storage } = current.current;
        // Retry unsaved changes from memory before trusting stale disk data.
        const saved = storage === "memory" ? undefined : storedAlerts();
        if (!incoming && saved && saved.log.mode !== log.mode) return;
        const newest = incoming
          ? Math.max(
              incoming.serverTime,
              Date.parse(incoming.fleet.measuredAt),
              log.measuredAt,
              Date.now()
            )
          : Infinity;
        const base =
          saved &&
          saved.log.mode === log.mode &&
          saved.log.measuredAt >= log.measuredAt &&
          saved.log.measuredAt <= newest
            ? saved.log
            : log;
        const next = change(base);
        const persisted =
          saved?.storage === "browser" &&
          next === saved.log &&
          !saved.hasLegacy;
        current.current = {
          log: next,
          storage: persisted ? "browser" : saveAlerts(next),
        };
        show(current.current);
      });
    },
    []
  );

  useEffect(() => {
    commit((prev) => updateAlerts(prev, report), report);
  }, [report, commit]);

  return { ...state, commit };
}

export function FleetAlerts({
  report,
  admin,
  choose,
}: {
  report: Report;
  admin: boolean;
  choose: (ship: string) => void;
}) {
  const { log: local, storage, commit } = useAlertHistory(report);
  const [clearing, setClearing] = useState<Set<string>>();
  const [isOpen, setOpen] = useState(false);
  const [onlyUnread, filter] = useState(false);
  const [dismissed, dismiss] = useState(local.items[0]?.id ?? "");
  const sync = useAlertSync(report, admin, local, dismiss);
  const { remote, busy } = sync;
  const alertItems = remote?.items ?? (remote || sync.error ? local.items : []);
  const forwarding = new Map(remote?.escalations?.map((e) => [e.id, e]));
  const waiting = new Set([...(remote?.repeating ?? []), ...forwarding.keys()]);
  const pending = (report.activeUrgent ?? []).filter((e) => waiting.has(e.id));
  // Keep pending alarms reachable even after the 50-item journal rolls over.
  const idsPending = new Set(pending.map((e) => e.id));
  const items = [
    ...pending,
    ...alertItems.filter((e) => !idsPending.has(e.id)),
  ].slice(0, alertLimit);
  const disabled = busy || !remote;
  const scope =
    remote?.kind === "admin"
      ? "관리자 공용 목록"
      : remote?.kind === "linked"
        ? "연결된 모든 기기"
        : storage === "browser"
          ? "이 브라우저"
          : "이 탭";
  useEffect(() => setClearing(undefined), [remote?.scope]);

  async function apply(change: AlertChange) {
    if (!remote) return false;
    if (remote.kind) return sync.run(change);
    if (
      report.mode === "telemetry" &&
      change.ids.some(
        (id) =>
          waiting.has(id) ||
          alertItems.some((e) => e.id === id && e.severity === "긴급")
      ) &&
      !(await sync.run(change))
    )
      return false;
    const ids = new Set(change.ids);
    commit((prev) => ({
      ...prev,
      items:
        change.action === "clear"
          ? prev.items.filter((item) => !ids.has(item.id))
          : prev.items.map((item) =>
              ids.has(item.id) ? { ...item, read: true } : item
            ),
    }));
    return true;
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const latest = items[0];
  const latestId = latest?.id;
  const unread = items.filter((item) => !item.read);
  const shown = onlyUnread ? unread : items;
  useEffect(() => {
    if (!latestId || latestId === dismissed) return;
    const timer = setTimeout(() => dismiss(latestId), 9000);
    return () => clearTimeout(timer);
  }, [latestId, dismissed]);

  const open = useCallback(() => {
    setClearing(undefined);
    setOpen(true);
    filter(false);
    dismiss(latestId);
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [latestId]);

  useEffect(() => {
    if (location.hash === "#alerts") {
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search
      );
      open();
    }
    const receive = (event: MessageEvent) => {
      if (event.data?.type === "open-fleet-alerts") {
        open();
        void sync.run();
      }
    };
    navigator.serviceWorker?.addEventListener("message", receive);
    return () =>
      navigator.serviceWorker?.removeEventListener("message", receive);
  }, [open, sync.run]);

  return (
    <>
      <button
        className="filter alerts-open"
        aria-haspopup="dialog"
        onClick={open}
      >
        <Bell />
        관제 알림
        {unread.length > 0 && (
          <span aria-label={"미확인 " + unread.length + "건"}>
            {unread.length}
          </span>
        )}
      </button>
      <div
        className="fleet-toast"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {latest && !latest.read && dismissed !== latest.id && !isOpen && (
          <div data-tone={latest.label.endsWith("복구") ? "ok" : "alarm"}>
            <button onClick={open}>
              <Bell />
              <span>
                <b>
                  {latest.severity ?? "일반"}
                  {latest.escalated ? " 상향" : ""} · {latest.label} ·{" "}
                  {latest.ship}
                </b>
                <span>{latest.detail}</span>
              </span>
            </button>
            <button
              aria-label="알림 배너 닫기"
              onClick={() => dismiss(latest.id)}
            >
              <X />
            </button>
          </div>
        )}
      </div>
      <dialog
        className="fleet-alerts"
        aria-labelledby="fleet-alert-heading"
        ref={dialog}
        onClose={(event) => {
          if (event.target !== event.currentTarget) return;
          setOpen(false);
          sync.setCode("");
          dismiss(latestId);
        }}
      >
        <div className="sheet-head">
          <h2 id="fleet-alert-heading">
            관제 알림 <small>미확인 {unread.length}건</small>
          </h2>
          <button
            aria-label="관제 알림 닫기"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <p className="alert-description">
          {report.mode === "demo" ? "시뮬레이션" : "관제 서버"} · 전체 함정 ·
          한국 시간
          <br />
          장애와 네트워크 연결 변화를 최근 {alertLimit}건까지 표시합니다.
        </p>
        {isOpen && (
          <AlertSync
            key={remote?.kind === "admin" ? "admin" : "guest"}
            sync={sync}
          />
        )}
        {isOpen && (
          <PushSettings
            admin={remote?.kind === "admin"}
            assignedLevel={remote?.operator?.level ?? undefined}
            report={report}
            items={items}
          />
        )}
        <div className="alert-controls">
          <div className="tabs">
            <button aria-pressed={!onlyUnread} onClick={() => filter(false)}>
              전체
            </button>
            <button aria-pressed={onlyUnread} onClick={() => filter(true)}>
              미확인
            </button>
          </div>
          <button
            className="filter"
            disabled={disabled || !unread.length}
            onClick={() =>
              void apply({ action: "read", ids: unread.map((item) => item.id) })
            }
          >
            <CheckCheck />
            모두 확인
          </button>
        </div>
        <div className="alert-rows" key={String(onlyUnread)}>
          {shown.length === 0 && (
            <p className="no-items">
              {onlyUnread
                ? "미확인 알림이 없습니다."
                : "아직 감지된 변화가 없습니다."}
            </p>
          )}
          {shown.map((item) => {
            const escalation = forwarding.get(item.id);
            const restored = item.label.endsWith("복구");
            const present = report.fleet.vessels.some(
              (v) => v.name === item.ship
            );
            return (
              <div
                className="alert-row"
                key={item.id}
                data-tone={restored ? "ok" : "alarm"}
                data-read={item.read}
              >
                {restored ? <CircleCheck /> : <CircleAlert />}
                <div>
                  <div className="alert-meta">
                    <span
                      className="severity-flag"
                      data-level={item.severity ?? "일반"}
                    >
                      {item.severity ?? "일반"}
                      {item.escalated ? " 상향" : ""}
                    </span>
                    <strong>{item.label}</strong>
                    <time dateTime={new Date(item.time).toISOString()}>
                      {kstTime(item.time).slice(5)}
                    </time>
                    {!item.read && (
                      <span>
                        {remote?.repeating?.includes(item.id)
                          ? "반복 중"
                          : "미확인"}
                      </span>
                    )}
                  </div>
                  {escalation && (
                    <div
                      className="forward-state"
                      data-sent={!!escalation.sentLevel}
                    >
                      {escalation.sentAt !== undefined && (
                        <div>
                          {escalation.sentLevel}단계 전달됨 ·{" "}
                          {kstTime(escalation.sentAt).slice(5)}
                        </div>
                      )}
                      {escalation.due !== undefined && (
                        <div>
                          {escalation.nextLevel}단계{" "}
                          {escalation.due <= report.serverTime
                            ? "전달 대기"
                            : "전달 예정 · " + kstTime(escalation.due).slice(5)}
                        </div>
                      )}
                      {escalation.allLevelsDue !== undefined && (
                        <div className="all-levels-next">
                          전체 관리자 반복 · 다음{" "}
                          {kstTime(escalation.allLevelsDue).slice(5)}
                        </div>
                      )}
                      {escalation.missingLevel && (
                        <div className="missing-stage">
                          {escalation.missingLevel}단계 수신 기기 없음 · 자동
                          전달 중단
                        </div>
                      )}
                    </div>
                  )}
                  <p>
                    {item.ship} · {item.detail}
                  </p>
                </div>
                <div className="alert-row-actions">
                  {(idsPending.has(item.id) ||
                    (remote?.operator &&
                      present &&
                      !item.read &&
                      !restored &&
                      item.severity === "긴급")) && (
                    <button
                      className="filter"
                      disabled={disabled}
                      onClick={() =>
                        void apply({ action: "read", ids: [item.id] })
                      }
                    >
                      확인
                    </button>
                  )}
                  <button
                    className="filter"
                    aria-label={present ? item.ship + " 함정 보기" : undefined}
                    disabled={disabled || (!present && item.read)}
                    onClick={async () => {
                      if (
                        !item.read &&
                        !(await apply({ action: "read", ids: [item.id] }))
                      )
                        return;
                      if (present) {
                        dialog.current?.close();
                        choose(item.ship);
                      }
                    }}
                  >
                    {present ? "함정 보기" : item.read ? "확인됨" : "확인"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="alert-foot">
          {clearing ? (
            <>
              <p>
                {scope}의 알림 {clearing.size}건을 지울까요?{" "}
                {forwarding.size > 0 &&
                  "확인 전인 상위 관리자 전달은 계속됩니다. "}
                실제 장애 기록은 유지됩니다.
              </p>
              <div>
                <button
                  className="filter"
                  onClick={() => setClearing(undefined)}
                >
                  취소
                </button>
                <button
                  className="filter"
                  disabled={disabled}
                  onClick={async () => {
                    if (!(await apply({ action: "clear", ids: [...clearing] })))
                      return;
                    setClearing(undefined);
                    filter(false);
                  }}
                >
                  지우기
                </button>
              </div>
            </>
          ) : (
            <>
              {remote?.kind ? (
                <p>
                  확인과 삭제는 {scope}에 반영됩니다. 자동 갱신 중에는 10초마다
                  동기화합니다.
                </p>
              ) : storage === "browser" ? (
                <p>
                  같은 브라우저 프로필로 다시 열면 알림과 확인 상태가
                  유지됩니다.
                </p>
              ) : storage === "tab" ? (
                <p role="alert">
                  브라우저 저장이 제한되어 이 탭에서만 알림이 유지됩니다.
                </p>
              ) : (
                <p role="alert">
                  브라우저에 저장할 수 없어 새로고침 시 변경 사항이 사라질 수
                  있습니다.
                </p>
              )}
              {items.length > 0 && (
                <button
                  className="filter"
                  disabled={disabled}
                  onClick={() =>
                    setClearing(new Set(items.map((item) => item.id)))
                  }
                >
                  기록 지우기
                </button>
              )}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
