import { env } from "cloudflare:workers";
import { adminOnly } from "../access";
import { newCredential } from "../password";
import { accountAction, createSupervisor } from "@/lib/supervisors";
export const dynamic = "force-dynamic";

function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
  });
}
async function list() {
  const [owner, people] = await env.DB.batch([
    env.DB.prepare(
      "SELECT username,display_name,affiliation FROM portal_admin WHERE id=1"
    ),
    env.DB.prepare(
      "SELECT id,username,display_name,affiliation,level,enabled,temporary,revision FROM fleet_supervisor_accounts ORDER BY level,display_name,id"
    ),
  ]);
  return reply({ owner: owner.results[0], people: people.results });
}
export const GET = adminOnly(list);
export const POST = adminOnly(async (request) => {
  if (
    request.headers.get("x-portal") !== "account" ||
    !request.headers.get("content-type")?.startsWith("application/json") ||
    Number(request.headers.get("content-length") || Infinity) > 4096
  )
    return reply({ error: "포털에서 다시 시도해 주세요." }, 403);
  const parsed = accountAction.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return reply(
      {
        error: "아이디, 이름, 소속, 단계와 임시 비밀번호 형식을 확인해 주세요.",
      },
      400
    );
  const p = parsed.data;
  const db = env.DB;
  if (p.action === "owner") {
    await db
      .prepare(
        "UPDATE portal_admin SET display_name=?,affiliation=? WHERE id=1"
      )
      .bind(p.display_name, p.affiliation)
      .run();
  } else if (p.action === "create") {
    const { salt, verifier } = newCredential(p.password);
    const result = await db
      .prepare(createSupervisor)
      .bind(p.username, p.display_name, p.affiliation, p.level, salt, verifier)
      .run();
    if (!result.meta.changes)
      return reply({ error: "이미 사용 중인 아이디입니다." }, 409);
  } else {
    const old = await db
      .prepare("SELECT revision,level FROM fleet_supervisor_accounts WHERE id=?")
      .bind(p.id)
      .first<{ revision: number; level: number }>();
    if (!old || old.revision !== p.revision)
      return reply(
        { error: "계정이 변경됐습니다. 새로고침 후 확인해 주세요." },
        409
      );
    const guard = " WHERE id=? AND revision=?";
    let change;
    if (p.action === "reset") {
      const { salt, verifier } = newCredential(p.password);
      change = db
        .prepare(
          "UPDATE fleet_supervisor_accounts SET salt=?,verifier=?,temporary=1,revision=revision+1" +
            guard
        )
        .bind(salt, verifier, p.id, p.revision);
    } else if (p.action === "edit") {
      change = db
        .prepare(
          "UPDATE fleet_supervisor_accounts SET display_name=?,affiliation=?,level=?,revision=revision+1" +
            guard
        )
        .bind(p.display_name, p.affiliation, p.level, p.id, p.revision);
    } else {
      change = db
        .prepare(
          "UPDATE fleet_supervisor_accounts SET enabled=?,revision=revision+1" + guard
        )
        .bind(Number(p.enabled), p.id, p.revision);
    }
    // A stale edit must not invalidate a newer session or device registration.
    const assigned =
      " WHERE supervisor_id=? AND EXISTS (SELECT 1 FROM fleet_supervisor_accounts" +
      guard +
      ")";
    const statements = [
      db
        .prepare("DELETE FROM admin_sessions" + assigned)
        .bind(p.id, p.id, p.revision),
    ];
    if (p.action !== "edit" || p.level !== old.level)
      statements.push(
        db
          .prepare("DELETE FROM fleet_push" + assigned)
          .bind(p.id, p.id, p.revision)
      );
    const results = await db.batch([...statements, change]);
    const result = results[results.length - 1];
    if (!result.meta.changes)
      return reply(
        { error: "계정이 변경됐습니다. 새로고침 후 확인해 주세요." },
        409
      );
  }
  return list();
});
