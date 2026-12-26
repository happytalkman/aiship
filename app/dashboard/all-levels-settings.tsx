import { useRef, useState } from "react";
import { Check, Repeat2, X } from "lucide-react";
import type { AllLevelsPolicy } from "@/lib/all-levels";
import { repeatMinutes } from "@/lib/push-filters";

export function AllLevelsSettings({
  policy,
  busy,
  error,
  save,
}: {
  policy: AllLevelsPolicy;
  busy: boolean;
  error: string;
  save: (minutes: number, revision: number) => Promise<boolean | undefined>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, edit] = useState(policy);
  const changed = policy.updated !== draft.updated;
  return (
    <>
      <button
        className="filter all-levels-toggle"
        disabled={busy}
        aria-haspopup="dialog"
        onClick={() => {
          edit(policy);
          dialog.current?.showModal();
        }}
      >
        <Repeat2 />
        3단계 후 전체 반복{" "}
        <strong>{policy.minutes ? policy.minutes + "분" : "꺼짐"}</strong>
      </button>
      <dialog
        ref={dialog}
        className="push-editor all-levels-editor"
        aria-labelledby="all-levels-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <header>
          <h3 id="all-levels-title">3단계 후 전체 반복</h3>
          <button
            disabled={busy}
            aria-label="전체 반복 설정 닫기"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </header>
        <div className="push-scroll">
          <p>
            3단계 전달 후에도 긴급 장애를 확인하지 않으면 수신 조건에 맞는
            1·2·3단계 관리자 기기에 함께 알립니다.
          </p>
          <fieldset disabled={busy}>
            <legend>
              반복 간격 <small>모든 단계 공통</small>
            </legend>
            <div className="push-options">
              {[0, ...repeatMinutes].map((n) => (
                <button
                  key={n}
                  aria-pressed={draft.minutes === n}
                  onClick={() => edit({ ...draft, minutes: n })}
                >
                  {draft.minutes === n && <Check />}
                  {n ? n + "분" : "반복 안 함"}
                </button>
              ))}
            </div>
          </fieldset>
          {draft.minutes > 0 ? (
            <p className="urgent-rule">
              <b>
                3단계 전달 {draft.minutes}분 후부터 {draft.minutes}분마다
              </b>
              어느 단계에서든 관리자가 확인하거나 장애가 복구·하향되면 멈춥니다.
              간격을 바꾸면 저장 시점부터 다시 기다립니다.
            </p>
          ) : (
            <p className="stage-rule">3단계까지의 순차 전달은 유지됩니다.</p>
          )}
          <p className="all-levels-help">
            각 기기의 전달 단계는 수신 조건에서 지정합니다. 이 설정은 관리자
            계정 전체에 적용됩니다.
          </p>
        </div>
        {(changed || error) && (
          <p role="alert">
            {changed
              ? "다른 기기에서 변경했습니다. 닫은 후 다시 열어 주세요."
              : error}
          </p>
        )}
        <div className="push-actions">
          <button
            className="filter"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            취소
          </button>
          <button
            className="filter"
            disabled={busy || changed || draft.minutes === policy.minutes}
            onClick={async () => {
              if (await save(draft.minutes, draft.updated))
                dialog.current?.close();
            }}
          >
            {busy ? "저장 중" : "전체 반복 저장"}
          </button>
        </div>
      </dialog>
    </>
  );
}
