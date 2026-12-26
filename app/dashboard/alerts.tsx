import { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, CircleAlert, CircleCheck, X } from "lucide-react";
import type { Report } from "@/lib/fleet";
import { kstTime } from "@/lib/incidents";
import { alertLimit, markRead, updateAlerts } from "@/lib/fleet-alerts";
import "./alerts.css";

export function FleetAlerts({
  report,
  choose,
}: {
  report: Report;
  choose: (ship: string) => void;
}) {
  const [log, setLog] = useState(() => updateAlerts(undefined, report));
  const [isOpen, setOpen] = useState(false);
  const [onlyUnread, filter] = useState(false);
  const [dismissed, dismiss] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const latest = log.items[0];
  const latestId = latest?.id;
  const unread = log.items.filter((item) => !item.read);
  const shown = onlyUnread ? unread : log.items;
  useEffect(() => {
    setLog((previous) => updateAlerts(previous, report));
  }, [report]);

  useEffect(() => {
    if (!latestId) return;
    const timer = setTimeout(() => dismiss(latestId), 9000);
    return () => clearTimeout(timer);
  }, [latestId]);

  function open() {
    setOpen(true);
    filter(false);
    dismiss(latestId);
    dialog.current?.showModal();
  }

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
                  {latest.label} · {latest.ship}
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
        onClose={() => {
          setOpen(false);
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
          <br />이 화면을 연 이후 감지한 장애와 네트워크 연결 변화를 최근{" "}
          {alertLimit}건까지 표시합니다.
        </p>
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
            disabled={!unread.length}
            onClick={() => setLog((prev) => markRead(prev))}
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
                    <strong>{item.label}</strong>
                    <time dateTime={new Date(item.time).toISOString()}>
                      {kstTime(item.time).slice(5)}
                    </time>
                    {!item.read && <span>미확인</span>}
                  </div>
                  <p>
                    {item.ship} · {item.detail}
                  </p>
                </div>
                <button
                  className="filter"
                  aria-label={present ? item.ship + " 함정 보기" : undefined}
                  disabled={!present && item.read}
                  onClick={() => {
                    setLog((prev) => markRead(prev, item.id));
                    if (present) {
                      dialog.current?.close();
                      choose(item.ship);
                    }
                  }}
                >
                  {present ? "함정 보기" : item.read ? "확인됨" : "확인"}
                </button>
              </div>
            );
          })}
        </div>
        <p className="alert-foot">
          확인 상태는 이 탭에서만 유지되며 장애 상태에는 영향을 주지 않습니다.
        </p>
      </dialog>
    </>
  );
}
