import { env } from "cloudflare:workers";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { username } from "@/lib/supervisors";
import { derive, newCredential } from "../password";
import { z } from "zod";
import {
  cookieName,
  currentAdmin,
  digest,
  sameSite,
  sessionDigest,
} from "../access";

export const dynamic = "force-dynamic";
const lifetime = 8 * 3600;
const invalid = "아이디 또는 비밀번호가 올바르지 않습니다.";
const secret = z.string().min(1).max(128);
const login = z.object({ username, password: secret });
const change = login.extend({
  newPassword: z.string().min(12).max(128),
});
type Credentials = { username: string; salt: string; verifier: string };

function reply(data: object, status = 200, token?: string) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
  });
  if (token !== undefined)
    headers.set(
      "Set-Cookie",
      cookieName +
        "=" +
        token +
        "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" +
        (token ? lifetime : 0)
    );
  return Response.json(data, { headers, status });
}
const fail = (error: string, status: number) => reply({ error }, status);
async function credentials() {
  const saved = await env.DB.prepare(
    "SELECT username,salt,verifier FROM portal_admin WHERE id=1"
  ).first<Credentials>();
  if (saved) return saved;
  const initial = env.PORTAL_ADMIN_BOOTSTRAP;
  if (!initial || !/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(initial)) return null;
  const [salt, verifier] = initial.split(":");
  return { username: "admin", salt, verifier };
}

export async function GET(request: Request) {
  const admin = await currentAdmin(request, true);
  if (!admin) return reply({ role: "guest" });
  if (admin.supervisor_id !== null)
    return reply({
      role: "supervisor",
      username: admin.username,
      name: admin.display_name,
      affiliation: admin.affiliation,
      level: admin.level,
      temporary: !!admin.temporary,
      expires: admin.expires,
    });
  return reply({
    role: "admin",
    username: admin.username,
    initial: env.PORTAL_ADMIN_BOOTSTRAP?.startsWith(admin.salt + ":") === true,
    expires: admin.expires,
  });
}

// Reserve an attempt before computing the password hash, including concurrent requests.
async function reserve(request: Request) {
  const source = digest(request.headers.get("cf-connecting-ip") || "shared");
  const now = Date.now();
  const [, result] = await env.DB.batch([
    env.DB.prepare("DELETE FROM login_attempts WHERE expires<=?").bind(now),
    env.DB.prepare(
      "INSERT INTO login_attempts VALUES (?,1,?) ON CONFLICT(source) DO UPDATE SET attempts=attempts+1 WHERE attempts<8 RETURNING attempts"
    ).bind(source, now + 5 * 60000),
  ]);
  return result.results.length ? source : null;
}
async function mutate(request: Request) {
  if (!sameSite(request) || request.headers.get("x-portal") !== "account")
    return fail("같은 포털에서 다시 시도해 주세요.", 403);
  if (request.method === "DELETE") {
    const key = sessionDigest(request);
    if (key)
      await env.DB.prepare("DELETE FROM admin_sessions WHERE digest=?")
        .bind(key)
        .run();
    return reply({ role: "guest" }, 200, "");
  }
  if (
    !request.headers.get("content-type")?.startsWith("application/json") ||
    Number(request.headers.get("content-length") || Infinity) > 4096
  )
    return fail("입력 형식을 확인해 주세요.", 400);
  const update = request.method === "PUT";
  const active = update ? await currentAdmin(request, true) : null;
  if (update && !active) return fail("로그인 시간이 만료되었습니다.", 401);
  const body = await request.json().catch(() => null);
  const parsed = update ? change.safeParse(body) : login.safeParse(body);
  if (!parsed.success)
    return fail(
      update ? "아이디와 새 비밀번호의 형식을 확인해 주세요." : invalid,
      400
    );
  const source = await reserve(request);
  if (!source)
    return fail("시도 횟수가 많습니다. 5분 후 다시 시도해 주세요.", 429);
  const { password, username } = parsed.data;
  const owner = await credentials();
  if (!owner) return fail("관리자 계정이 설정되지 않았습니다.", 503);
  const person = await env.DB.prepare(
    "SELECT id,username,salt,verifier FROM fleet_supervisor_accounts WHERE username=? COLLATE BINARY AND enabled=1"
  )
    .bind(active?.username ?? username)
    .first<Credentials & { id: number }>();
  const account = person ?? owner;
  if (
    !timingSafeEqual(
      derive(password, account.salt),
      Buffer.from(account.verifier, "hex")
    ) ||
    (active
      ? active.salt !== account.salt ||
        active.supervisor_id !== (person?.id ?? null)
      : account.username !== username)
  )
    return fail(active ? "현재 비밀번호를 확인해 주세요." : invalid, 401);
  const db = env.DB;
  const clear = db
    .prepare("DELETE FROM login_attempts WHERE source=?")
    .bind(source);
  if (
    "newPassword" in parsed.data &&
    typeof parsed.data.newPassword === "string"
  ) {
    const next = parsed.data.newPassword;
    if (next === password || !next.trim())
      return fail("기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.", 400);
    if (person && username !== person.username)
      return fail("담당자 아이디는 변경할 수 없습니다.", 400);
    const { salt, verifier } = newCredential(next);
    if (person) {
      const [result] = await db.batch([
        db
          .prepare(
            `UPDATE fleet_supervisor_accounts SET salt=?,verifier=?,temporary=0,revision=revision+1
        WHERE id=? AND salt=? AND enabled=1 AND EXISTS(SELECT 1 FROM admin_sessions WHERE digest=? AND supervisor_id=fleet_supervisor_accounts.id AND expires>?)`
          )
          .bind(
            salt,
            verifier,
            person.id,
            person.salt,
            sessionDigest(request),
            Date.now()
          ),
        db
          .prepare(
            "DELETE FROM fleet_push WHERE supervisor_id=? AND EXISTS (SELECT 1 FROM fleet_supervisor_accounts WHERE id=? AND salt=?)"
          )
          .bind(person.id, person.id, salt),
        db
          .prepare(
            "DELETE FROM admin_sessions WHERE supervisor_id=? AND salt NOT IN (SELECT salt FROM fleet_supervisor_accounts WHERE id=?)"
          )
          .bind(person.id, person.id),
        clear,
      ]);
      if (!result.meta.changes) return fail("다시 로그인해 주세요.", 401);
      return reply({ role: "guest" }, 200, "");
    }
    const [result] = await db.batch([
      db
        .prepare(
          "UPDATE portal_admin SET username=?,salt=?,verifier=? WHERE id=1 AND salt=? AND EXISTS (SELECT 1 FROM admin_sessions WHERE digest=? AND expires>? AND supervisor_id IS NULL) AND NOT EXISTS (SELECT 1 FROM fleet_supervisor_accounts WHERE username=? COLLATE NOCASE)"
        )
        .bind(
          username,
          salt,
          verifier,
          account.salt,
          sessionDigest(request),
          Date.now(),
          username
        ),
      db
        .prepare(
          "DELETE FROM fleet_push WHERE supervisor_id IS NULL AND supervisor_since IS NOT NULL AND EXISTS (SELECT 1 FROM portal_admin WHERE id=1 AND salt=?)"
        )
        .bind(salt),
      db.prepare(
        "DELETE FROM admin_sessions WHERE supervisor_id IS NULL AND salt NOT IN (SELECT salt FROM portal_admin)"
      ),
      clear,
    ]);
    if (!result.meta.changes)
      return fail("사용 중인 아이디이거나 로그인 정보가 변경됐습니다.", 409);
    return reply({ role: "guest" }, 200, "");
  }
  const token = randomBytes(32).toString("hex");
  const expires = Date.now() + lifetime * 1000;
  const commands = [];
  if (!person)
    commands.push(
      db
        .prepare(
          "INSERT OR IGNORE INTO portal_admin(id,username,salt,verifier) VALUES (1,?,?,?)"
        )
        .bind(username, account.salt, account.verifier)
    );
  commands.push(
    db
      .prepare("DELETE FROM admin_sessions WHERE expires<=? OR digest=?")
      .bind(Date.now(), sessionDigest(request)),
    person
      ? db
          .prepare(
            "INSERT INTO admin_sessions(digest,salt,expires,supervisor_id) SELECT ?,salt,?,id FROM fleet_supervisor_accounts WHERE id=? AND enabled=1 AND salt=?"
          )
          .bind(digest(token), expires, person.id, account.salt)
      : db
          .prepare(
            "INSERT INTO admin_sessions(digest,salt,expires) SELECT ?,salt,? FROM portal_admin WHERE salt=?"
          )
          .bind(digest(token), expires, account.salt),
    clear
  );
  const results = await db.batch(commands);
  const session = results[results.length - 2];
  if (!session.meta.changes) return fail(invalid, 401);
  return reply({ role: person ? "supervisor" : "admin" }, 200, token);
}
export { mutate as POST, mutate as PUT, mutate as DELETE };
