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
export async function currentAdmin(request: Request) {
  const key = sessionDigest(request);
  if (!key) return null;
  return env.DB.prepare(
    "SELECT a.username, a.salt, s.expires FROM admin_sessions s JOIN portal_admin a ON a.salt=s.salt WHERE s.digest=? AND s.expires>?"
  )
    .bind(key, Date.now())
    .first<{ username: string; salt: string; expires: number }>();
}

export function sameSite(request: Request) {
  const source = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  return (
    (!source || source === "same-origin") &&
    (!origin || origin === new URL(request.url).origin)
  );
}

export function adminOnly(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    const admin = await currentAdmin(request);
    if (!admin || !sameSite(request)) {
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
