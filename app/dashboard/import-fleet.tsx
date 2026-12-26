import { useRef, useState } from "react";
import { Download, Upload, X } from "lucide-react";
import {
  delayedAfter,
  fleetLimit,
  fleetVersion,
  previewFleet,
  summarize,
  type Fleet,
  type Report,
} from "@/lib/fleet";
import { kstTime } from "@/lib/incidents";
import { download } from "./download";

type Snapshot = { report: Report; received: number };
const serverNow = (base: Snapshot) =>
  base.report.serverTime + Date.now() - base.received;

export function ImportFleet({
  current,
  refresh,
}: {
  current: Snapshot;
  refresh: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [base, setBase] = useState<Snapshot>();
  const [preview, setPreview] = useState<Fleet>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [confirmed, confirm] = useState(false);
  const changed =
    base && fleetVersion(base.report) !== fleetVersion(current.report);
  const removed =
    preview && base?.report.mode === "telemetry"
      ? base.report.fleet.vessels.filter(
          (v) => !preview.vessels.some((next) => next.name === v.name)
        )
      : [];

  async function load(file?: File) {
    if (!file || !base) return;
    setError("");
    setPreview(undefined);
    confirm(false);
    setBusy(true);
    try {
      if (file.size > fleetLimit)
        throw new Error("1MiB 이하의 JSON 파일을 선택해 주세요.");
      const text = await file.text();
      setPreview(previewFleet(text, base.report, serverNow(base)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "파일을 읽을 수 없습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!preview || !base || busy || !confirmed || changed) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/fleet", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Portal": "fleet",
          "X-Fleet-Base": fleetVersion(base.report),
        },
        body: JSON.stringify(preview),
      });
      if (response.status === 409) {
        refresh();
        setError(
          "다른 측정값이 먼저 등록되었습니다. 최신 현황을 확인하고 창을 다시 열어 주세요."
        );
      } else if ([401, 403].includes(response.status)) {
        setError("관리자 로그인을 다시 확인해 주세요.");
      } else if (response.status !== 204) {
        setError(
          "등록하지 못했습니다. 파일의 형식과 측정 시각을 확인해 주세요."
        );
      } else {
        setSuccess(true);
        refresh();
      }
    } catch {
      setError(
        "등록 여부를 확인할 수 없습니다. 새로고침 후 최신 측정 시각을 확인해 주세요."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        className="filter"
        onClick={() => {
          setBase(current);
          setSuccess(false);
          setError("");
          setPreview(undefined);
          confirm(false);
          dialog.current?.showModal();
        }}
      >
        <Upload />
        측정값 등록
      </button>
      <dialog
        className="fleet-import"
        aria-labelledby="import-title"
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => setBase(undefined)}
      >
        <div className="sheet-head">
          <h2 id="import-title">전체 함정 측정값 등록</h2>
          <button
            aria-label="닫기"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        {base && (
          <div className="import-body">
            {success ? (
              <p role="status">전체 함정 측정값을 등록했습니다.</p>
            ) : (
              <>
                <p>
                  모든 함정의 현황과 장애 이력이 파일 내용으로 교체됩니다. 개별
                  함정만 추가하거나 수정할 수 없습니다.
                </p>
                <div className="import-source">
                  <span>
                    {base.report.mode === "demo" ? "시뮬레이션" : "현재 측정값"}{" "}
                    · {base.report.fleet.vessels.length}척<br />
                    {kstTime(Date.parse(base.report.fleet.measuredAt))} KST
                  </span>
                  <button
                    className="filter"
                    onClick={() =>
                      download(
                        base.report.mode === "demo"
                          ? "fleet-demo.json"
                          : "fleet.json",
                        JSON.stringify(base.report.fleet),
                        "application/json"
                      )
                    }
                  >
                    <Download />
                    현재 JSON
                  </button>
                </div>
                {base.report.mode === "demo" && (
                  <p className="import-warning">
                    최초 등록 후에는 시뮬레이션이 종료됩니다. 예시 파일을 그대로
                    등록하지 마세요.
                  </p>
                )}
                <label>
                  측정 파일 선택 · JSON, 최대 1MiB
                  <input
                    type="file"
                    accept=".json,application/json"
                    disabled={busy}
                    onChange={(e) => {
                      void load(e.target.files?.[0]);
                    }}
                  />
                </label>
                {preview && (
                  <>
                    <strong>
                      등록 예정 {preview.vessels.length}척 ·{" "}
                      {kstTime(Date.parse(preview.measuredAt))} KST
                    </strong>
                    {preview.vessels.some(
                      (v) =>
                        v.networkSeverity === "긴급" ||
                        v.incidents.some((i) => i.severity === "긴급")
                    ) && (
                      <p className="import-warning">
                        긴급 등급이 포함되어 있습니다. 새 긴급 알림은 수신
                        시간과 관계없이 발송됩니다.
                      </p>
                    )}
                    {serverNow(base) - Date.parse(preview.measuredAt) >
                      delayedAfter && (
                      <p className="import-warning">
                        측정 후 1분이 지난 데이터입니다.
                      </p>
                    )}
                    {removed.length > 0 && (
                      <p className="import-warning">
                        목록에서 제외될 함정 {removed.length}척 ·{" "}
                        {removed.map((v) => v.name).join(", ")}
                      </p>
                    )}
                    <table>
                      <thead>
                        <tr>
                          <th>함정명</th>
                          <th>가동 / 전체</th>
                          <th>네트워크</th>
                          <th>미해결</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.vessels.map((v) => {
                          const { counts, status, active } = summarize(v);
                          return (
                            <tr key={v.name}>
                              <td>{v.name}</td>
                              <td>
                                {counts.running} / {counts.total}
                              </td>
                              <td>{status.state}</td>
                              <td>{active}건</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <label className="import-check">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        disabled={busy}
                        onChange={(e) => confirm(e.target.checked)}
                      />
                      공개가 승인된 자료이며 전체 현황을 교체합니다.
                    </label>
                  </>
                )}
                {changed ? (
                  <p role="alert">
                    현황이 변경되었습니다. 등록 창을 다시 열어 주세요.
                  </p>
                ) : (
                  error && <p role="alert">{error}</p>
                )}
              </>
            )}
            <div className="import-actions">
              <button
                className="filter"
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                {success ? "완료" : "취소"}
              </button>
              {!success && (
                <button
                  className="filter primary"
                  disabled={busy || !confirmed || !preview || changed}
                  onClick={save}
                >
                  전체 등록
                </button>
              )}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
