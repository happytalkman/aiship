import { useEffect, useState, useRef, type FormEvent } from "react";
import { Plus, ShieldCheck, X } from "lucide-react";
import type { Supervisor } from "@/lib/supervisors";
import "./supervisors.css";

type Roster = {
  owner: {
    username: string;
    display_name: string | null;
    affiliation: string | null;
  };
  people: Supervisor[];
};
type Edit =
  | { action: "owner" | "create" }
  | { action: "edit" | "reset" | "enable"; person: Supervisor };
const titles = {
  owner: "포털 관리자 정보",
  create: "개인 계정 추가",
  edit: "담당자 정보 수정",
  reset: "임시 비밀번호 발급",
  enable: "사용 상태 변경",
};
const api = "/api/supervisors";
async function roster(body?: object, signal?: AbortSignal) {
  const response = await fetch(api, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    signal,
    headers: { "X-Portal": "account", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await response.json()) as Roster & { error?: string };
  if (!response.ok) throw Error(data.error || "다시 로그인해 주세요.");
  return data;
}
export function SupervisorAccounts() {
  const [data, set] = useState<Roster>();
  const [mode, change] = useState<Edit>();
  const [error, warn] = useState("");
  const [busy, pending] = useState(false);
  const [notice, say] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const person = mode && "person" in mode ? mode.person : undefined;
  const initial = mode?.action === "owner" ? data?.owner : person;
  useEffect(() => {
    const c = new AbortController();
    roster(undefined, c.signal)
      .then(set)
      .catch(() => {
        if (!c.signal.aborted)
          warn("계정을 불러오지 못했습니다. 로그인 상태를 확인해 주세요.");
      });
    return () => c.abort();
  }, []);
  useEffect(() => {
    if (mode) dialog.current?.showModal();
  }, [mode]);
  function open(next: Edit) {
    warn("");
    say("");
    change(next);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mode || busy) return;
    const form = new FormData(e.currentTarget);
    const fields = Object.fromEntries(form);
    if (form.has("password") && fields.password !== fields.confirm) {
      warn("임시 비밀번호가 일치하지 않습니다.");
      return;
    }
    delete fields.confirm;
    pending(true);
    warn("");
    try {
      const result = await roster({
        ...fields,
        action: mode.action,
        id: person?.id,
        revision: person?.revision,
        level: form.has("level") ? Number(fields.level) : undefined,
        enabled: mode.action === "enable" ? !person?.enabled : undefined,
      });
      set(result);
      say(
        mode.action === "create" || mode.action === "reset"
          ? "임시 비밀번호를 발급했습니다. 담당자에게 안전하게 전달해 주세요."
          : "변경 사항을 저장했습니다."
      );
      dialog.current?.close();
    } catch (e) {
      warn(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "저장하지 못했습니다. 연결을 확인해 주세요."
      );
    } finally {
      pending(false);
    }
  }
  return (
    <main className="roster">
      <header>
        <div>
          <a href="/admin">포털 관리</a>
          <h1>단계별 관리자</h1>
          <p>
            개인 계정의 이름과 소속, 담당 단계가 긴급 장애 확인 이력에
            기록됩니다.
          </p>
        </div>
      </header>
      <div className="roster-body">
        {error && !mode && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {!data && !error && <p>계정 목록을 불러오는 중입니다.</p>}
        {data && (
          <>
            <div className="roster-owner">
              <ShieldCheck />
              <div>
                <strong>포털 관리자 · {data.owner.username}</strong>
                <p>
                  {data.owner.display_name
                    ? data.owner.display_name + " · " + data.owner.affiliation
                    : "직접 장애를 확인하려면 본인 이름과 소속을 등록하세요."}
                </p>
              </div>
              <button onClick={() => open({ action: "owner" })}>
                내 정보 수정
              </button>
            </div>
            <div className="roster-heading">
              <h2>관제 담당자 {data.people.length}명</h2>
              <button
                className="primary"
                onClick={() => open({ action: "create" })}
              >
                <Plus size={17} />
                개인 계정 추가
              </button>
            </div>
            {[1, 2, 3].map((level) => {
              const rows = data.people.filter((p) => p.level === level);
              return (
                <section key={level}>
                  <h3>
                    {level}단계{" "}
                    <small>
                      사용 가능 {rows.filter((p) => p.enabled).length}명
                    </small>
                  </h3>
                  {!rows.length && <p>등록된 담당자가 없습니다.</p>}
                  {rows.map((person) => (
                    <div className="roster-person" key={person.id}>
                      <div>
                        <strong>{person.display_name}</strong>{" "}
                        <small>{person.username}</small>
                        <p>{person.affiliation}</p>
                      </div>
                      <b data-on={!!person.enabled && !person.temporary}>
                        {!person.enabled
                          ? "사용 중지"
                          : person.temporary
                            ? "비밀번호 변경 대기"
                            : "사용 중"}
                      </b>
                      <div className="roster-actions">
                        <button
                          onClick={() => open({ action: "edit", person })}
                        >
                          정보 수정
                        </button>
                        <button
                          onClick={() => open({ action: "reset", person })}
                        >
                          비밀번호 초기화
                        </button>
                        <button
                          onClick={() => open({ action: "enable", person })}
                        >
                          {person.enabled ? "사용 중지" : "다시 활성화"}
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
              );
            })}
            <p>
              개인 계정은 첫 로그인 후 임시 비밀번호를 변경해야 합니다. 담당자는
              각 기기의 관제 알림에서 수신 조건과 전달 대기 시간을 설정해
              주세요.
            </p>
          </>
        )}
      </div>
      <dialog
        aria-labelledby="account-title"
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => {
          change(undefined);
          warn("");
        }}
      >
        {mode && (
          <form onSubmit={submit} autoComplete="off">
            <div className="roster-heading">
              <h2 id="account-title">{titles[mode.action]}</h2>
              <button
                type="button"
                disabled={busy}
                onClick={() => dialog.current?.close()}
                aria-label="닫기"
              >
                <X size={18} />
              </button>
            </div>
            {person && (
              <p>
                {person.display_name} · {person.username}
              </p>
            )}
            {mode.action === "create" && (
              <label>
                아이디
                <input
                  name="username"
                  autoCapitalize="none"
                  autoComplete="off"
                  pattern="[a-zA-Z0-9._\-]{3,40}"
                  required
                  maxLength={40}
                  placeholder="영문·숫자·점·밑줄·하이픈 3~40자"
                />
              </label>
            )}
            {["edit", "create", "owner"].includes(mode.action) && (
              <>
                <label>
                  이름
                  <input
                    required
                    name="display_name"
                    defaultValue={initial?.display_name ?? ""}
                    maxLength={60}
                  />
                </label>
                <label>
                  소속
                  <input
                    required
                    name="affiliation"
                    defaultValue={initial?.affiliation ?? ""}
                    maxLength={60}
                  />
                </label>
                {mode.action !== "owner" && (
                  <fieldset>
                    <legend>담당 단계</legend>
                    {[1, 2, 3].map((n) => (
                      <label key={n}>
                        <input
                          type="radio"
                          name="level"
                          value={n}
                          defaultChecked={n === (person?.level ?? 1)}
                        />
                        {n}단계
                      </label>
                    ))}
                  </fieldset>
                )}
              </>
            )}
            {(mode.action === "reset" || mode.action === "create") && (
              <>
                <label>
                  임시 비밀번호
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={12}
                    maxLength={128}
                    autoComplete="new-password"
                    placeholder="12자 이상"
                  />
                </label>
                <label>
                  임시 비밀번호 확인
                  <input
                    name="confirm"
                    type="password"
                    required
                    minLength={12}
                    maxLength={128}
                    autoComplete="new-password"
                  />
                </label>
              </>
            )}
            {mode.action === "edit" && (
              <p>
                저장하면 이 계정은 로그아웃됩니다. 담당 단계를 바꾸면 기존 단계
                푸시도 해제됩니다. 이전 확인 기록은 유지됩니다.
              </p>
            )}
            {mode.action === "enable" && (
              <p>
                {person?.enabled
                  ? "로그인과 단계별 푸시를 중지합니다. 이전 확인 기록은 유지됩니다."
                  : "로그인을 다시 허용합니다. 단계별 푸시는 다시 등록해야 합니다."}
              </p>
            )}
            {mode.action === "reset" && (
              <p>
                모든 기기에서 로그아웃하고 이 계정의 단계별 푸시를 해제합니다.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>
              {busy
                ? "저장 중"
                : mode.action === "enable"
                  ? person?.enabled
                    ? "사용 중지 확인"
                    : "활성화 확인"
                  : "저장"}
            </button>
          </form>
        )}
      </dialog>
    </main>
  );
}
