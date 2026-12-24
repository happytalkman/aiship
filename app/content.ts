import {
  BookOpenCheck,
  Cloud,
  MonitorCog,
  RadioTower,
  FolderDown,
  MonitorPlay,
  Wrench,
  Cpu,
  Ship,
} from "lucide-react";
import type { Resource, Kind } from "@/lib/portal";

export const menu = {
  project: {
    title: "사업 소개",
    icon: Ship,
    sub: "AI 디지털 함정체계 구축 사업의 목적과 서비스 범위",
  },
  sop: {
    title: "AI SOP",
    icon: Cpu,
    sub: "인공지능으로 표준운영절차를 찾고 근거를 확인하는 방법",
  },
  crew: {
    title: "승조원 가이드",
    icon: BookOpenCheck,
    sub: "첫 접속부터 근무 교대까지, 포털 이용 순서",
  },
  cloud: {
    title: "엣지 클라우드",
    icon: Cloud,
    sub: "함정 안에서 데이터를 처리하고 업무 서비스를 제공하는 방식",
  },
  network: {
    title: "자체 무선망",
    icon: RadioTower,
    sub: "함정 내 무선 접속과 인프라 구축 현황",
  },
  monitor: {
    title: "장비 관제",
    icon: MonitorCog,
    sub: "설치 장비 목록과 수량, 상태 및 관제 운영 방안",
  },
  issue: {
    title: "장애 대응",
    icon: Wrench,
    sub: "서비스 장애 접수부터 복구 확인과 인계까지",
  },
  documents: {
    title: "자료실",
    icon: FolderDown,
    sub: "운영 지침, 안내서와 업무 양식 다운로드",
  },
  videos: {
    title: "학습 동영상",
    icon: MonitorPlay,
    sub: "승조원 교육 영상 시청과 파일 관리",
  },
};
export type Topic = keyof typeof menu;
export const topics = Object.keys(menu) as Topic[];
export const slides = [
  {
    image: "hero",
    label: "AI DIGITAL SHIP",
    title: "AI 디지털 함정체계",
    text: [
      "AI 기반 표준운영절차부터 함정 인프라 관제까지,",
      "승조원에게 필요한 정보를 한곳에서 확인하세요.",
    ],
    primary: "sop",
    secondary: "crew",
  },
  {
    image: "bridge",
    label: "CREW TRAINING",
    title: "승조원 학습 안내",
    text: [
      "처음 접하는 디지털 함정 업무도 쉽게 시작하세요.",
      "짧은 영상과 단계별 가이드로 사용법을 익힐 수 있습니다.",
    ],
    primary: "videos",
    secondary: "crew",
  },
  {
    image: "tower",
    label: "SHIP INFRASTRUCTURE",
    title: "함정 인프라 관제",
    text: [
      "함정 엣지 서버와 자체 무선망의 구축 현황을 살펴보고",
      "장비별 운영 상태와 점검 방법을 확인하세요.",
    ],
    primary: "monitor",
    secondary: "network",
  },
] as const;
export const guides = {
  project: {
    intro:
      "해상 근무에 필요한 절차와 자료를 함정 안에서 쉽게 찾고, 승조원과 운영 담당자가 같은 기준으로 장비 상태를 확인하는 것이 목표입니다.",
    steps: [
      [
        "업무 절차 안내",
        "상황에 맞는 표준운영절차(SOP)를 찾고, 원문에서 근거를 확인하는 방법을 안내합니다.",
      ],
      [
        "함정 내 서비스 환경",
        "엣지 서버에서 자료를 처리하고 자체 무선망으로 승인된 업무 단말을 연결하는 구조입니다.",
      ],
      [
        "운영과 교육",
        "장비 상태와 장애 이력을 인계하고, 반복되는 문의는 안내서와 학습 영상으로 공유합니다.",
      ],
    ],
    links: ["sop", "cloud", "crew"],
  },
  crew: {
    intro:
      "근무를 시작할 때는 업무에 맞는 안내서를 찾고, 교대 전에는 바뀐 장비 상태와 미해결 사항을 확인하세요.",
    steps: [
      [
        "첫 접속",
        "승인된 업무 단말에서 포털을 열고, 상단 돋보기로 ‘교대’ 또는 ‘장비’를 검색하세요.",
      ],
      [
        "근무 중",
        "AI SOP에서 질문 방법을 익히고 자료실에서 해당 업무의 최신 승인 문서를 확인하세요. 처음 이용한다면 학습 동영상부터 시청하세요.",
      ],
      [
        "근무 교대",
        "장비 관제에서 등록 시점과 점검 중인 장비를 확인하세요. 미해결 장애와 다음 확인 사항은 인수인계 양식에 기록합니다.",
      ],
    ],
    links: ["videos", "documents", "issue"],
  },
  cloud: {
    intro:
      "엣지 클라우드는 함정 안에 서버를 두고 가까운 곳에서 업무 요청을 처리하는 방식입니다. 육상 연결이 불안정할 때도 함내에 미리 배포한 자료를 활용할 수 있습니다.",
    steps: [
      [
        "단말에서 한 번에 접속",
        "승조원은 승인된 단말의 브라우저로 함내 서비스에 접속합니다. 단말마다 업무 자료를 따로 관리할 필요가 줄어듭니다.",
      ],
      [
        "함내에서 처리",
        "엣지 서버가 저장한 문서와 업무 서비스를 제공합니다. 외부 연결이 필요한 기능은 통신 상태에 따라 제한될 수 있습니다.",
      ],
      [
        "자료 최신화",
        "운영 담당자는 육상 연결이 복구되면 승인본의 배포 일자와 동기화 결과를 확인하고 변경 사항을 안내합니다.",
      ],
    ],
    links: ["network", "monitor"],
  },
  network: {
    intro:
      "함정 내부의 무선 접속 장치가 승인된 업무 단말과 엣지 서버를 연결합니다. 아래 목록에서 무선망 장비별 설치 및 시험 단계를 확인하세요.",
    steps: [
      [
        "구축과 검수",
        "설치 수량을 대장과 대조하고 승인된 단말에서 업무 화면이 열리는지 확인합니다. 확인이 끝난 장비는 운영 상태로 등록합니다.",
      ],
      [
        "접속이 어려울 때",
        "발생 시각과 화면에 표시된 오류를 기록합니다. 설정 변경이 필요하면 통신 담당자에게 요청하세요.",
      ],
    ],
    links: ["monitor", "issue"],
  },
  monitor: {
    intro:
      "운영 담당자가 점검 결과를 직접 등록하는 장비 대장입니다. 자동 관제 장비와 연동하기 전에는 마지막 등록 시점의 상태를 표시합니다.",
    steps: [
      [
        "근무 시작",
        "직전 근무자의 인계 사항과 장비별 상태를 대조하고 바뀐 내역을 현황에 반영합니다.",
      ],
      [
        "이상 발견",
        "발생 시각, 영향 범위, 관련 서비스를 기록해 담당자에게 전달합니다. 확인된 장애는 대장에 표시합니다.",
      ],
      [
        "복구 및 교대",
        "담당자의 복구 확인 후 사용자 화면에서 정상 동작을 확인하고, 남은 점검 사항을 다음 근무자에게 인계합니다.",
      ],
    ],
    links: ["issue", "documents"],
  },
  issue: {
    intro:
      "포털과 업무 단말의 서비스 장애를 기록하고 전달하는 방법입니다. 현장 안전이나 임무에 영향이 있으면 소속 기관의 승인된 비상 절차와 지휘 보고 체계를 우선하세요.",
    steps: [
      [
        "영향 범위 확인",
        "어느 기능에서 언제부터 문제가 발생했는지 확인합니다. 한 단말의 문제인지, 공통 서비스의 문제인지 구분합니다.",
      ],
      [
        "담당자에게 접수",
        "오류 문구와 이미 확인한 내용을 기록하여 지정된 함내 보고 경로로 전달합니다. 이 포털에서는 장애 신고가 전송되지 않습니다.",
      ],
      [
        "조치와 경과 공유",
        "담당자의 안내에 따라 승인된 대체 업무 수단을 이용합니다. 임의로 장비 전원을 끄거나 네트워크 설정을 변경하지 마세요.",
      ],
      [
        "복구 확인과 인계",
        "문제가 발생한 기능을 다시 확인합니다. 복구 시각과 확인 결과, 남은 사항을 기록해 다음 근무자에게 전달하세요.",
      ],
    ],
    links: ["monitor", "documents"],
  },
} as const;
export const questions = [
  [
    "교대 시 무엇을 확인하나요?",
    "장비 대장의 등록 시각과 미해결 장애를 확인하고, 다음 점검 사항을 인계합니다.",
    "승조원 가이드 · 근무 교대",
    "crew",
  ],
  [
    "단말에서 포털이 열리지 않아요.",
    "발생 시각과 오류 문구를 기록하고 다른 단말에서도 같은 문제가 있는지 확인하세요.",
    "장애 대응 · 영향 범위 확인",
    "issue",
  ],
  [
    "무선망 장비는 어떻게 검수하나요?",
    "설치 수량을 대조한 뒤 승인된 단말에서 업무 화면이 열리는지 확인합니다.",
    "자체 무선망 · 구축과 검수",
    "network",
  ],
] as const;
export const presets: Record<Kind, Resource[]> = {
  documents: [
    ["guide", "승조원 포털 이용 안내서.txt"],
    ["shift", "근무 교대 인수인계 양식.csv"],
    ["incident", "서비스 장애 기록 양식.csv"],
    ["check", "장비 관제 일일 점검표.csv"],
  ].map(([id, name]) => ({
    id,
    name,
    bytes: 0,
    added: "",
    url: "/" + id + "." + name.split(".").pop(),
    preset: true,
  })),
  videos: [
    { id: "sop", name: "AI SOP 이용 가이드.mp4" },
    { id: "guide", name: "승조원 포털 첫 사용법.mp4" },
  ].map((v) => ({
    ...v,
    bytes: 0,
    added: "",
    url: "/" + v.id + ".mp4",
    preset: true,
  })),
};
