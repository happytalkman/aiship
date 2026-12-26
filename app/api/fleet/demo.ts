import { hour, interval, type Fleet, type Vessel } from "@/lib/fleet";

const names = [
  "해누리함",
  "한바다함",
  "해오름함",
  "청해함",
  "바다별함",
  "푸른솔함",
];
const titles = [
  "무선 접속 장치 응답 없음",
  "업무 단말 접속 오류",
  "엣지 서버 동기화 지연",
  "관제 단말 연결 끊김",
  "무선망 응답 지연",
  "업무 단말 연결 끊김",
];
const iso = (ms: number) => new Date(ms).toISOString();

// Generate a shared demonstration clock, including faults that open and recover.
export function simulation(now: number): Fleet {
  const t = Math.floor(now / interval) * interval;
  const vessels = names.map((name, index): Vessel => {
    const incidents: Vessel["incidents"] = [];
    for (const [phase, period, duration, id] of [
      [0, 12, 2, 0],
      [3, 22, 1, 3],
      [1, 40, 0.5, 1],
      [4, 75, 2, 4],
      [2, 118, 4, 2],
      [5, 198, 5, 5],
    ]) {
      if (phase !== index) continue;
      const minute = 60000;
      const last = t - ((t + id * 7 * minute) % (period * minute));
      for (let start = last; start > t - 24 * hour; start -= period * minute) {
        const end = start + duration * minute;
        incidents.push({
          title: titles[id],
          severity: id === 3 ? "긴급" : id === 2 || id === 0 ? "중요" : "일반",
          startedAt: iso(start),
          resolvedAt: end <= t ? iso(end) : null,
        });
        if (index !== 2 && index !== 5) break;
      }
    }
    if (index === 1 || index === 4) {
      const start =
        Math.floor(t / (2 * hour)) * 2 * hour - (index === 1 ? 4 : 18) * 60000;
      incidents.push({
        title: index === 1 ? titles[0] : titles[5],
        severity: index === 1 ? "중요" : "일반",
        startedAt: iso(start),
        resolvedAt: null,
      });
    }
    const down = incidents.filter((i) => !i.resolvedAt).length;
    const equipment = [
      "엣지 서버",
      "무선 접속 장치",
      "업무 단말",
      "관제 단말",
    ].map((label, k) => {
      const total = [4, 10 - (index % 3), 24 - index * 2, 4][k];
      return {
        name: label,
        total,
        running:
          total -
          (k === (index === 1 ? 1 : 2) ? down : 0) -
          (index === 3 && k === 3 ? 1 : 0),
      };
    });
    const rttMs = Array.from({ length: 30 }, (_, j) => {
      const n = Math.floor(t / 60000) + j - 29 + index * 37;
      return Math.round(
        [16, 24, 18, 97, 27, 19][index] +
          Math.sin(n * 3.5) * 5 +
          Math.sin(n * 1.1) * 4 +
          Math.cos(n * 0.3) * 5 +
          (n % 11 === 0 ? 23 : 0)
      );
    });
    rttMs[29] += Math.floor(t / interval + index) % 5;
    return { name, equipment, rttMs, incidents };
  });
  return { measuredAt: iso(t), vessels };
}
