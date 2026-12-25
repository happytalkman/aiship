import { createPortal } from "react-dom";
import { useRef, useState } from "react";
import { ClipboardList, Copy, Download, Printer, X } from "lucide-react";
import { handoverSummary, type Vessel } from "@/lib/fleet";
import { handoverIncidents, kstTime } from "@/lib/incidents";
import { download } from "./download";

type Snapshot = {
  vessels: Vessel[];
  measured: number;
  demo: boolean;
  scope: string;
  warning: string;
};

function prepare({ vessels, measured, demo, scope, warning }: Snapshot) {
  const { counts, attention } = handoverSummary(vessels);
  const { open, recovered } = handoverIncidents(vessels, measured);
  const source = demo ? "시뮬레이션 · 가상 데이터" : "관제 서버";
  const time = kstTime(measured);
  const summary = [
    "장비 가동률 " +
      counts.percent.toFixed(1) +
      "% (" +
      counts.running +
      "/" +
      counts.total +
      "대)",
    "미해결 " + open.length + "건",
    "최근 24시간 복구 " + recovered + "건",
  ];
  const sections = [
    { heading: "미해결 장애", items: open },
    { heading: "장비 및 네트워크 이상", items: attention },
  ];
  const title = "당직 인수인계 · " + scope;
  const stamp = source + " · " + time + " KST 기준";
  const text = [
    title,
    stamp,
    ...(warning ? [warning] : []),
    summary.join(" · "),
    ...sections.flatMap(({ heading, items }) => [
      "",
      heading,
      ...(items.length ? items.map((row) => "- " + row) : ["없음"]),
    ]),
  ].join("\n");
  const filename =
    (demo ? "시뮬레이션-" : "") +
    "인수인계-" +
    time.replace(/\D/g, "") +
    ".txt";
  return { title, stamp, warning, summary, sections, text, filename };
}

export function Handover(props: Snapshot) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [report, setReport] = useState<ReturnType<typeof prepare>>();
  const [message, notify] = useState("");
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify("보고서를 복사했습니다.");
    } catch {
      notify("복사 권한이 없습니다. TXT로 저장해 주세요.");
    }
  }
  return (
    <>
      <button
        className="filter handover-open"
        onClick={() => {
          setReport(prepare(props));
          notify("");
          dialog.current?.showModal();
        }}
      >
        <ClipboardList />
        인수인계
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="handover-title"
        className="handover"
        onClose={() => setReport(undefined)}
      >
        <div className="sheet-head">
          <h2 id="handover-title">{report?.title}</h2>
          <button
            aria-label="인수인계 닫기"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        {report && (
          <>
            <div className="handover-body">
              <p>{report.stamp}</p>
              {report.warning && (
                <p className="handover-warning">{report.warning}</p>
              )}
              <div className="handover-summary">
                {report.summary.map((item) => (
                  <span key={item}>{item}</span>
                ))}
              </div>
              {report.sections.map(({ heading, items }) => (
                <section key={heading}>
                  <h3>{heading}</h3>
                  {items.length ? (
                    <ul>
                      {items.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>없음</p>
                  )}
                </section>
              ))}
            </div>
            <div className="handover-actions">
              <span role="status">{message}</span>
              <button className="filter" onClick={() => copy(report.text)}>
                <Copy />
                복사
              </button>
              <button
                className="filter"
                onClick={() =>
                  download(
                    report.filename,
                    "\uFEFF" + report.text,
                    "text/plain;charset=utf-8"
                  )
                }
              >
                <Download />
                TXT 저장
              </button>
              <button className="filter" onClick={() => window.print()}>
                <Printer />
                인쇄
              </button>
            </div>
          </>
        )}
      </dialog>
      {report &&
        createPortal(
          <pre className="handover-print">{report.text}</pre>,
          document.body
        )}
    </>
  );
}
