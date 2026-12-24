import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../chatgpt-auth";

// Dispatch supplies the site-scoped identity. A missing binding never grants access.
export async function access() {
  const user = await getChatGPTUser();
  if (!user) return { role: "guest" } as const;
  if (!env.PORTAL_ADMIN_ID)
    return { role: "viewer", setupId: user.userId } as const;
  return {
    role: user.userId === env.PORTAL_ADMIN_ID ? "admin" : "viewer",
  } as const;
}

export function adminOnly(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    const { role } = await access();
    const source = request.headers.get("sec-fetch-site");
    if (role !== "admin" || (source && source !== "same-origin")) {
      return Response.json(
        { error: "관리자 로그인이 필요합니다." },
        {
          status: role === "guest" ? 401 : 403,
          headers: { "Cache-Control": "private, no-store" },
        }
      );
    }
    return handler(request);
  };
}
