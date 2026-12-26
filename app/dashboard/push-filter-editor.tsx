import { useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { severityLevels } from "@/lib/severity.mjs";
import { PushHoursEditor } from "./push-hours-editor";
import type { Report } from "@/lib/fleet";
import type { FleetAlert } from "@/lib/fleet-alerts";
import {
  allPush,
  pushFilters,
  pushLabels,
  repeatMinutes,
  type PushFilters,
} from "@/lib/push-filters";

function Choices<T extends string>({
  heading,
  all,
  options,
  selected,
  change,
}: {
  heading: string;
  all: string;
  options: readonly T[];
  selected: T[] | null;
  change: (next: T[] | null) => void;
}) {
  const [query, search] = useState("");
  const matches = options.filter((option) =>
    option.toLowerCase().includes(query.trim().toLowerCase())
  );
  const shown = matches.slice(0, 100);
  return (
    <fieldset>
      <legend>
        {heading}{" "}
        <small>
          {selected === null ? "전체" : selected.length + "개 선택"}
        </small>
      </legend>
      {options.length > 10 && (
        <input
          type="search"
          aria-label={heading + " 검색"}
          placeholder={heading + " 검색"}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      )}
      <div className="push-options">
        <button aria-pressed={selected === null} onClick={() => change(null)}>
          {selected === null && <Check />}
          {all}
        </button>
        {shown.map((option) => {
          const checked = selected?.includes(option) ?? false;
          return (
            <button
              key={option}
              aria-pressed={checked}
              onClick={() =>
                change(
                  checked
                    ? selected!.filter((item) => item !== option)
                    : [...(selected ?? []), option]
                )
              }
            >
              {checked && <Check />}
              {option}
            </button>
          );
        })}
      </div>
      {matches.length > shown.length && (
        <p>처음 100개만 표시됩니다. 검색으로 범위를 좁혀 주세요.</p>
      )}
      {options.length > 0 && !matches.length && <p>검색 결과가 없습니다.</p>}
      {selected && selected.length > 100 && (
        <p role="alert">최대 100개까지 선택할 수 있습니다.</p>
      )}
      {selected?.length === 0 && (
        <p role="alert">{heading} 항목을 한 개 이상 선택하세요.</p>
      )}
    </fieldset>
  );
}

export function PushFilterEditor({
  admin,
  assignedLevel,
  initial,
  report,
  items,
  enabled,
  busy,
  error,
  close,
  save,
}: {
  admin: boolean;
  assignedLevel?: 1 | 2 | 3;
  initial: PushFilters;
  report: Report;
  items: FleetAlert[];
  enabled: boolean;
  busy: boolean;
  error: string;
  close: () => void;
  save: (filters: PushFilters) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, edit] = useState(initial);
  // Keep the options stable while the dashboard refreshes in the background.
  const [ships] = useState(() => [
    ...new Set([
      ...(initial.ships ?? []),
      ...report.fleet.vessels.map((v) => v.name),
    ]),
  ]);
  const [titles] = useState(() => [
    ...new Set([
      ...(initial.titles ?? []),
      ...report.fleet.vessels.flatMap((v) => v.incidents.map((i) => i.title)),
      ...items.filter((i) => i.label.startsWith("장애")).map((i) => i.detail),
    ]),
  ]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const incidents =
    draft.labels === null ||
    draft.labels.some((label) => label.startsWith("장애"));
  const canRepeat =
    (!draft.severities || draft.severities.includes("긴급")) &&
    (!draft.labels ||
      draft.labels.some((l) => l === "장애 발생" || l === "연결 끊김"));
  const filters = {
    ...draft,
    titles: incidents ? draft.titles : null,
    repeatMinutes:
      canRepeat && !draft.escalationMinutes ? draft.repeatMinutes : undefined,
    escalationMinutes: canRepeat ? draft.escalationMinutes : undefined,
    escalationLevel:
      canRepeat && draft.escalationMinutes
        ? (assignedLevel ?? draft.escalationLevel ?? 1)
        : undefined,
  };
  const level = assignedLevel ?? draft.escalationLevel ?? 1;
  const valid = pushFilters.safeParse(filters).success;
  return (
    <dialog
      className="push-editor"
      ref={dialog}
      aria-labelledby="push-heading"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h3 id="push-heading">푸시 수신 조건</h3>
        <button aria-label="수신 조건 닫기" disabled={busy} onClick={close}>
          <X />
        </button>
      </header>
      <div className="push-scroll">
        <p>
          선택한 함정에서 선택한 유형의 변화가 생기면 이 기기로 알립니다. 각
          항목은 여러 개 선택할 수 있습니다.
        </p>
        <Choices
          heading="장애 심각도"
          all="모든 심각도"
          options={severityLevels}
          selected={draft.severities ?? null}
          change={(severities) => edit({ ...draft, severities })}
        />
        {!draft.severities || draft.severities.includes("긴급") ? (
          <p className="urgent-rule">
            <b>긴급은 24시간 수신</b>선택한 함정·유형·장애명에 맞는 긴급 알림은
            요일과 시간에 관계없이 발송합니다.
          </p>
        ) : (
          <p>
            긴급 알림은 받지 않습니다. 선택한 심각도에 수신 시간을 적용합니다.
          </p>
        )}
        {admin && canRepeat && (
          <fieldset>
            <legend>
              상위 관리자 자동 전달{" "}
              <small>
                {draft.escalationMinutes ? level + "단계 수신" : "꺼짐"}
              </small>
            </legend>
            <div
              className="push-options"
              role="group"
              aria-label="이 기기의 전달 단계"
            >
              {([1, 2, 3] as const).map((n) => (
                <button
                  key={n}
                  disabled={!!assignedLevel && assignedLevel !== n}
                  aria-pressed={level === n}
                  onClick={() => edit({ ...draft, escalationLevel: n })}
                >
                  {level === n && <Check />}
                  {n}단계
                </button>
              ))}
            </div>
            <p className="stage-rule">
              {level === 1
                ? "긴급 장애 발생 후"
                : level - 1 + "단계에 처음 전달된 후"}{" "}
              관리자가 확인하지 않으면 이 기기로 전달합니다.
            </p>
            <div
              className="push-options"
              role="group"
              aria-label="단계별 확인 대기 시간"
            >
              {[0, ...repeatMinutes].map((minutes) => (
                <button
                  key={minutes}
                  aria-pressed={(draft.escalationMinutes ?? 0) === minutes}
                  onClick={() =>
                    edit({ ...draft, escalationMinutes: minutes || undefined })
                  }
                >
                  {(draft.escalationMinutes ?? 0) === minutes && <Check />}
                  {minutes ? minutes + "분 후" : "사용 안 함"}
                </button>
              ))}
            </div>
            <p>
              각 단계의 수신 기기에서 대기 시간을 선택하세요.{" "}
              {level > 1 &&
                "앞 단계에서 같은 장애를 수신해야 다음 단계로 넘어갑니다."}
            </p>
            {draft.escalationMinutes && (
              <p className="push-caution">
                이 기기는 긴급 발생 즉시·반복 알림을 받지 않습니다. 로그아웃
                후에도 자동 전달됩니다. 확인·복구·등급 하향 시 전달을
                취소합니다.
              </p>
            )}
          </fieldset>
        )}
        {canRepeat && !draft.escalationMinutes && (
          <fieldset>
            <legend>
              긴급 반복 알림{" "}
              <small>
                {draft.repeatMinutes
                  ? draft.repeatMinutes + "분 간격"
                  : "최초 1회"}
              </small>
            </legend>
            <div className="push-options">
              {[0, ...repeatMinutes].map((minutes) => (
                <button
                  key={minutes}
                  aria-pressed={(draft.repeatMinutes ?? 0) === minutes}
                  onClick={() =>
                    edit({ ...draft, repeatMinutes: minutes || undefined })
                  }
                >
                  {(draft.repeatMinutes ?? 0) === minutes && <Check />}
                  {minutes ? minutes + "분" : "반복 안 함"}
                </button>
              ))}
            </div>
            <p>
              새 긴급 장애와 연결 끊김을 확인할 때까지 반복합니다. 복구되거나
              심각도가 낮아지면 중단합니다.
            </p>
          </fieldset>
        )}
        <PushHoursEditor
          hours={draft.hours}
          change={(hours) => edit({ ...draft, hours })}
        />
        <Choices
          heading="함정"
          all="전체 함정"
          options={ships}
          selected={draft.ships}
          change={(ships) => edit({ ...draft, ships })}
        />
        <Choices
          heading="장애 유형"
          all="모든 유형"
          options={pushLabels}
          selected={draft.labels}
          change={(labels) => edit({ ...draft, labels })}
        />
        {incidents && (
          <>
            <Choices
              heading="세부 장애명"
              all="모든 장애명"
              options={titles}
              selected={draft.titles}
              change={(titles) => edit({ ...draft, titles })}
            />
            <p>
              장애명은 장애 발생·복구에만 적용됩니다. 연결 끊김·복구는 위에서
              별도로 선택하세요.
            </p>
          </>
        )}
        {report.mode === "demo" && (draft.ships || filters.titles) && (
          <p className="push-caution">
            현재는 시뮬레이션 목록입니다. 실측 전환 후 이름이 다르면 해당 알림을
            받을 수 없으니 다시 확인하세요.
          </p>
        )}
        {draft.ships &&
          draft.ships.some(
            (ship) => !report.fleet.vessels.some((v) => v.name === ship)
          ) && (
            <p className="push-caution">
              선택한 함정 중 현재 관제 목록에 없는 함정이 있습니다.
            </p>
          )}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="push-actions">
        <button
          className="filter"
          disabled={busy}
          onClick={() => edit(allPush)}
        >
          전체로 초기화
        </button>
        <button
          className="filter"
          disabled={!valid || busy}
          onClick={() => save(filters)}
        >
          {busy ? "저장 중" : enabled ? "조건 저장" : "선택하고 푸시 켜기"}
        </button>
      </div>
    </dialog>
  );
}
