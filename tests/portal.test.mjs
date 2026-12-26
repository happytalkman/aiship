import { uploadReview } from "../lib/portal.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  inventoryView,
  inventoryCsv,
  fileView,
  sample,
} from "../lib/portal.ts";
test("장비 합계는 행 수 대신 실제 대수로 집계", () => {
  const all = inventoryView(sample, "", "");
  assert.equal(all.total, 21);
  assert.equal(all.totals.get("운영 중"), 20);
  const filtered = inventoryView(
    sample,
    "자체무선망".normalize("NFD"),
    "운영 중"
  );
  assert.deepEqual(filtered.rows, [sample[1]]);
  assert.equal(filtered.total, 6);
  assert.equal(inventoryView(sample, "없는 장비", "").total, 0);
});
test("대장 CSV의 출처와 기준 시각, 수식과 따옴표 처리", () => {
  const row = { ...sample[1], name: '=1,"점검"' };
  const view = inventoryCsv([row]);
  assert.ok(view.startsWith("\uFEFF"));
  assert.ok(view.includes("예시 데이터"));
  assert.ok(view.includes(`"'=1,""점검"""`));
  assert.match(
    inventoryCsv([row], "2026-01-01T23:10:00Z"),
    /등록 대장.*2026-01-02 08:10:00/
  );
});
test("검색과 정렬이 원래 등록 순서를 유지하며 기본 파일을 구별", () => {
  const items = [
    { name: "영상 10.MP4", bytes: 3 },
    { name: "영상2.mp4", bytes: 8 },
    { name: "영상", preset: true, bytes: 0 },
  ];
  assert.deepEqual(fileView(items, "영상", "uploaded", "title"), [
    items[1],
    items[0],
  ]);
  assert.deepEqual(fileView(items, "", "preset", "size"), [items[2]]);
  assert.deepEqual(fileView(items, "영상10.mp4", "", "size"), [items[0]]);
  assert.deepEqual(fileView(items, "", "", "newest"), items);
  assert.equal(items[0].bytes, 3);
});

test("등록 전 파일 종류, 크기 및 한글 중복 이름을 확인한다", () => {
  const file = { name: "항해 안내.PDF", size: 90 * 1024 * 1024 };
  assert.equal(uploadReview(file, "documents", []), "ready");
  assert.equal(uploadReview(file, "videos", []), "invalid");
  assert.equal(
    uploadReview({ ...file, size: file.size + 1 }, "documents", []),
    "invalid"
  );
  assert.equal(uploadReview({ ...file, size: 0 }, "documents", []), "invalid");
  assert.equal(
    uploadReview(file, "documents", [{ name: file.name.normalize("NFD") }]),
    "duplicate"
  );
});
