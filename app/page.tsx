"use client";
import { useEffect, useRef, useState } from "react";
import {
  Search,
  Menu,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  X,
  Plus,
  Download,
  BookOpen,
  FileText,
  Activity,
  Cpu,
  RadioTower,
  MonitorCog,
  MonitorPlay,
} from "lucide-react";
import {
  menu,
  topics,
  type Topic,
  slides,
  guides,
  questions,
  presets,
} from "./content";
import type { Resource } from "@/lib/portal";
import { Account, useSession } from "./account";
import { Library, Status, useFiles } from "./resources";

type View = Topic | "search" | "all";
import { Brand } from "./brand";
const headLinks = [
  "project",
  "sop",
  "crew",
  "monitor",
  "issue",
  "documents",
] as const;
const labels = {
  search: "통합 검색",
  all: "전체 메뉴",
  ...Object.fromEntries(topics.map((k) => [k, menu[k].title])),
} as Record<View, string>;

export default function Home() {
  const session = useSession();
  const admin = session?.role === "admin";
  const docs = useFiles("documents"),
    videos = useFiles("videos");
  const [slide, setSlide] = useState(0),
    [paused, pause] = useState(false);
  const [panel, show] = useState<View>(),
    [dropdown, drop] = useState(false);
  const [selected, select] = useState<Resource>();
  const [query, search] = useState(""),
    [question, ask] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const dropdownWrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (new URLSearchParams(location.search).get("menu") === "issue") {
      show("issue");
      history.replaceState(null, "", "/");
    }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) pause(true);
  }, []);
  useEffect(() => {
    if (paused || panel || dropdown) return;
    const timer = setTimeout(
      () => setSlide((slide + 1) % slides.length),
      12000
    );
    return () => clearTimeout(timer);
  }, [slide, paused, panel, dropdown]);
  useEffect(() => {
    if (!dropdown) return;
    const outside = (e: Event) => {
      if (!dropdownWrap.current?.contains(e.target as Node)) drop(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") drop(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [dropdown]);
  useEffect(() => {
    const el = dialog.current!;
    if (panel) {
      el.showModal();
      document.body.style.overflow = "hidden";
      el.querySelector(".inside")?.scrollTo(0, 0);
      el.querySelector<HTMLElement>(
        panel === "search" ? "input" : ".close"
      )?.focus({ preventScroll: true });
    } else {
      el.close();
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [panel]);
  function open(view: View, item?: Resource) {
    select(item);
    drop(false);
    show(view);
    search("");
    if (view === "videos") videos.refresh();
    if (view === "documents") docs.refresh();
  }
  function move(shift: number) {
    setSlide((slide + slides.length + shift) % slides.length);
  }
  const current = slides[slide];
  const keyword = query.toLowerCase().replaceAll(" ", "");
  const matches = (s: string) =>
    s.toLowerCase().replaceAll(" ", "").includes(keyword);
  const hits = topics.filter((k) =>
    matches(
      menu[k].title +
        menu[k].sub +
        (k in guides ? JSON.stringify(guides[k as keyof typeof guides]) : "")
    )
  );
  const results = keyword
    ? [...docs.items, ...videos.items].filter((f) => matches(f.name))
    : [];
  const guide =
    panel && panel in guides ? guides[panel as keyof typeof guides] : null;
  return (
    <>
      <section id="top" className="hero" aria-label="주요 서비스">
        {slides.map((s, i) => (
          <img
            key={s.image}
            src={"/" + s.image + ".png"}
            alt=""
            fetchPriority={i === 0 ? "high" : "low"}
            className={
              "scene " + s.image + "Pic " + (i === slide ? "active" : "")
            }
          />
        ))}
        <div className="shade" />
        <header>
          <div className="header-in">
            <Brand />
            <nav>
              {headLinks.map((k) =>
                k === "monitor" ? (
                  <div className="dropdown" key={k} ref={dropdownWrap}>
                    <button
                      onClick={() => drop(!dropdown)}
                      aria-expanded={dropdown}
                    >
                      인프라 · 관제
                      <ChevronDown size={16} />
                    </button>
                    {dropdown && (
                      <div className="popup">
                        {topics.slice(3, 6).map((t) => (
                          <button key={t} onClick={() => open(t)}>
                            {menu[t].title}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <button key={k} onClick={() => open(k)}>
                    {menu[k].title}
                  </button>
                )
              )}
            </nav>
            <div className="util">
              <a className="dash-link" href="/dashboard">
                <Activity />
                실시간 관제
              </a>
              <button aria-label="통합 검색" onClick={() => open("search")}>
                <Search />
              </button>
              <i />
              <button aria-label="전체 메뉴" onClick={() => open("all")}>
                <Menu />
              </button>
            </div>
          </div>
        </header>
        <div className="hero-in wrap">
          <div className="copy" key={current.image}>
            <div className="eyebrow">
              <Activity size={23} strokeWidth={2.3} />
              {current.label}
            </div>
            <h1>{current.title}</h1>
            <p>
              {current.text[0]}
              <br />
              {current.text[1]}
            </p>
            <div className="ctas">
              <button className="fill" onClick={() => open(current.primary)}>
                {slide === 0 ? (
                  <Cpu />
                ) : slide === 1 ? (
                  <MonitorPlay />
                ) : (
                  <MonitorCog />
                )}
                {slide === 0 ? "AI SOP 알아보기" : menu[current.primary].title}
              </button>
              <button
                className="outline"
                onClick={() => open(current.secondary)}
              >
                {slide === 2 ? <RadioTower /> : <BookOpen />}
                {menu[current.secondary].title}
              </button>
            </div>
          </div>
          <div className="controls">
            <span>0{slide + 1}</span>
            <div className="rail">
              <i style={{ width: ((slide + 1) * 100) / 3 + "%" }} />
            </div>
            <span>03</span>
            <button aria-label="이전 슬라이드" onClick={() => move(-1)}>
              <ChevronLeft />
            </button>
            <button
              aria-label={paused ? "자동 재생" : "자동 재생 정지"}
              onClick={() => pause(!paused)}
            >
              {paused ? (
                <Play fill="currentColor" />
              ) : (
                <Pause fill="currentColor" />
              )}
            </button>
            <button aria-label="다음 슬라이드" onClick={() => move(1)}>
              <ChevronRight />
            </button>
          </div>
        </div>
        <div className="quick wrap">
          {topics.slice(1).map((k) => {
            const Icon = menu[k].icon;
            return (
              <button key={k} onClick={() => open(k)}>
                <Icon aria-hidden="true" strokeWidth={1.55} />
                {menu[k].title}
              </button>
            );
          })}
        </div>
      </section>
      <main className="wrap">
        <section className="resources">
          <div className="line">
            <h2>업무 자료실</h2>
            <button className="more" onClick={() => open("documents")}>
              전체보기
              <Plus />
            </button>
          </div>
          <div className="doclist">
            {docs.items.slice(0, 4).map((file) => (
              <a key={file.id} download={file.name} href={file.url}>
                <span>
                  {file.preset
                    ? file.id === "guide"
                      ? "가이드"
                      : "업무 양식"
                    : "등록 자료"}
                </span>
                <strong>{file.name.replace(/\.[^.]+$/, "")}</strong>
                <Download />
              </a>
            ))}
          </div>
        </section>
        <section className="training">
          <div className="line">
            <h2>학습 동영상</h2>
            <button className="more" onClick={() => open("videos")}>
              전체보기
              <Plus />
            </button>
          </div>
          <div className="lessons">
            {videos.items.slice(0, 2).map((file) => (
              <button key={file.id} onClick={() => open("videos", file)}>
                <div className="thumb">
                  {file.preset ? (
                    <img
                      alt=""
                      src={file.id === "sop" ? "/bridge.png" : "/hero.png"}
                    />
                  ) : (
                    <video
                      preload="metadata"
                      src={file.url + "#t=0.1"}
                      muted
                      playsInline
                    />
                  )}
                  <i>
                    <Play fill="white" />
                  </i>
                  {file.preset && <span>00:20</span>}
                </div>
                {file.name.replace(/\.[^.]+$/, "")}
              </button>
            ))}
          </div>
        </section>
        <section className="band">
          <div>
            <h2>함정 인프라 운영 안내</h2>
            <p>
              엣지 서버와 자체 무선망의 구성부터 장비별 점검 절차까지
              확인하세요.
            </p>
          </div>
          <button className="outline" onClick={() => open("monitor")}>
            <MonitorCog />
            장비 관제
          </button>
        </section>
      </main>
      <footer>
        <div className="wrap">
          <Brand />
          <p>
            AI 디지털 함정체계 구축 사업 · 업무 포털 시안
            <br />
            함정 이미지는 이해를 돕기 위한 예시입니다.
          </p>
          <Account session={session} />
          <button onClick={() => open("project")}>사업 소개</button>
          <button onClick={() => open("issue")}>장애 대응</button>
        </div>
      </footer>
      <dialog
        ref={dialog}
        aria-labelledby="panel-title"
        onCancel={(e) => {
          e.preventDefault();
          show(undefined);
        }}
        onClick={(e) => {
          if (e.target === dialog.current) show(undefined);
        }}
      >
        <div className="panel-head">
          <h2 id="panel-title">{panel && labels[panel]}</h2>
          <button
            className="icon close"
            aria-label="닫기"
            onClick={() => show(undefined)}
          >
            <X />
          </button>
        </div>
        <div className="inside" key={panel}>
          {(panel === "search" || panel === "all") && (
            <>
              {panel === "all" && <Account session={session} />}
              {panel === "search" && (
                <div className="finder">
                  <Search />
                  <input
                    type="search"
                    placeholder="메뉴, 문서, 학습 영상 검색"
                    aria-label="검색어"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                </div>
              )}
              {matches(
                "함정별 실시간 관제 대시보드 장비 가동률 네트워크 상태 장애 현황"
              ) && (
                <a href="/dashboard" className="hit">
                  <Activity />
                  <span>
                    실시간 관제
                    <small>함정별 장비 가동률, 네트워크 상태, 장애 현황</small>
                  </span>
                </a>
              )}
              {hits.map((k) => {
                const Icon = menu[k].icon;
                return (
                  <button className="hit" key={k} onClick={() => open(k)}>
                    <Icon />
                    <span>
                      {menu[k].title}
                      <small>{menu[k].sub}</small>
                    </span>
                  </button>
                );
              })}
              {results.map((f) =>
                videos.items.includes(f) ? (
                  <button
                    key={f.id}
                    className="hit"
                    onClick={() => open("videos", f)}
                  >
                    <MonitorPlay />
                    {f.name}
                  </button>
                ) : (
                  <a className="hit" key={f.id} download={f.name} href={f.url}>
                    <Download />
                    {f.name}
                  </a>
                )
              )}
              {!matches(
                "함정별 실시간 관제 대시보드 장비 가동률 네트워크 상태 장애 현황"
              ) &&
                !hits.length &&
                !results.length && (
                  <p>검색 결과가 없습니다. 다른 단어로 검색해 보세요.</p>
                )}
            </>
          )}
          {panel === "sop" && (
            <>
              <h3>질문으로 찾는 표준운영절차</h3>
              <p>
                AI SOP는 업무 상황을 일상적인 표현으로 질문하면 관련 절차를
                요약하고 근거 문서를 함께 제시하는 서비스입니다.
              </p>
              <div className="demo">
                <h3>예시 질문 체험</h3>
                <p className="hint">
                  미리 작성한 교육용 예시입니다. 실제 AI 검색이나 공식 SOP가
                  아닙니다.
                </p>
                {questions.map(([q], i) => (
                  <button
                    key={q}
                    aria-pressed={i === question}
                    onClick={() => ask(i)}
                  >
                    {q}
                  </button>
                ))}
                <div aria-live="polite" className="answer">
                  <p>{questions[question][1]}</p>
                  <button onClick={() => open(questions[question][3])}>
                    <BookOpen />
                    근거 보기 · {questions[question][2]}
                  </button>
                </div>
              </div>
              <p>
                실제 업무에서는 문서명과 개정일을 확인한 뒤 기관이 승인한 최신
                원문과 지휘 지시를 따르세요.
              </p>
              <button
                className="fill"
                onClick={() => open("videos", presets.videos[0])}
              >
                <Play />
                이용 영상 보기
              </button>
            </>
          )}
          {guide && (
            <>
              <p className="intro">{guide.intro}</p>
              {panel === "monitor" && (
                <a className="download" href="/dashboard">
                  <Activity />
                  함정별 실시간 관제 대시보드
                </a>
              )}
              {(panel === "monitor" ||
                panel === "network" ||
                panel === "cloud") && (
                <Status
                  admin={admin}
                  key={String(admin)}
                  group={
                    panel === "network"
                      ? "자체 무선망"
                      : panel === "cloud"
                      ? "엣지 클라우드"
                      : undefined
                  }
                />
              )}
              {guide.steps.map(([title, body]) => (
                <article key={title}>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              ))}
              {(panel === "issue" || panel === "crew") && (
                <a
                  className="download"
                  href={panel === "issue" ? "/incident.csv" : "/shift.csv"}
                  download={
                    panel === "issue"
                      ? "서비스 장애 기록 양식.csv"
                      : "근무 교대 인수인계 양식.csv"
                  }
                >
                  <FileText />
                  {panel === "issue" ? "장애 기록" : "인수인계"} 양식 다운로드
                  <Download />
                </a>
              )}
              <div className="related">
                {guide.links.map((k) => (
                  <button key={k} onClick={() => open(k)}>
                    {menu[k].title}
                  </button>
                ))}
              </div>
            </>
          )}
          {panel === "documents" && <Library admin={admin} files={docs} />}
          {panel === "videos" && (
            <Library admin={admin} files={videos} initial={selected} />
          )}
        </div>
      </dialog>
    </>
  );
}
