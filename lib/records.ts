export function normalized(text: string) {
  return text.normalize("NFC").toLowerCase().replace(/\s+/g, "");
}

export function kstTime(ms: number) {
  return new Date(ms + 9 * 3600000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

function csvField(text: string) {
  const safe = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/.test(text)
    ? "'" + text
    : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function csv(header: string[], body: string[][]) {
  return (
    "\uFEFF" +
    [header, ...body].map((row) => row.map(csvField).join(",")).join("\r\n")
  );
}
