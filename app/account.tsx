"use client";
import { useState, useEffect } from "react";
import { ShieldCheck, LogOut } from "lucide-react";
type Session =
  | { role: "guest" }
  | {
      role: "supervisor";
      username: string;
      name: string;
      affiliation: string;
      level: 1 | 2 | 3;
      temporary: boolean;
      expires: number;
    }
  | { role: "admin"; username: string; initial: boolean; expires: number };

export function useSession() {
  const [session, set] = useState<Session>();
  useEffect(() => {
    let current = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const id = ++current;
      try {
        const r = await fetch("/api/session", { cache: "no-store" });
        if (!r.ok) throw Error();
        const data = (await r.json()) as Session;
        if (id !== current) return;
        clearTimeout(timer);
        set(data);
        if (data.role !== "guest")
          timer = setTimeout(
            () => set({ role: "guest" }),
            Math.max(0, data.expires - Date.now())
          );
      } catch {
        if (id === current) set({ role: "guest" });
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
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  return session;
}

export async function accountRequest(
  method: "POST" | "PUT" | "DELETE",
  body?: object
) {
  const response = await fetch("/api/session", {
    method,
    headers: { "X-Portal": "account", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(
      detail?.error || "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."
    );
  }
}

export function SignOut() {
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try {
      await accountRequest("DELETE");
      window.location.replace("/");
    } catch {
      setBusy(false);
      window.alert(
        "로그아웃하지 못했습니다. 연결을 확인하고 다시 시도해 주세요."
      );
    }
  }
  return (
    <button
      type="button"
      className="account-link"
      onClick={logout}
      disabled={busy}
    >
      <LogOut />
      로그아웃
    </button>
  );
}

export function Account({ session }: { session: Session | undefined }) {
  const admin = session && session.role !== "guest";
  return (
    <div className="account-actions">
      <a href="/admin" className="account-link">
        <ShieldCheck />
        {session?.role === "supervisor"
          ? "내 관제 계정"
          : admin
            ? "포털 관리"
            : "관리자 로그인"}
      </a>
      {admin && <SignOut />}
    </div>
  );
}
