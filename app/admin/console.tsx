"use client";
import { useEffect, useState } from "react";
import {
  Settings,
  ShieldCheck,
  FileText,
  Clapperboard,
  Server,
  ArrowUpRight,
  Activity,
  KeyRound,
  ChevronRight,
} from "lucide-react";
import { InventoryPanel, Library, useFiles, useInventory } from "../resources";
import { SignOut } from "../account";
import { inventoryView } from "@/lib/portal";

function uploaded(files: ReturnType<typeof useFiles>) {
  return files.loading
    ? "…"
    : files.error
    ? "—"
    : files.items.filter((i) => !i.preset).length.toLocaleString("ko-KR");
}
export function Console({
  username,
  initial,
}: {
  username: string;
  initial: boolean;
}) {
  const docs = useFiles("documents");
  const videos = useFiles("videos");
  const inventory = useInventory();
  const [tab, select] = useState(0);
  const { saved, draft } = inventory;
  const count =
    saved === undefined || inventory.error
      ? "—"
      : inventoryView(saved?.rows ?? [], "", "").total.toLocaleString("ko-KR");
  const sections = [
    { label: "업무 자료", icon: FileText, value: uploaded(docs), unit: "건" },
    {
      label: "학습 동영상",
      icon: Clapperboard,
      value: uploaded(videos),
      unit: "건",
    },
    { label: "장비 대장", icon: Server, value: count, unit: "대" },
  ];
  useEffect(() => {
    if (!draft) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft]);
  return (
    <main className="console">
      <div className="console-top">
        <div className="console-width">
          <div className="console-bar">
            <a href="/">
              <img src="/aiship-web.png" width="36" height="36" alt="" />
              AI 디지털 함정체계
            </a>
            <div>
              <a href="/admin?account=1">
                <Settings size={17} />
                계정 설정
              </a>
              <SignOut />
            </div>
          </div>
          <div className="console-lead">
            <div>
              <h1>포털 관리</h1>
              <p>{username}님, 공개 자료와 장비 현황을 관리할 수 있습니다.</p>
            </div>
            <div>
              <a href="/admin?supervisors=1">
                <ShieldCheck size={18} />
                단계별 관리자
              </a>
              <a href="/dashboard">
                <Activity size={18} />
                실시간 관제
              </a>
              <a href="/">
                승조원 화면
                <ArrowUpRight size={18} />
              </a>
            </div>
          </div>
        </div>
      </div>
      <div className="console-width console-body">
        <div className="console-sections" role="group" aria-label="관리 항목">
          {sections.map(({ label, icon: Icon, value, unit }, idx) => (
            <button
              key={label}
              aria-pressed={tab === idx}
              onClick={() => select(idx)}
            >
              <span>
                <Icon />
                {label}
              </span>
              <strong>
                {value}
                <small>{unit}</small>
              </strong>
              <span>
                {idx === 2
                  ? draft
                    ? "편집 중"
                    : saved === null
                    ? "미등록"
                    : "등록 수량"
                  : "직접 등록"}
              </span>
            </button>
          ))}
        </div>
        {initial && (
          <a className="initial-note" href="/admin?account=1">
            <KeyRound size={18} />
            초기 비밀번호를 변경해 주세요.
            <ChevronRight size={17} />
          </a>
        )}
        <section className="inside console-box">
          {[docs, videos].map((files, idx) => (
            <div key={files.kind} hidden={tab !== idx}>
              <h2>{sections[idx].label} 관리</h2>
              <Library admin files={files} active={tab === idx} />
            </div>
          ))}
          <div hidden={tab !== 2}>
            <InventoryPanel inventory={inventory} admin />
          </div>
        </section>
      </div>
    </main>
  );
}
