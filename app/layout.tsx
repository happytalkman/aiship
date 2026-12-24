import "./globals.css";
export const metadata = {
  title: "AI 디지털 함정체계 | 해양경찰청 업무 포털",
  description:
    "승조원을 위한 AI SOP 안내, 디지털 함정 인프라 현황, 장애 대응, 업무 자료와 학습 동영상",
  icons: { icon: "/aiship-web.png", apple: "/aiship-web.png" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
