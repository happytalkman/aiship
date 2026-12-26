import { useRef } from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import {
  daily,
  dayNames,
  maxWindows,
  type PushWindow,
} from "@/lib/push-filters";

const presets = [
  { label: "매일", days: daily },
  { label: "평일", days: daily.slice(0, 5) },
  { label: "주말", days: daily.slice(5) },
];

function newWindow(): PushWindow {
  return { days: daily, range: { start: "09:00", end: "18:00" } };
}

export function PushHoursEditor({
  hours,
  change,
}: {
  hours?: PushWindow[];
  change: (hours?: PushWindow[]) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  function append() {
    change([...(hours ?? []), newWindow()]);
    requestAnimationFrame(() =>
      list.current?.lastElementChild?.scrollIntoView({ block: "nearest" })
    );
  }
  return (
    <fieldset className="push-hours">
      <legend>
        수신 시간 <small>한국 시간 · KST</small>
      </legend>
      <div className="push-options">
        <button aria-pressed={!hours} onClick={() => change()}>
          {!hours && <Check />}항상 수신
        </button>
        <button
          aria-pressed={!!hours}
          onClick={() => {
            if (!hours) append();
          }}
        >
          {hours && <Check />}요일·시간 지정
        </button>
      </div>
      {hours && (
        <>
          <div ref={list}>
            {hours.map(({ days, range }, index) => {
              const position = index + 1;
              const update = (next: PushWindow) =>
                change(hours.map((entry, i) => (i === index ? next : entry)));
              const issue = !days.length
                ? "요일을 한 개 이상 선택하세요."
                : range && (!range.start || !range.end)
                ? "시작과 종료 시간을 모두 입력하세요."
                : range && range.start === range.end
                ? "시작과 종료가 같습니다. 종일 받으려면 ‘하루 종일’을 선택하세요."
                : "";
              return (
                <div
                  className="push-window"
                  key={index}
                  role="group"
                  aria-label={"시간대 " + position}
                >
                  <div className="window-head">
                    <b>시간대 {position}</b>
                    {hours.length > 1 && (
                      <button
                        aria-label={"시간대 " + position + " 삭제"}
                        onClick={() =>
                          change(hours.filter((_, i) => i !== index))
                        }
                      >
                        <Trash2 />
                        삭제
                      </button>
                    )}
                  </div>
                  <div className="window-presets">
                    {presets.map((preset) => (
                      <button
                        key={preset.label}
                        aria-pressed={days.join() === preset.days.join()}
                        onClick={() => update({ days: preset.days, range })}
                      >
                        {preset.label}
                      </button>
                    ))}
                    <button onClick={() => update({ days: [], range })}>
                      선택 해제
                    </button>
                  </div>
                  <div className="window-days">
                    {dayNames.map((name, i) => {
                      const day = i + 1;
                      const selected = days.includes(day);
                      return (
                        <button
                          key={day}
                          aria-label={name + "요일"}
                          aria-pressed={selected}
                          onClick={() =>
                            update({
                              days: selected
                                ? days.filter((d) => d !== day)
                                : [...days, day].sort(),
                              range,
                            })
                          }
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    className="window-all"
                    aria-pressed={!range}
                    onClick={() =>
                      update({ days, range: range ? null : newWindow().range })
                    }
                  >
                    <span>{!range && <Check />}</span>하루 종일
                  </button>
                  {range && (
                    <div className="window-clock">
                      <label>
                        시작
                        <input
                          type="time"
                          value={range.start}
                          onChange={(event) =>
                            update({
                              days,
                              range: { ...range, start: event.target.value },
                            })
                          }
                        />
                      </label>
                      <label>
                        종료
                        {range.start &&
                          range.end &&
                          range.end < range.start && <strong>다음 날</strong>}
                        <input
                          type="time"
                          value={range.end}
                          onChange={(event) =>
                            update({
                              days,
                              range: { ...range, end: event.target.value },
                            })
                          }
                        />
                      </label>
                    </div>
                  )}
                  {issue && <p role="alert">{issue}</p>}
                </div>
              );
            })}
          </div>
          {hours.length < maxWindows && (
            <button className="filter window-add" onClick={append}>
              <Plus />
              시간대 추가
            </button>
          )}
          <p>
            시작 요일을 선택하세요. 종료가 시작보다 이르면 다음 날까지
            이어집니다. 선택한 시간 밖의 알림도 내역에 남습니다.
          </p>
        </>
      )}
    </fieldset>
  );
}
