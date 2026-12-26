import { sessionActor, type Operator } from "@/lib/supervisors";
import { env } from "cloudflare:workers";
import { createHash } from "node:crypto";

export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const cookieName = "__Host-aiship";
export function sessionDigest(request: Request) {
  const pair = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((v) => v.startsWith(cookieName + "="));
  const token = pair?.slice(cookieName.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? digest(token) : null;
}
export async function currentAdmin(request: Request, includeTemporary = false) {
  const key = sessionDigest(request);
  if (!key) return null;
  const actor = await env.DB.prepare(sessionActor)
    .bind(key, Date.now())
    .first<Operator>();
  return actor?.temporary && !includeTemporary ? null : actor;
}

export function sameSite(request: Request) {
  const source = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  return (
    (!source || source === "same-origin") &&
    (!origin || origin === new URL(request.url).origin)
  );
}

export function adminOnly(
  handler: (request: Request) => Promise<Response>,
  allowSupervisors = false
) {
  return async (request: Request) => {
    const admin = await currentAdmin(request);
    if (
      !admin ||
      !sameSite(request) ||
      (!allowSupervisors && admin.supervisor_id !== null)
    ) {
      return Response.json(
        { error: "관리자 로그인이 필요합니다." },
        {
          status: admin ? 403 : 401,
          headers: { "Cache-Control": "private, no-store" },
        }
      );
    }
    return handler(request);
  };
}
