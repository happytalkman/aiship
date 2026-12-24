"use client";
import { useState, useEffect } from "react";
import { ShieldCheck, LogOut } from "lucide-react";
type Session = { role: "admin" | "viewer" | "guest"; href: string };
export function useSession() {
  const [session, set] = useState<Session>();
  useEffect(() => {
    let current = 0;
    async function refresh() {
      const id = ++current;
      try {
        const r = await fetch("/api/session", { cache: "no-store" });
        if (!r.ok) throw Error();
        const { role, href } = (await r.json()) as Session;
        if (id === current) set({ role, href });
      } catch {
        if (id === current) set(undefined);
      }
    }
    function onShow(e: PageTransitionEvent) {
      if (e.persisted) refresh();
    }
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", onShow);
    return () => {
      current++;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  return session;
}

export function Account({ session }: { session: Session | undefined }) {
  if (!session) return null;
  return (
    <a href={session.href} target="_top" className="account-link">
      {session.role === "guest" ? (
        <>
          <ShieldCheck />
          관리자 로그인
        </>
      ) : (
        <>
          <LogOut />
          {session.role === "admin" ? "관리자" : "열람 전용"} · 로그아웃
        </>
      )}
    </a>
  );
}
