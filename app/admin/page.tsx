"use client";
import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  ShieldCheck,
  LoaderCircle,
} from "lucide-react";
import { accountRequest, SignOut, useSession } from "../account";
import { SupervisorAccounts } from "./supervisor-accounts";
import { Console } from "./console";
import "./style.css";

function Password({ label, name }: { label: string; name: string }) {
  const [show, set] = useState(false);
  const fresh = name !== "password";
  return (
    <div>
      <label htmlFor={name}>{label}</label>
      <div className="password-field">
        <input
          required
          id={name}
          name={name}
          type={show ? "text" : "password"}
          autoComplete={fresh ? "new-password" : "current-password"}
          minLength={fresh ? 12 : 1}
          maxLength={128}
          placeholder={fresh ? "12자 이상 입력" : label + " 입력"}
        />
        <button
          type="button"
          onClick={() => set(!show)}
          aria-label={label + (show ? " 숨기기" : " 표시")}
        >
          {show ? <EyeOff /> : <Eye />}
        </button>
      </div>
    </div>
  );
}

export default function Admin() {
  const session = useSession();
  const admin = session && session.role !== "guest" ? session : null;
  const personal = admin?.role === "supervisor" ? admin : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError("");
    const form = e.currentTarget;
    const fields = new FormData(form);
    const username = String(fields.get("username")).trim();
    const password = fields.get("password");
    const newPassword = fields.get("newPassword");
    if (admin && newPassword !== fields.get("confirm"))
      return setError("새 비밀번호가 일치하지 않습니다.");
    setBusy(true);
    try {
      await accountRequest(
        admin ? "PUT" : "POST",
        admin ? { username, password, newPassword } : { username, password }
      );
      form.reset();
      if (admin) {
        window.location.replace("/admin?changed=1");
      } else window.location.replace("/admin");
    } catch (e) {
      setBusy(false);
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "연결을 확인한 뒤 다시 시도해 주세요."
      );
    }
  }
  if (admin && !new URLSearchParams(window.location.search).has("account")) {
    if (admin.role === "admin") {
      if (new URLSearchParams(window.location.search).has("supervisors"))
        return <SupervisorAccounts />;
      return <Console username={admin.username} initial={admin.initial} />;
    }
    if (!admin.temporary)
      return (
        <main className="portal-auth">
          <section className="auth-card">
            <a href="/" className="auth-back">
              업무 포털
            </a>
            <div className="auth-title">
              <ShieldCheck />
              {admin.level}단계 관리자
            </div>
            <h1>{admin.name}</h1>
            <p>
              {admin.affiliation} · {admin.username}
            </p>
            <p>긴급 장애를 확인하면 위 정보와 확인 시각이 기록됩니다.</p>
            <a
              className="auth-submit supervisor-start"
              href="/dashboard#alerts"
            >
              관제 알림 열기
            </a>
            <div className="auth-bottom">
              <a href="/admin?account=1">비밀번호 변경</a>
              <SignOut />
            </div>
          </section>
        </main>
      );
  }
  return (
    <main className="portal-auth">
      <section className="auth-card">
        <a className="auth-back" href={admin ? "/admin" : "/"}>
          <ArrowLeft size={17} />
          {admin ? "포털 관리로 돌아가기" : "업무 포털로 돌아가기"}
        </a>
        <div className="auth-title">
          <img src="/aiship-web.png" alt="" width="48" height="48" />
          <span>AI 디지털 함정체계</span>
        </div>
        <h1>
          {personal?.temporary
            ? "임시 비밀번호 변경"
            : admin
              ? "관리자 계정 설정"
              : "관리자 로그인"}
        </h1>
        <p>
          {personal
            ? personal.temporary
              ? "첫 로그인입니다. 임시 비밀번호를 변경하고 다시 로그인해 주세요."
              : "비밀번호를 변경하면 모든 기기에서 로그아웃되고 단계별 푸시를 다시 등록해야 합니다."
            : admin?.role === "admin"
              ? admin.initial
                ? "초기 비밀번호를 새 비밀번호로 변경해 주세요."
                : "계정을 변경하면 모든 기기에서 로그아웃됩니다."
              : "포털 관리자 또는 단계별 관제 관리자 계정으로 로그인하세요."}
        </p>
        {!session ? (
          <p role="status">계정을 확인하고 있습니다.</p>
        ) : (
          <form
            onSubmit={submit}
            key={admin?.username ?? session.role}
            method="post"
            action="/api/session"
          >
            {!admin &&
              new URLSearchParams(window.location.search).has("changed") && (
                <p className="auth-success" role="status">
                  계정을 변경했습니다. 새 정보로 로그인해 주세요.
                </p>
              )}
            <div>
              <label htmlFor="username">
                {admin ? "관리자 아이디" : "아이디"}
              </label>
              <input
                required
                id="username"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                readOnly={!!personal}
                defaultValue={admin?.username}
                placeholder="아이디 입력"
                maxLength={40}
                minLength={3}
                pattern="[a-zA-Z0-9._\-]{3,40}"
                title="영문, 숫자, 점, 밑줄, 하이픈으로 3~40자 입력"
              />
            </div>
            <Password
              name="password"
              label={admin ? "현재 비밀번호" : "비밀번호"}
            />
            {admin && (
              <>
                <Password name="newPassword" label="새 비밀번호" />
                <Password name="confirm" label="새 비밀번호 확인" />
                <small>저장하면 모든 기기에서 다시 로그인해야 합니다.</small>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <button className="auth-submit" disabled={busy}>
              {busy ? (
                <>
                  <LoaderCircle />
                  처리 중
                </>
              ) : (
                <>
                  {admin ? "변경 후 다시 로그인" : "로그인"}
                  <ArrowRight size={19} />
                </>
              )}
            </button>
          </form>
        )}
        <div className="auth-bottom">
          {admin ? (
            <SignOut />
          ) : (
            <>
              <ShieldCheck size={18} />
              승조원은 로그인 없이 이용할 수 있습니다.
            </>
          )}
        </div>
      </section>
    </main>
  );
}
