import { AlertTriangle, Boxes, Radio, WifiOff } from "lucide-react";
import { hour, mean, network, totals, type Vessel } from "@/lib/fleet";

export function PatrolBoat() {
  return (
    <svg aria-hidden="true" className="patrol" viewBox="0 0 110 48" fill="none">
      <g stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
        <path d="M7 35V25m4 10V29h17v6M8 32h21m-5-4V16m33 6-2-17h-4l-3 17m-8-11h23m-18-5h13m-11 10h17M28 30l6-9h10m39 11v-8h8l3 3h10" />
        <path
          fill="currentColor"
          d="M20 34v-4h13v-5h10l-2-6h26l-3 7h8l3 5 17-2 15-3-12 15H14L4 34h16Z"
        />
      </g>
      <path
        stroke="#0a2743"
        strokeWidth="3"
        strokeDasharray="4 2"
        d="M45 22h19M36 28h26"
      />
      <path d="M84 29l-7 12h6l7-13" fill="#087eff" />
      <path d="M91 28l-7 13h4l7-14" fill="#ff757f" />
      <path
        d="M4 46h78m4 0h13"
        stroke="currentColor"
        opacity=".54"
        strokeWidth="1.7"
      />
    </svg>
  );
}
function Ring({ percent }: { percent: number }) {
  return (
    <svg
      viewBox="0 0 120 120"
      className="ring"
      role="img"
      aria-label={"가동률 " + percent.toFixed(1) + "%"}
    >
      <defs>
        <linearGradient id="sea">
          <stop stopColor="#00a3fa" />
          <stop offset="1" stopColor="#55f5df" />
        </linearGradient>
      </defs>
      <circle
        cx="60"
        cy="60"
        r="50"
        fill="none"
        stroke="#284360"
        strokeWidth="10"
      />
      <circle
        cx="60"
        cy="60"
        r="50"
        fill="none"
        stroke="url(#sea)"
        pathLength="100"
        strokeWidth="10"
        strokeDasharray={percent + " 100"}
        transform="rotate(-90 60 60)"
      />
      <circle
        cx="60"
        cy="60"
        r="38"
        stroke="#6ccef8"
        opacity=".55"
        fill="none"
        strokeDasharray="1.2 4.2"
        strokeWidth="4"
      />
      <path
        d="M43 61h9l5-14 7 26 5-12h8"
        stroke="#68edf4"
        strokeWidth="3.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

function Trend({ vessels }: { vessels: Vessel[] }) {
  const samples = Array.from(
    { length: Math.max(...vessels.map((v) => v.rttMs.length)) },
    (_, i) => mean(vessels.map((v) => v.rttMs.at(-1 - i) ?? null))
  ).reverse();
  const high = Math.max(...samples.map((n) => n ?? 0), 1);
  const low = Math.min(...samples.map((n) => n ?? high));
  const scale = Math.max(high - low, high * 0.15);
  const x = (i: number) =>
    samples.length === 1 ? 155 : 5 + (i * 150) / (samples.length - 1);
  const y = (n: number) => 63 - (48 * (n - low)) / scale;
  const current = samples.at(-1);
  return (
    <svg
      viewBox="0 0 160 88"
      role="img"
      aria-label={"응답 시간 추이, 최근 " + samples.length + "회 측정"}
    >
      <defs>
        <linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#258aff" stopOpacity=".6" />
          <stop offset="1" stopColor="#2379f5" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M0 15h160M0 45h160M0 75h160"
        stroke="#2a4969"
        strokeDasharray="3 4"
      />
      {samples.map((n, i) => {
        if (n === null) return null;
        const prior = samples[i - 1];
        const line =
          prior == null
            ? null
            : "M" + x(i - 1) + " " + y(prior) + " L" + x(i) + " " + y(n);
        return (
          <g key={i}>
            {line && (
              <>
                <path
                  d={line + " V83 H" + x(i - 1) + " Z"}
                  fill="url(#water)"
                />
                <path
                  d={line}
                  fill="none"
                  stroke="#509cff"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />
              </>
            )}
            <circle cx={x(i)} cy={y(n)} r={line ? 1.3 : 2.6} fill="#64aaff">
              <title>
                {i === samples.length - 1
                  ? "현재"
                  : samples.length - 1 - i + "분 전"}{" "}
                · {n.toFixed(1)}ms
              </title>
            </circle>
          </g>
        );
      })}
      {current != null && (
        <circle
          cx="155"
          cy={y(current)}
          r="4"
          stroke="#9ad6ff"
          strokeWidth="2"
          fill="#147afa"
        />
      )}
    </svg>
  );
}

export type EventRow = Vessel["incidents"][number] & { ship: string };
export function Metrics({
  vessels,
  events,
  time,
}: {
  vessels: Vessel[];
  events: EventRow[];
  time: number;
}) {
  const equipment = totals(vessels.flatMap((v) => v.equipment));
  const states = vessels.map(network);
  const avg = mean(states.map((s) => s.ms));
  const down = states.filter((s) => s.ms === null).length;
  const slow = states.filter((s) => s.state === "지연").length;
  const active = events.filter((i) => !i.resolvedAt).length;
  const bars = Array<number>(12).fill(0);
  for (const i of events) {
    const index = Math.max(
      0,
      Math.floor((time - Date.parse(i.startedAt)) / (hour * 2))
    );
    if (index < 12) bars[11 - index]++;
  }
  const total = bars.reduce((a, b) => a + b, 0);
  return (
    <div className="metrics">
      <section>
        <div>
          <h2>
            <Boxes />
            장비 가동률
          </h2>
          <strong>
            {equipment.percent.toFixed(1)}
            <small>%</small>
          </strong>
          <p>
            총 {equipment.total}대 중 <b>{equipment.running}대 가동</b>
          </p>
        </div>
        <Ring percent={equipment.percent} />
      </section>
      <section>
        <div>
          <h2>
            <Radio />
            네트워크 응답
          </h2>
          <strong>
            {avg === null ? "—" : Math.round(avg)}
            <small>ms</small>
          </strong>
          <p>
            {vessels.length > 1 ? (
              <>
                <b className="net-good">정상 {states.length - down - slow}척</b>{" "}
                · 지연 {slow}척{down > 0 && " · 끊김 " + down + "척"}
              </>
            ) : (
              <>
                연결 상태 · <b>{states[0].state}</b>
              </>
            )}
          </p>
        </div>
        {avg === null ? <WifiOff /> : <Trend vessels={vessels} />}
      </section>
      <section>
        <div>
          <h2>
            <AlertTriangle />
            미해결 장애
          </h2>
          <strong>
            {active}
            <small>건</small>
          </strong>
          <p>
            최근 24시간 <b>{total}건 발생</b>
          </p>
        </div>
        <div
          className="bars"
          role="img"
          aria-label="최근 24시간 장애 발생 건수, 2시간 단위"
        >
          {bars.map((n, i) => (
            <i
              key={i}
              title={24 - i * 2 + "~" + (22 - i * 2) + "시간 전 · " + n + "건"}
              style={{
                height: Math.max(5, (100 * n) / Math.max(...bars, 1)) + "%",
                opacity: n ? 1 : 0.23,
              }}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
