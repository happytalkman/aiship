import { adminOnly } from "../access";
import { env } from "cloudflare:workers";
import { formats, sizeLimit } from "@/lib/portal";

export const dynamic = "force-dynamic";
const fail = (error: string, status = 400) =>
  Response.json({ error }, { status });

async function files(request: Request) {
  const query = new URL(request.url).searchParams;
  const kind = query.get("kind");
  const id = query.get("id");
  if (kind !== "documents" && kind !== "videos")
    return fail("자료 구분을 확인하세요.");
  if (id !== null && !/^[a-f0-9-]{36}$/.test(id))
    return fail("파일 번호를 확인하세요.");
  const prefix = kind + "/";
  const bucket = env.BUCKET;
  const method = request.method;
  if (method === "PUT" || method === "DELETE") {
    if (request.headers.get("x-portal") !== "library")
      return fail("요청을 확인하세요.", 403);
    if (method === "DELETE" && id) {
      await bucket.delete(prefix + id);
      return new Response(null, { status: 204 });
    }
    if (method !== "PUT" || id) return fail("요청을 확인하세요.");
    let name: string;
    try {
      name = decodeURIComponent(
        request.headers.get("x-file-name") || ""
      ).trim();
    } catch {
      return fail("파일명을 확인하세요.");
    }
    const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
    const types: Record<string, string> = formats[kind];
    if (
      !extension ||
      !Object.hasOwn(types, extension) ||
      /[\x00-\x1f/\\]/.test(name) ||
      name.length > 160
    )
      return fail("파일명 또는 확장자를 확인하세요.");
    const length = Number(request.headers.get("content-length"));
    if (!request.body || !length || length > sizeLimit * 1024 * 1024)
      return fail("파일 크기를 확인하세요.", 413);
    const key = prefix + crypto.randomUUID();
    await bucket.put(key, request.body, {
      httpMetadata: { contentType: types[extension] },
      customMetadata: { filename: encodeURIComponent(name) },
    });
    return Response.json({ saved: true }, { status: 201 });
  }
  if (!id) {
    const items = [];
    let cursor: string | undefined;
    do {
      const page: R2Objects = await bucket.list({
        prefix,
        cursor,
        include: ["customMetadata"],
      });
      for (const obj of page.objects) {
        const fileId = obj.key.slice(prefix.length);
        items.push({
          id: fileId,
          name: decodeURIComponent(obj.customMetadata!.filename),
          added: obj.uploaded.toISOString(),
          bytes: obj.size,
          url: "/api/files?kind=" + kind + "&id=" + fileId,
        });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return Response.json(
      items.sort((a, b) => b.added.localeCompare(a.added)),
      { headers: { "cache-control": "no-store" } }
    );
  }
  const key = prefix + id;
  const range = request.headers.get("range");
  const meta = await bucket.head(key);
  if (!meta) return fail("삭제되었거나 존재하지 않는 파일입니다.", 404);
  let start = 0,
    end = meta.size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) start = Math.max(0, meta.size - Number(match[2]));
    else start = meta.size;
    if (start > end)
      return new Response(null, {
        status: 416,
        headers: { "content-range": "bytes */" + meta.size },
      });
  }
  const inline = kind === "videos" && !query.has("download");
  const length = end - start + 1;
  const headers = new Headers({
    "content-type": meta.httpMetadata!.contentType!,
    "x-content-type-options": "nosniff",
    "accept-ranges": "bytes",
    "content-length": String(length),
    "cache-control": "private, no-store",
    "content-disposition":
      (inline ? "inline" : "attachment") +
      "; filename*=UTF-8''" +
      meta.customMetadata!.filename.replace(
        /['()*]/g,
        (c) => "%" + c.charCodeAt(0).toString(16)
      ),
  });
  if (range)
    headers.set(
      "content-range",
      "bytes " + start + "-" + end + "/" + meta.size
    );
  const file =
    method === "HEAD"
      ? null
      : await bucket.get(key, { range: { offset: start, length } });
  if (!file && method !== "HEAD") return fail("파일을 찾을 수 없습니다.", 404);
  return new Response(file?.body, { status: range ? 206 : 200, headers });
}
export { files as GET, files as HEAD };
export const PUT = adminOnly(files);
export const DELETE = adminOnly(files);
