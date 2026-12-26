import type { ReactNode } from "react";

export const metadata = { manifest: "/fleet.webmanifest" };

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return children;
}
