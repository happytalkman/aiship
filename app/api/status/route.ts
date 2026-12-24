import { adminOnly } from "../access";
import { env } from "cloudflare:workers";
import { inventory } from "@/lib/portal";
export const dynamic = "force-dynamic";
const key = "inventory.json";
export async function GET() {
  const data = await env.BUCKET.get(key);
  return Response.json(
    data
      ? { rows: await data.json(), version: data.etag, date: data.uploaded }
      : null,
    { headers: { "cache-control": "no-store" } }
  );
}
export const PUT = adminOnly(async (request: Request) => {
  const version = request.headers.get("x-portal-version");
  if (!version || Number(request.headers.get("content-length")) > 64000)
    return new Response(null, { status: 400 });
  const result = inventory.safeParse(await request.json().catch(() => null));
  if (!result.success) return new Response(null, { status: 400 });
  const saved = await env.BUCKET.put(key, JSON.stringify(result.data), {
    onlyIf:
      version === "new" ? { etagDoesNotMatch: "*" } : { etagMatches: version },
  });
  return saved ? GET() : new Response(null, { status: 409 });
});
