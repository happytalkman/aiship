import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import type { EmergencyRecord, Receipt } from "@/lib/emergency-history";
import type { ActionRecord, ActionStatus } from "@/lib/emergency-actions";
import { kstTime } from "@/lib/records";

export const statuses = [
  "조치 중",
  "보류",
  "조치 완료",
] as const satisfies readonly ActionStatus[];

async function submit(body: object) {
  const res = await fetch("/api/alerts/history", {
    method: "POST",
    cache: "no-store",
    headers: { "X-Portal": "alerts", "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const result = (await res.json()) as {
    saved?: ActionRecord;
    changes?: ActionRecord[];
    error?: string;
  };
  if (!res.ok) throw Error(result.error || "이력을 다시 열어 주세요.");
  return result;
}
function errorText(error: unknown) {
  return error instanceof Error && error.name === "Error"
    ? error.message
    : "서버 응답을 확인할 수 없습니다. 이력을 새로고침해 주세요.";
}

function Changes({ receipt: r }: { receipt: Receipt }) {
  const [rows, set] = useState<ActionRecord[]>([]);
  const [busy, pending] = useState(false);
  const [error, warn] = useState("");
  const before = rows.at(-1)?.revision ?? r.revision ?? 0;
  async function load() {
    if (busy || before < 2) return;
    pending(true);
    warn("");
    try {
      const { changes } = await submit({
        action: "changes",
        eventId: r.event_id,
        confirmed: r.confirmed,
        before,
      });
      if (!changes?.length) throw Error("이력을 다시 열어 주세요.");
      set((prev) => [...prev, ...changes]);
    } catch (e) {
      warn(errorText(e));
    } finally {
      pending(false);
    }
  }
  return (
    <details
      className="action-versions"
      onToggle={(e) => {
        if (e.currentTarget.open && !rows.length) void load();
      }}
    >
      <summary>이전 조치 기록 {(r.revision ?? 1) - 1}건</summary>
      {rows.map((row) => (
        <div key={row.revision}>
          <b>{row.status}</b> · {kstTime(row.updated)}
          <p>{row.note}</p>
          {row.completed !== null && (
            <div>완료 시각 · {kstTime(row.completed)}</div>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      {before > 1 && (
        <button className="filter" disabled={busy} onClick={load}>
          {busy ? "불러오는 중" : "이전 기록 더 보기"}
        </button>
      )}
    </details>
  );
}

export function ActionSummary({
  receipt: r,
  edit,
}: {
  receipt: Receipt;
  edit: () => void;
}) {
  return (
    <div className="action-summary" data-state={r.status ?? "조치 대기"}>
      <div className="action-line">
        <b>
          {r.status ??
            (r.editable || r.display_name ? "조치 대기" : "조치 기록 없음")}
        </b>
        {!!r.editable && (
          <button className="filter" onClick={edit} aria-haspopup="dialog">
            {r.revision ? "조치 수정" : "조치 등록"}
          </button>
        )}
      </div>
      {r.note && <p>{r.note}</p>}
      {r.completed !== null && (
        <div className="action-done">
          완료 시각 ·{" "}
          <time dateTime={new Date(r.completed).toISOString()}>
            {kstTime(r.completed)}
          </time>
        </div>
      )}
      {r.updated !== null && r.updated !== r.completed && (
        <div>최종 수정 · {kstTime(r.updated)}</div>
      )}
      {(r.revision ?? 0) > 1 && <Changes key={r.revision} receipt={r} />}
    </div>
  );
}

export function ActionEditor({
  entry,
  close,
  saved,
}: {
  entry: EmergencyRecord & { ack: Receipt };
  close: () => void;
  saved: (record: ActionRecord) => void;
}) {
  const { ack } = entry;
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, choose] = useState<ActionStatus>(ack.status ?? "조치 중");
  const [note, change] = useState(ack.note ?? "");
  const [busy, pending] = useState(false);
  const [error, warn] = useState("");
  const unchanged = note.trim() === ack.note && status === ack.status;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || unchanged || !note.trim()) return;
    pending(true);
    warn("");
    try {
      const result = await submit({
        action: "save",
        eventId: entry.id,
        confirmed: ack.confirmed,
        revision: ack.revision ?? 0,
        status,
        note: note.trim(),
      });
      if (!result.saved) throw Error("저장 결과를 확인해 주세요.");
      saved(result.saved);
    } catch (e) {
      warn(errorText(e));
      pending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="push-editor action-editor"
      aria-labelledby="action-editor-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h3 id="action-editor-title">
          {ack.revision ? "조치 수정" : "조치 등록"}
        </h3>
        <button disabled={busy} aria-label="조치 창 닫기" onClick={close}>
          <X />
        </button>
      </header>
      <form onSubmit={save}>
        <div className="push-scroll">
          <h4>
            {entry.ship} · {entry.detail}
          </h4>
          <p>
            확인 · {ack.display_name} · {ack.affiliation}
          </p>
          <p>{kstTime(ack.confirmed)} (한국 시간)</p>
          <fieldset disabled={busy}>
            <legend>처리 상태</legend>
            <div className="push-options">
              {statuses.map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={status === v}
                  onClick={() => choose(v)}
                >
                  {v}
                </button>
              ))}
            </div>
          </fieldset>
          <label htmlFor="emergency-note">
            조치 내용{" "}
            <small>{note.length.toLocaleString("ko-KR")} / 1,000</small>
          </label>
          <textarea
            id="emergency-note"
            required
            disabled={busy}
            maxLength={1000}
            rows={5}
            value={note}
            onChange={(e) => change(e.target.value)}
            placeholder="수행한 조치와 결과, 남은 작업을 입력하세요."
          />
          <p>
            {ack.completed !== null
              ? status === "조치 완료"
                ? "내용만 수정하면 기존 완료 시각이 유지됩니다."
                : "조치를 재개합니다. 이전 완료 시각은 조치 기록에 남습니다."
              : status === "조치 완료"
                ? "저장하면 서버의 현재 시각이 완료 시각으로 기록됩니다."
                : "실제 장애 복구 여부는 관제 데이터에 따라 표시됩니다."}
          </p>
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="push-actions">
          <button
            type="button"
            className="filter"
            disabled={busy}
            onClick={close}
          >
            취소
          </button>
          <button
            className="filter"
            type="submit"
            disabled={busy || unchanged || !note.trim()}
          >
            {busy ? "저장 중" : "조치 저장"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
