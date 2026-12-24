"use client";
import { useState, useRef, useEffect } from "react";
import {
  Download,
  Trash2,
  Upload,
  FileText,
  CirclePlay,
  Plus,
  Check,
  Settings2,
} from "lucide-react";
import {
  formats,
  groups,
  states,
  sample,
  sizeLimit,
  type Resource,
  type Inventory,
  type Kind,
} from "@/lib/portal";
import { presets } from "./content";

const date = (s: string) =>
  new Date(s).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" });
export function useFiles(kind: Kind) {
  const [items, setItems] = useState(presets[kind]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const seq = useRef(0);
  const url = "/api/files?kind=" + kind;
  async function refresh() {
    const n = ++seq.current;
    setLoading(true);
    setError("");
    try {
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) throw Error();
      const rows = (await resp.json()) as Resource[];
      if (n === seq.current) setItems([...rows, ...presets[kind]]);
    } catch {
      if (n === seq.current)
        setError("저장된 파일 목록을 가져오지 못했습니다.");
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }
  useEffect(() => {
    refresh();
  }, [kind]);
  return { items, loading, refresh, error, kind, url };
}

export function Library({
  admin,
  files,
  initial,
}: {
  admin: boolean;
  files: ReturnType<typeof useFiles>;
  initial?: Resource;
}) {
  const { items, kind, refresh, url, error, loading } = files;
  const isVideo = kind === "videos";
  const input = useRef<HTMLInputElement>(null);
  const [playing, play] = useState<Resource | undefined>(initial);
  const [deleting, confirm] = useState<Resource>();
  const [search, setSearch] = useState("");
  const [busy, pending] = useState(false);
  const [result, message] = useState("");
  const [playError, notice] = useState(false);
  const accept = Object.keys(formats[kind]).map((e) => "." + e);
  const list = items.filter((i) =>
    i.name.toLowerCase().includes(search.trim().toLowerCase())
  );
  async function change(target: File | Resource) {
    const add = target instanceof File;
    if (
      add &&
      (!target.size ||
        target.size > sizeLimit * 1024 * 1024 ||
        !accept.includes("." + target.name.split(".").pop()?.toLowerCase()))
    ) {
      message("파일 형식 또는 크기를 확인하세요.");
      return;
    }
    pending(true);
    message(add ? "파일을 올리고 있습니다…" : "삭제 중입니다…");
    try {
      const headers = new Headers({ "x-portal": "library" });
      if (add) headers.set("x-file-name", encodeURIComponent(target.name));
      const response = await fetch(add ? url : target.url, {
        method: add ? "PUT" : "DELETE",
        headers,
        body: add ? target : undefined,
      });
      if (!response.ok) {
        message(
          ((await response.json()) as { error?: string }).error ||
            "요청을 처리하지 못했습니다."
        );
        return;
      }
      if (!add && target.id === playing?.id) play(undefined);
      setSearch("");
      confirm(undefined);
      message(add ? "파일을 등록했습니다." : "파일을 삭제했습니다.");
      await refresh();
    } catch {
      message("처리하지 못했습니다. 네트워크 연결과 파일을 확인하세요.");
    } finally {
      pending(false);
    }
  }
  return (
    <>
      {playing && (
        <div className="player">
          <video
            src={playing.url}
            key={playing.id}
            controls
            playsInline
            autoPlay
            onError={() => notice(true)}
            onCanPlay={() => notice(false)}
          />
          <strong>{playing.name}</strong>
          {playError && (
            <p>
              이 브라우저에서 재생할 수 없습니다. 파일을 내려받아 확인하세요.
            </p>
          )}
        </div>
      )}
      <div className="tools">
        <input
          type="search"
          placeholder={isVideo ? "영상 제목 검색" : "파일명 검색"}
          aria-label="파일명 검색"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {admin && (
          <>
            {" "}
            <input
              hidden
              type="file"
              ref={input}
              accept={accept.join(",")}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) change(file);
                e.target.value = "";
              }}
            />
            <button
              className="fill"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              <Upload />
              {isVideo ? "영상" : "문서"} 등록
            </button>
          </>
        )}
      </div>
      {admin && (
        <p className="hint">
          {accept.join(", ").toUpperCase().replaceAll(".", "")} · 파일당 최대{" "}
          {sizeLimit}MB
          <br />
          누구나 다운로드할 수 있습니다. 공개가 승인된 파일만 등록하세요.
        </p>
      )}
      <div role="status">
        {error ? (
          <>
            {error} <button onClick={refresh}>다시 시도</button>
          </>
        ) : loading ? (
          "목록 확인 중…"
        ) : (
          result
        )}
      </div>
      {!list.length && !loading && <p>일치하는 파일이 없습니다.</p>}
      {list.map((item) => (
        <div className="file" key={item.id}>
          <button
            className="rowtitle"
            onClick={() => {
              if (isVideo) {
                play(item);
                document
                  .querySelector(".inside")
                  ?.scrollTo({ top: 0, behavior: "smooth" });
              } else document.getElementById(item.id)?.click();
            }}
          >
            {isVideo ? <CirclePlay /> : <FileText />}
            <span>
              {item.name}
              <small>
                {item.preset
                  ? isVideo
                    ? "기본 교육 · 00:20"
                    : "기본 자료"
                  : date(item.added) +
                    " · " +
                    (item.bytes < 1048576
                      ? Math.ceil(item.bytes / 1024) + " KB"
                      : (item.bytes / 1048576).toFixed(1) + " MB")}
              </small>
            </span>
          </button>
          <a
            className="icon"
            id={item.id}
            aria-label={item.name + " 다운로드"}
            href={item.url + (item.preset ? "" : "&download=1")}
            download={item.name}
          >
            <Download />
          </a>
          {admin && !item.preset && (
            <button
              className="icon remove"
              aria-label={item.name + " 삭제"}
              onClick={() => confirm(item)}
              disabled={busy}
            >
              <Trash2 />
            </button>
          )}
          {admin && deleting === item && (
            <div className="confirm">
              이 파일을 삭제하시겠습니까?
              <button disabled={busy} onClick={() => confirm(undefined)}>
                취소
              </button>
              <button
                className="remove"
                disabled={busy}
                onClick={() => change(item)}
              >
                삭제
              </button>
            </div>
          )}
        </div>
      ))}
    </>
  );
}
type Saved = { version: string; rows: Inventory; date: string };
export function Status({
  group,
  admin,
}: {
  admin: boolean;
  group?: Inventory[number]["group"];
}) {
  const [saved, update] = useState<Saved | null>();
  const [draft, edit] = useState<Inventory>();
  const [busy, pending] = useState(false);
  const [error, message] = useState("");
  async function load(rows?: Inventory) {
    pending(true);
    message("");
    try {
      const r = await fetch(
        "/api/status",
        rows
          ? {
              method: "PUT",
              headers: {
                "x-portal-version": saved?.version || "new",
                "content-type": "application/json",
              },
              body: JSON.stringify(rows),
            }
          : { cache: "no-store" }
      );
      if (!r.ok) {
        message(
          r.status === 401 || r.status === 403
            ? "관리자 로그인이 필요합니다."
            : r.status === 409
            ? "다른 변경이 먼저 저장됐습니다. 편집을 취소하고 새로고침하세요."
            : "현황을 처리하지 못했습니다."
        );
        return;
      }
      update(await r.json());
      edit(undefined);
    } catch {
      message("현황을 불러오지 못했습니다. 연결을 확인하세요.");
    } finally {
      pending(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  const rows = (saved?.rows ?? sample).filter(
    (r) => !group || r.group === group
  );
  function change(i: number, entry: Partial<Inventory[number]>) {
    edit(draft!.map((r, j) => (j === i ? { ...r, ...entry } : r)));
  }
  return (
    <section className="status">
      <div className="line">
        <h3>{group || "장비"} 현황</h3>
        {admin && saved !== undefined && !group && !draft && (
          <button disabled={busy} onClick={() => edit(saved?.rows ?? [])}>
            <Settings2 />
            {saved ? "현황 편집" : "현황 등록"}
          </button>
        )}
      </div>
      {error && (
        <p role="alert">
          {error}{" "}
          {!draft && (
            <button disabled={busy} onClick={() => load()}>
              새로고침
            </button>
          )}
        </p>
      )}
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load(draft);
          }}
        >
          <p className="hint">
            저장한 현황은 누구나 볼 수 있습니다. 공개가 승인된 장비 종류와 수량,
            상태만 입력하세요.
          </p>
          {draft.map((r, i) => (
            <div className="editrow" key={i}>
              <select
                aria-label="구분"
                value={r.group}
                onChange={(e) =>
                  change(i, { group: e.target.value as typeof r.group })
                }
              >
                {groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
              <input
                aria-label="장비명"
                placeholder="장비명"
                maxLength={45}
                required
                pattern=".*\S.*"
                value={r.name}
                onChange={(e) => change(i, { name: e.target.value })}
              />
              <input
                aria-label="수량"
                type="number"
                min="1"
                max="9999"
                required
                value={r.count || ""}
                onChange={(e) => change(i, { count: Number(e.target.value) })}
              />
              <select
                aria-label="상태"
                value={r.state}
                onChange={(e) =>
                  change(i, { state: e.target.value as typeof r.state })
                }
              >
                {states.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
              <button
                type="button"
                className="icon remove"
                aria-label="행 삭제"
                onClick={() => edit(draft.filter((_, j) => j !== i))}
              >
                <Trash2 />
              </button>
            </div>
          ))}
          <div className="line">
            <button
              disabled={busy || draft.length >= 100}
              type="button"
              onClick={() =>
                edit([
                  ...draft,
                  { group: groups[0], name: "", state: states[0], count: 1 },
                ])
              }
            >
              <Plus />
              장비 추가
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                edit(undefined);
                load();
              }}
            >
              취소
            </button>
            <button className="fill" disabled={busy} type="submit">
              <Check />
              저장
            </button>
          </div>
        </form>
      ) : saved === undefined ? (
        busy && "현황 확인 중…"
      ) : (
        <>
          <p className="hint">
            {saved
              ? "직접 입력 · " + date(saved.date) + " 기준"
              : "예시 데이터 · 실제 구축 현황은 아직 등록되지 않았습니다."}
          </p>
          {rows.length ? (
            <table>
              <thead>
                <tr>
                  <th>장비명</th>
                  <th>수량</th>
                  <th>상태</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    <td>{row.name}</td>
                    <td>{row.count}대</td>
                    <td>
                      <span
                        className={
                          row.state === "장애"
                            ? "bad"
                            : row.state === "운영 중"
                            ? "good"
                            : ""
                        }
                      >
                        {row.state}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>등록된 장비가 없습니다.</p>
          )}
        </>
      )}
    </section>
  );
}
