import { useEffect, useRef, useState } from "react";
import { History, RefreshCw, X } from "lucide-react";
import { kstTime, normalized } from "@/lib/records";
import { ActionSummary, ActionEditor, statuses } from "./emergency-action";
import type { EmergencyRecord, Receipt } from "@/lib/emergency-history";
import "./emergency-history.css";

const views = ["전체", "미확인", "확인 완료", "긴급 종료"] as const;
function statusOf(e: EmergencyRecord) {
  return e.ack ? "확인 완료" : e.active ? "미확인" : "긴급 종료";
}

function HistoryCard({
  entry: e,
  edit,
}: {
  entry: EmergencyRecord;
  edit: (record: EmergencyRecord & { ack: Receipt }) => void;
}) {
  const { ack, repeat } = e;
  const totals = repeat ? [repeat.one, repeat.two, repeat.three] : [0, 0, 0];
  const unknown = e.dutyCount === undefined;
  const state = statusOf(e);
  return (
    <article className="emergency-card">
      <div className="emergency-title">
        <h4>
          {e.ship} · {e.detail}
        </h4>
        <b data-state={state}>{state}</b>
      </div>
      <p>
        {e.label} · {kstTime(e.time)}
      </p>
      <ol aria-label="단계별 최초 전달">
        {[1, 2, 3].map((level, i) => {
          const step = e.steps.find((s) => s.level === level);
          return (
            <li key={level} data-sent={!!step}>
              <b>{level}단계</b>
              {step ? (
                <>
                  <time dateTime={new Date(step.sent).toISOString()}>
                    {kstTime(step.sent).slice(5, 10)}
                    <strong>{kstTime(step.sent).slice(11)}</strong>
                  </time>
                  {step.devices != null && <div>{step.devices}대 전달</div>}
                </>
              ) : (
                <div>전달 기록 없음</div>
              )}
              {totals[i] > 0 && <div>반복 {totals[i]}건</div>}
            </li>
          );
        })}
      </ol>
      <div className="emergency-repeat">
        <strong>
          전체 반복{" "}
          {repeat ? repeat.rounds + "회" : unknown ? "기록 없음" : "0회"}
        </strong>
        {repeat && (
          <div>
            총 {totals.reduce((a, b) => a + b, 0)}건 · 최근{" "}
            {kstTime(repeat.latest).slice(5)}
          </div>
        )}
      </div>
      {!!e.dutyCount && (
        <p>
          개별 당직 반복 {e.dutyCount}건{" "}
          {e.dutyLast && "· 최근 " + kstTime(e.dutyLast).slice(5)}
        </p>
      )}
      {unknown && (
        <p>이전 장애의 반복 횟수는 이력 기능 적용 이후만 집계됩니다.</p>
      )}
      <div className="emergency-ack">
        {ack ? (
          <>
            <b>
              확인 ·{" "}
              {ack.display_name
                ? ack.display_name +
                  " · " +
                  ack.affiliation +
                  " (" +
                  ack.username +
                  ")"
                : (ack.username ?? "계정 기록 없음")}
              {ack.supervisor_level
                ? " · " + ack.supervisor_level + "단계"
                : ack.display_name
                  ? " · 포털 관리자"
                  : ""}
            </b>
            <time dateTime={new Date(ack.confirmed).toISOString()}>
              {kstTime(ack.confirmed)}
            </time>
          </>
        ) : e.active ? (
          "관리자 확인 대기 중"
        ) : (
          "관리자 확인 기록 없음"
        )}
      </div>
      {ack && <ActionSummary receipt={ack} edit={() => edit({ ...e, ack })} />}
    </article>
  );
}

export function EmergencyHistory() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, edit] = useState<EmergencyRecord & { ack: Receipt }>();
  const [mine, onlyMine] = useState(false);
  const [stage, filter] = useState("");
  const [notice, announce] = useState("");
  const [open, show] = useState(false);
  const [view, select] = useState<(typeof views)[number]>("전체");
  const [search, setSearch] = useState("");
  const [items, update] = useState<EmergencyRecord[]>();
  const [error, warn] = useState("");
  const [reload, refresh] = useState(0);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const res = await fetch("/api/alerts/history", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(8000),
          ]),
        });
        if (controller.signal.aborted) return;
        if (res.status === 401 || res.status === 403) {
          edit(undefined);
          update(undefined);
          warn("관리자 로그인 후 다시 열어 주세요.");
          return;
        }
        if (!res.ok) throw Error();
        const { records } = (await res.json()) as {
          records: EmergencyRecord[];
        };
        if (controller.signal.aborted) return;
        update(records);
        warn("");
      } catch {
        if (controller.signal.aborted) return;
        warn("이력을 갱신하지 못했습니다. 다시 시도해 주세요.");
      }
      timer = setTimeout(read, 10000);
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, reload]);
  const words = search.trim().split(/\s+/).map(normalized);
  const matches = items?.filter((e) => {
    const text = normalized(
      [
        e.ship,
        e.detail,
        e.label,
        e.ack?.display_name,
        e.ack?.affiliation,
        e.ack?.username,
        e.ack?.note,
        e.ack?.status,
      ].join(" ")
    );
    return words.every((word) => text.includes(word));
  });
  const filtered = (v: typeof view) =>
    v === "전체" ? matches : matches?.filter((e) => statusOf(e) === v);
  const confirmed = filtered("확인 완료")?.filter(
    (e) => !mine || e.ack?.editable
  );
  const actionState = (e: EmergencyRecord) =>
    e.ack?.status ?? (e.ack?.display_name ? "조치 대기" : "");
  const visible =
    view === "확인 완료"
      ? confirmed?.filter((e) => !stage || actionState(e) === stage)
      : filtered(view);
  return (
    <>
      <button
        className="filter"
        aria-haspopup="dialog"
        onClick={() => {
          select("전체");
          setSearch("");
          filter("");
          onlyMine(false);
          announce("");
          show(true);
          dialog.current?.showModal();
        }}
      >
        <History />
        긴급 전달 이력
      </button>
      <dialog
        ref={dialog}
        className="push-editor emergency-history"
        aria-labelledby="emergency-heading"
        onClose={() => {
          show(false);
          update(undefined);
          warn("");
        }}
      >
        <header>
          <h3 id="emergency-heading">긴급 전달 이력</h3>
          <button
            aria-label="전달 이력 새로고침"
            onClick={() => refresh((v) => v + 1)}
          >
            <RefreshCw />
          </button>
          <button
            aria-label="전달 이력 닫기"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </header>
        <div className="emergency-filter">
          {views.map((v) => (
            <button
              key={v}
              aria-pressed={view === v}
              onClick={() => {
                select(v);
                filter("");
                onlyMine(false);
                announce("");
              }}
            >
              {v} <b>{filtered(v)?.length ?? "–"}</b>
            </button>
          ))}
          <input
            type="search"
            aria-label="함정·장애·확인자·소속·조치 검색"
            placeholder="함정·장애·확인자·소속·조치 검색"
            maxLength={100}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {view === "확인 완료" && (
          <div className="action-filters" role="group" aria-label="조치별 조회">
            <button aria-pressed={mine} onClick={() => onlyMine(!mine)}>
              내 확인 건
            </button>
            {["조치 대기", ...statuses].map((v) => (
              <button
                key={v}
                aria-pressed={stage === v}
                onClick={() => filter(stage === v ? "" : v)}
              >
                {v}{" "}
                <b>
                  {confirmed?.filter((e) => actionState(e) === v).length ?? 0}
                </b>
              </button>
            ))}
          </div>
        )}
        {notice && (
          <p className="action-notice" role="status">
            {notice}
          </p>
        )}
        <div className="push-scroll" key={view + search + stage + mine}>
          <p>
            최근 긴급 장애 50건
            {(items?.length ?? 0) > 50 ? " 및 이전 조치 건" : ""} · 한국 시간 ·
            10초마다 갱신
          </p>
          {view === "확인 완료" ? (
            <p>
              최초 확인자가 조치를 등록합니다. 완료 시각은 저장할 때 자동으로
              기록됩니다.
            </p>
          ) : (
            <p>
              단계별 시각은 푸시 서비스의 최초 수락 기준입니다. 전체 반복은 여러
              기기로 동시에 보내도 1회로 집계합니다.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {!items && !error && <p role="status">기록을 불러오는 중입니다.</p>}
          {visible?.length === 0 && (
            <p className="no-items">
              {items?.length
                ? "해당하는 장애가 없습니다."
                : "아직 관제 서버에 기록된 긴급 장애가 없습니다."}
            </p>
          )}
          {visible?.map((entry) => (
            <HistoryCard
              key={entry.id}
              entry={entry}
              edit={(record) => {
                announce("");
                edit(record);
              }}
            />
          ))}
        </div>
      </dialog>
      {editing && (
        <ActionEditor
          entry={editing}
          close={() => {
            edit(undefined);
            refresh((v) => v + 1);
          }}
          saved={(record) => {
            update((prev) =>
              prev?.map((e) =>
                e.id === record.event_id && e.ack
                  ? { ...e, ack: { ...e.ack, ...record } }
                  : e
              )
            );
            announce(editing.ship + " · " + record.status + " 저장됨");
            edit(undefined);
            refresh((v) => v + 1);
          }}
        />
      )}
    </>
  );
}
