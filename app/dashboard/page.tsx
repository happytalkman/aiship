"use client";
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Download,
  Search,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  Home,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Ship,
  Wifi,
  WifiOff,
  ListFilter,
  X,
  Info,
} from "lucide-react";
import { Brand } from "../brand";
import {
  interval,
  delayedAfter,
  slowMs,
  fleetSchema,
  orderedFleet,
  type RosterOrder,
  network,
  type Report,
  type Vessel,
} from "@/lib/fleet";
import { Metrics, PatrolBoat } from "./visuals";
import { useSession } from "../account";
import { download } from "./download";
import { FleetAlerts } from "./alerts";
import { Handover } from "./handover";
import { ImportFleet } from "./import-fleet";
import {
  duration,
  recentIncidents,
  incidentCsv,
  kstTime,
  filterIncidents,
  type EventRow,
  type IncidentFilter,
} from "@/lib/incidents";
import "./dashboard.css";

const fmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const dateFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "2-digit",
  day: "2-digit",
});
function stamp(s: string, day = false) {
  const date = new Date(s);
  return (day ? dateFmt.format(date) + " " : "") + fmt.format(date);
}
function useFeed() {
  const [snapshot, receive] = useState<{ report: Report; received: number }>();
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!snapshot) return;
    const { report, received } = snapshot;
    const remaining =
      delayedAfter -
      (report.serverTime - Date.parse(report.fleet.measuredAt)) -
      (Date.now() - received);
    if (remaining <= 0) {
      setExpired(true);
      return;
    }
    const timer = setTimeout(() => setExpired(true), remaining);
    return () => clearTimeout(timer);
  }, [snapshot]);
  const [paused, pause] = useState(false);
  const [failed, fail] = useState(false);
  const [busy, pending] = useState(false);
  const [tick, advance] = useState(0);
  const refresh = useCallback(() => advance((n) => n + 1), []);
  useEffect(() => {
    let done = false;
    const abort = new AbortController();
    const stop = setTimeout(() => abort.abort(), 8000);
    pending(true);
    fetch("/api/fleet", { cache: "no-store", signal: abort.signal })
      .then(async (r) => {
        if (
          !r.ok ||
          !r.headers.get("content-type")?.includes("application/json")
        )
          throw Error();
        const report = (await r.json()) as Report;
        if (!done) {
          if (
            !Number.isFinite(report?.serverTime) ||
            !["demo", "telemetry"].includes(report.mode) ||
            !fleetSchema.safeParse(report.fleet).success
          )
            throw Error();
          setExpired(
            report.serverTime - Date.parse(report.fleet.measuredAt) >=
              delayedAfter
          );
          receive({ report, received: Date.now() });
          fail(false);
        }
      })
      .catch(() => {
        if (!done) fail(true);
      })
      .finally(() => {
        if (!done) pending(false);
        clearTimeout(stop);
      });
    return () => {
      done = true;
      clearTimeout(stop);
      abort.abort();
    };
  }, [tick]);
  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, interval);
    function resume() {
      if (!document.hidden) refresh();
    }
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [paused, refresh]);
  return {
    snapshot,
    stale: expired,
    failed,
    paused,
    busy,
    refresh,
    toggle: () => {
      if (paused) refresh();
      pause(!paused);
    },
  };
}

function Progress({ running, total }: { running: number; total: number }) {
  const rate = (100 * running) / total;
  return (
    <div className="rate">
      <div>
        <i style={{ width: rate + "%" }} />
      </div>
      {rate.toFixed(1)}%
    </div>
  );
}
function Roster({
  vessels,
  choose,
}: {
  vessels: Vessel[];
  choose: (name: string) => void;
}) {
  const [filter, set] = useState(false);
  const [order, sort] = useState<RosterOrder>("기본순");
  const rows = orderedFleet(vessels, order);
  const issues = rows.filter((r) => r.condition !== "정상");
  return (
    <section className="sheet">
      <div className="sheet-head roster-head">
        <h2>
          함정별 현황{" "}
          <small>
            {filter ? issues.length + "/" : ""}
            {vessels.length}척
          </small>
        </h2>
        <label className="roster-order">
          <select
            value={order}
            aria-label="함정 정렬"
            onChange={(e) => sort(e.target.value as RosterOrder)}
          >
            {["기본순", "장애 우선", "가동률 낮은 순", "응답 느린 순"].map(
              (o) => (
                <option key={o}>{o}</option>
              )
            )}
          </select>
          <ChevronDown />
        </label>
        <button
          className="filter"
          aria-pressed={filter}
          onClick={() => set(!filter)}
        >
          <ListFilter />
          이상 함정만{filter && <X />}
        </button>
      </div>
      <div className="roster columns">
        <span>함정명</span>
        <span>장비 가동률</span>
        <span>네트워크</span>
        <span>미해결</span>
        <span />
      </div>
      <div className="roster-scroll" key={order + filter}>
        {(filter ? issues : rows).map(({ name, status, active, counts }) => (
          <button
            key={name}
            className="roster vessel"
            onClick={() => choose(name)}
            aria-label={name + " 상세 보기"}
          >
            <span className="boat">
              <PatrolBoat />
              {name}
            </span>
            <Progress {...counts} />
            <span
              className="network"
              data-tone={
                status.state === "정상"
                  ? "ok"
                  : status.ms === null
                  ? "alarm"
                  : "warn"
              }
            >
              <i />
              {status.state}
              <small>
                {status.ms === null ? "" : Math.round(status.ms) + " ms"}
              </small>
            </span>
            <span className={"amount " + (active ? "alerting" : "")}>
              {active}건
            </span>
            <ChevronRight />
          </button>
        ))}
        {filter && !issues.length && (
          <p className="no-items">모든 함정이 정상입니다.</p>
        )}
      </div>
    </section>
  );
}
function Detail({ vessel: v, back }: { vessel: Vessel; back: () => void }) {
  const link = network(v);
  return (
    <section className="sheet detail">
      <div className="sheet-head">
        <h2>{v.name} 장비 현황</h2>
        <button className="filter" onClick={back}>
          <ArrowLeft />
          전체 함정
        </button>
      </div>
      <div className="systems columns">
        <span>장비 구분</span>
        <span>가동률</span>
        <span>가동 / 전체</span>
        <span>미가동</span>
      </div>
      <div className="roster-scroll">
        {v.equipment.map((e) => (
          <div className="systems vessel" key={e.name}>
            <span>{e.name}</span>
            <Progress {...e} />
            <span>
              {e.running} / {e.total}대
            </span>
            <span className={e.running !== e.total ? "alerting" : ""}>
              {e.total - e.running}대
            </span>
          </div>
        ))}
      </div>
      <div className="link-info">
        {link.ms === null ? <WifiOff /> : <Wifi />}네트워크 {link.state}{" "}
        <span>
          {link.ms === null ? "응답 없음" : "최근 응답 " + link.ms + " ms"}
        </span>
      </div>
    </section>
  );
}
function Incidents({
  events,
  choose,
  time,
  demo,
}: {
  demo: boolean;
  events: EventRow[];
  choose: (s: string) => void;
  time: number;
}) {
  const [filter, set] = useState<IncidentFilter>("전체");
  const [query, search] = useState("");
  const [limit, setLimit] = useState(50);
  const shown = filterIncidents(events, filter, query);
  function exportRows() {
    const stamp = kstTime(time).replace(/[^0-9]/g, "");
    download(
      (demo ? "시뮬레이션-" : "") + "장애현황-" + stamp + ".csv",
      incidentCsv(shown, time, demo),
      "text/csv;charset=utf-8"
    );
  }
  return (
    <section className="sheet incident-list">
      <div className="sheet-head">
        <h2>장애 발생 현황</h2>
        <div className="tabs">
          {(["전체", "미해결", "복구"] as const).map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              onClick={() => {
                set(f);
                setLimit(50);
              }}
            >
              {f}
            </button>
          ))}
        </div>
      </div>
      <div className="incident-tools">
        <label>
          <Search />
          <input
            type="search"
            placeholder="함정명 또는 장애명"
            aria-label="장애 검색"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              setLimit(50);
            }}
          />
        </label>
        <span role="status">{shown.length}건</span>
        <button
          className="filter"
          disabled={!shown.length}
          onClick={exportRows}
          aria-label="검색 결과 CSV 다운로드"
          title="검색 결과 CSV 다운로드"
        >
          <Download />
          CSV
        </button>
      </div>
      <div className="timeline" key={filter + ":" + query}>
        {shown.slice(0, limit).map((event, index) => {
          const { title, ship, startedAt, resolvedAt } = event;
          return (
            <div
              key={ship + startedAt + title + index}
              data-tone={resolvedAt ? "ok" : "alarm"}
              className="event"
            >
              <span className="event-icon">
                {resolvedAt ? <CircleCheck /> : <CircleAlert />}
              </span>
              <div>
                <strong>
                  <span
                    className="severity-flag"
                    data-level={event.severity ?? "일반"}
                  >
                    {event.severity ?? "일반"}
                  </span>{" "}
                  {title}
                </strong>
                <small>
                  <button onClick={() => choose(ship)}>{ship}</button> ·{" "}
                  {stamp(
                    startedAt,
                    dateFmt.format(new Date(startedAt)) !== dateFmt.format(time)
                  ).slice(0, -3)}{" "}
                  발생
                  {resolvedAt &&
                    " · " +
                      stamp(
                        resolvedAt,
                        dateFmt.format(new Date(startedAt)) !==
                          dateFmt.format(new Date(resolvedAt))
                      ).slice(0, -3) +
                      " 복구"}
                  {" · "}
                  {duration(event, time)}
                  {resolvedAt ? " 소요" : " 경과"}
                </small>
              </div>
              <span className="event-state">
                {resolvedAt ? "복구" : "미해결"}
              </span>
            </div>
          );
        })}
        {shown.length > limit && (
          <button
            className="filter more-events"
            onClick={() => setLimit(limit + 50)}
          >
            장애 더 보기 · {shown.length - limit}건 남음
          </button>
        )}
        {!shown.length && <p className="no-items">표시할 장애가 없습니다.</p>}
      </div>
      <a className="guide" href="/?menu=issue">
        <Activity />
        장애 대응 가이드
        <ChevronRight />
      </a>
    </section>
  );
}
export default function Dashboard() {
  const { snapshot, stale, failed, paused, busy, refresh, toggle } = useFeed();
  const data = snapshot?.report;
  const session = useSession();
  const [ship, select] = useState("");
  const [full, expand] = useState(false);
  const [info, explain] = useState(false);
  useEffect(() => {
    const sync = () => expand(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const fleet = data?.fleet;
  const target = fleet?.vessels.find((v) => v.name === ship);
  const vessels = target ? [target] : fleet?.vessels ?? [];
  const t = fleet ? Date.parse(fleet.measuredAt) : 0;
  const events = recentIncidents(vessels, t);
  function choose(name: string) {
    select(name);
    window.scrollTo(0, 0);
  }
  return (
    <div className="fleet-page">
      <div className="fleet-top">
        <div className="dash-in">
          <Brand />
          <span className="divide" />
          <strong>AI 디지털 함정체계</strong>
          <a href="/">
            <Home />
            업무 포털
          </a>
          <button
            className="enlarge"
            aria-label={full ? "전체 화면 종료" : "전체 화면"}
            onClick={async () => {
              if (document.fullscreenElement) await document.exitFullscreen();
              else await document.documentElement.requestFullscreen();
            }}
          >
            {full ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </div>
      <main className="dash-in">
        <div className="dashboard-head">
          <div className="dashboard-title">
            <h1>함정 통합 관제</h1>
            <label className="ship-select">
              <Ship />
              <select
                value={target?.name ?? ""}
                aria-label="함정 선택"
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">전체 함정</option>
                {fleet?.vessels.map((v) => (
                  <option key={v.name}>{v.name}</option>
                ))}
              </select>
              <ChevronDown />
            </label>
          </div>
          <div className="data-tools">
            {data && session && (
              <FleetAlerts
                key={
                  data.mode +
                  session.role +
                  (session.role === "guest" ? "" : session.username)
                }
                admin={session.role === "admin"}
                report={data}
                choose={choose}
              />
            )}
            {fleet && (
              <Handover
                vessels={vessels}
                measured={t}
                demo={data?.mode === "demo"}
                scope={target?.name ?? "전체 함정 " + vessels.length + "척"}
                warning={[
                  failed && "수신 실패",
                  paused && "자동 갱신 정지",
                  stale && "측정 후 1분 이상 경과",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            )}
            {session?.role === "admin" && snapshot && (
              <ImportFleet current={snapshot} refresh={refresh} />
            )}
            {data && (
              <button
                className="source"
                aria-expanded={info}
                onClick={() => explain(!info)}
              >
                {data.mode === "demo" ? "시뮬레이션" : "관제 서버"}
                <Info />
              </button>
            )}
            <span
              className="update-time"
              data-tone={failed || stale ? "alarm" : paused ? "warn" : "ok"}
            >
              <i />
              {fleet
                ? stamp(fleet.measuredAt, !!stale) + " KST"
                : failed
                ? "연결 실패"
                : "연결 중"}
            </span>
            <button
              className="dash-icon"
              onClick={refresh}
              disabled={busy}
              aria-label="새로고침"
              title="새로고침"
            >
              <RefreshCw className={busy ? "turn" : ""} />
            </button>
            <button
              className="dash-icon"
              onClick={toggle}
              aria-label={paused ? "자동 갱신 시작" : "자동 갱신 정지"}
              title={paused ? "자동 갱신 시작" : "자동 갱신 정지"}
            >
              {paused ? <Play /> : <Pause />}
            </button>
          </div>
        </div>
        {info && (
          <p className="notice">
            {data?.mode === "demo"
              ? "실측 데이터가 연결되지 않아 가상 함정과 모의 수치를 표시합니다."
              : "관제 서버가 보낸 최신 측정값입니다."}{" "}
            장비 가동률은 전체 장비 중 현재 가동 대수의 비율입니다. 네트워크는
            연결된 함정의 평균 응답 시간이며 {slowMs}ms 이상을 지연으로
            표시합니다. 그래프는 최근 30분의 응답 시간과 24시간의 장애 발생
            건수입니다.
          </p>
        )}
        {(failed || paused || stale) && (
          <p role="alert" className="notice warning">
            {failed && "관제 데이터를 가져오지 못했습니다. "}
            {paused && "자동 갱신이 일시 정지되었습니다. "}
            {stale
              ? "마지막 측정 후 1분 이상 지났습니다."
              : data && "마지막 측정값을 표시합니다."}
            <button onClick={paused ? toggle : refresh}>
              {paused ? "다시 시작" : "다시 시도"}
            </button>
          </p>
        )}
        {fleet && (
          <>
            <Metrics vessels={vessels} events={events} time={t} />
            <div className="boards">
              {target ? (
                <Detail vessel={target} back={() => choose("")} />
              ) : (
                <Roster vessels={vessels} choose={choose} />
              )}
              <Incidents
                demo={data?.mode === "demo"}
                key={target?.name}
                events={events}
                choose={choose}
                time={t}
              />
            </div>
            <div className="dash-bottom">
              <span>
                <Clock3 />
                {paused
                  ? "자동 갱신 정지"
                  : interval / 1000 + "초마다 갱신"} ·{" "}
                {data?.mode === "demo"
                  ? "가상 함정과 예시 데이터"
                  : "관제 서버 수신 데이터"}
              </span>
              <span>최근 24시간 장애 및 미해결 건 포함</span>
            </div>
          </>
        )}
        {!data && !failed && (
          <p role="status" className="no-items">
            함정 현황을 불러오고 있습니다.
          </p>
        )}
      </main>
    </div>
  );
}
