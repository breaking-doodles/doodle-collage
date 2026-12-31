// 掃描 index.html、樣式和根目錄的 JavaScript，檢查本機資源和分享預覽圖。
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const url = (name) => new URL(`../${name}`, import.meta.url);
const read = (name) => readFileSync(url(name), "utf8");
const html = read("index.html");

test("頁面引用的檔案都存在，沒有外部資源", () => {
  // 這裡直接比對原始文字，連註解裡看起來像檔案引用的內容也會比對。
  for (const [, ref] of html.matchAll(/\b(?:href|src)="([^"#][^"]*)"/g)) {
    if (ref.startsWith("/doodle-portal/")) continue;
    assert.doesNotMatch(ref, /^(?:https?:)?\/\//);
    assert.ok(existsSync(url(ref)), ref);
  }
  for (const [, ref] of read("styles/fonts.css").matchAll(/url\(([^)]+)\)/g)) {
    assert.ok(existsSync(url("styles/" + ref.replace(/['"]/g, ""))), ref);
  }
});

test("程式不連到外部網站", () => {
  for (const name of readdirSync(url(".")).filter((f) => f.endsWith(".js") && f !== "qrcode.js")) {
    assert.doesNotMatch(read(name), /fetch\(\s*["'`]https?:|import\(?\s*["']https?:|sendBeacon|XMLHttpRequest|WebSocket/, name);
  }
});

test("分享標籤和 1200 × 630 預覽圖都在", () => {
  assert.ok(html.includes('property="og:image" content="https://breaking-doodles.github.io/doodle-collage/assets/share.png"'));
  assert.ok(html.includes('property="og:title" content="亂入中塗鴉大拼貼"'));
  const png = readFileSync(url("assets/share.png"));
  assert.equal(png.toString("ascii", 1, 4), "PNG");
  // 從檔案開頭往後數 16 和 20 個位元組，分別讀取 PNG 的寬和高。
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});

// 共用樣式每天自動同步並上線，新版多用一張圖而這裡沒有時，要在部署前擋下來。
test("樣式引用的圖片和字體都存在", () => {
  for (const css of ["styles/kit.css", "styles/tool.css"]) {
    const base = new URL(`../${css}`, import.meta.url);
    for (const [, ref] of readFileSync(base, "utf8").matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
      if (ref.startsWith("data:") || ref.startsWith("%23")) continue; // 寫在樣式裡的圖
      assert.ok(existsSync(new URL(ref, base)), `${css}：${ref}`);
    }
  }
});
