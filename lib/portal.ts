import { z } from "zod";

export const formats = {
  documents: {
    pdf: "application/pdf",
    hwp: "application/x-hwp",
    hwpx: "application/hwp+zip",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ppt: "application/vnd.ms-powerpoint",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    txt: "text/plain",
    csv: "text/csv",
  },
  videos: { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" },
};
export type Kind = keyof typeof formats;
export type Resource = {
  id: string;
  name: string;
  bytes: number;
  added: string;
  url: string;
  preset?: boolean;
};
export const sizeLimit = 90;
export const groups = ["엣지 클라우드", "자체 무선망", "업무 단말"] as const;
export const states = [
  "구축 예정",
  "설치 중",
  "시험 중",
  "운영 중",
  "점검 중",
  "장애",
] as const;
export const inventory = z
  .array(
    z.object({
      group: z.enum(groups),
      name: z.string().trim().min(1).max(45),
      count: z.number().int().min(1).max(9999),
      state: z.enum(states),
    })
  )
  .max(100);
export type Inventory = z.infer<typeof inventory>;
export const sample: Inventory = [
  {
    group: "엣지 클라우드",
    name: "함정용 엣지 서버",
    count: 2,
    state: "운영 중",
  },
  { group: "자체 무선망", name: "무선 접속 장치", count: 6, state: "운영 중" },
  {
    group: "자체 무선망",
    name: "무선망 관리 장치",
    count: 1,
    state: "시험 중",
  },
  { group: "업무 단말", name: "승조원용 태블릿", count: 12, state: "운영 중" },
];
