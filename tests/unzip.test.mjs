// 在記憶體裡組出 ZIP，測試 unzip.js 能否讀取目錄、取出單張資料並攔下異常檔案。
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import {
  ZipError,
  extractZipEntry,
  isSkippableZipPath,
  readZipDirectory,
} from "../unzip.js";

const enc = new TextEncoder();

function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

/** 產生測試用小 ZIP（支援 stored、deflate、ZIP64 與加密旗標），不依賴外部套件。 */
function buildTestZip(entries, { forceZip64 = false, comment = "" } = {}) {
  const chunks = [];
  const cdEntries = [];
  let offset = 0;

  for (const item of entries) {
    const nameBytes = enc.encode(item.name);
    const rawData = item.data instanceof Uint8Array ? item.data : enc.encode(item.data || "");
    const method = item.method ?? 0;
    const payload = method === 8 ? new Uint8Array(deflateRawSync(rawData)) : rawData;
    const flags = item.flags ?? 0;
    // 讓標頭填的大小可以和實際內容不同，才能測試解壓時會不會再次檢查上限。
    const reportedUncompressed = item.reportedUncompressed ?? rawData.byteLength;
    const reportedCompressed = item.reportedCompressed ?? payload.byteLength;

    const lh = new ArrayBuffer(30 + nameBytes.byteLength);
    const lhv = new DataView(lh);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true);
    lhv.setUint16(6, flags, true);
    lhv.setUint16(8, method, true);
    lhv.setUint32(18, Math.min(reportedCompressed, 0xffffffff), true);
    lhv.setUint32(22, Math.min(reportedUncompressed, 0xffffffff), true);
    lhv.setUint16(26, nameBytes.byteLength, true);
    new Uint8Array(lh, 30).set(nameBytes);

    const extraParts = [];
    if (forceZip64 || item.zip64Entry) {
      const z64 = new ArrayBuffer(4 + 24);
      const z64v = new DataView(z64);
      z64v.setUint16(0, 0x0001, true);
      z64v.setUint16(2, 24, true);
      z64v.setBigUint64(4, BigInt(reportedUncompressed), true);
      z64v.setBigUint64(12, BigInt(reportedCompressed), true);
      z64v.setBigUint64(20, BigInt(offset), true);
      extraParts.push(new Uint8Array(z64));
    }
    const extraBytes = concatBytes(extraParts);

    const cd = new ArrayBuffer(46 + nameBytes.byteLength + extraBytes.byteLength);
    const cdv = new DataView(cd);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 45, true);
    cdv.setUint16(6, forceZip64 ? 45 : 20, true);
    cdv.setUint16(8, flags, true);
    cdv.setUint16(10, method, true);
    cdv.setUint32(20, forceZip64 || item.zip64Entry ? 0xffffffff : reportedCompressed, true);
    cdv.setUint32(24, forceZip64 || item.zip64Entry ? 0xffffffff : reportedUncompressed, true);
    cdv.setUint16(28, nameBytes.byteLength, true);
    cdv.setUint16(30, extraBytes.byteLength, true);
    cdv.setUint32(42, forceZip64 || item.zip64Entry ? 0xffffffff : offset, true);
    new Uint8Array(cd, 46).set(nameBytes);
    new Uint8Array(cd, 46 + nameBytes.byteLength).set(extraBytes);

    // 每個檔頭後面緊接檔案內容。目錄項目先另外收著，等所有檔案寫完再放到尾端。
    chunks.push(new Uint8Array(lh), payload);
    cdEntries.push(new Uint8Array(cd));
    offset += lh.byteLength + payload.byteLength;
  }

  const cdBytes = concatBytes(cdEntries);
  chunks.push(cdBytes);
  const cdOffset = offset;
  const cdSize = cdBytes.byteLength;

  if (forceZip64) {
    const eocd64 = new ArrayBuffer(56);
    const v64 = new DataView(eocd64);
    v64.setUint32(0, 0x06064b50, true);
    v64.setBigUint64(4, 44n, true);
    v64.setUint16(12, 45, true);
    v64.setUint16(14, 45, true);
    v64.setBigUint64(24, BigInt(entries.length), true);
    v64.setBigUint64(32, BigInt(entries.length), true);
    v64.setBigUint64(40, BigInt(cdSize), true);
    v64.setBigUint64(48, BigInt(cdOffset), true);

    const loc = new ArrayBuffer(20);
    const lv = new DataView(loc);
    lv.setUint32(0, 0x07064b50, true);
    lv.setBigUint64(8, BigInt(cdOffset + cdSize), true);
    lv.setUint32(16, 1, true);

    chunks.push(new Uint8Array(eocd64), new Uint8Array(loc));
  }

  const commentBytes = enc.encode(comment);
  const eocd = new ArrayBuffer(22 + commentBytes.byteLength);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, forceZip64 ? 0xffff : entries.length, true);
  ev.setUint16(10, forceZip64 ? 0xffff : entries.length, true);
  ev.setUint32(12, forceZip64 ? 0xffffffff : cdSize, true);
  ev.setUint32(16, forceZip64 ? 0xffffffff : cdOffset, true);
  ev.setUint16(20, commentBytes.byteLength, true);
  new Uint8Array(eocd, 22).set(commentBytes);
  chunks.push(new Uint8Array(eocd));

  return new Blob([concatBytes(chunks)]);
}

test("isSkippableZipPath 略過資料夾、__MACOSX、AppleDouble 與非 PNG", () => {
  assert.equal(isSkippableZipPath("folder/"), true);
  assert.equal(isSkippableZipPath("__MACOSX/._000001.png"), true);
  assert.equal(isSkippableZipPath("doodles/__MACOSX/000001.png"), true);
  assert.equal(isSkippableZipPath("._000001.png"), true);
  assert.equal(isSkippableZipPath("readme.txt"), true);
  assert.equal(isSkippableZipPath("photo.jpg"), true);
  assert.equal(isSkippableZipPath("000001.png"), false);
  assert.equal(isSkippableZipPath("sub/000002.PNG"), false);
});

test("讀取 stored ZIP 並略過非 PNG 與系統隱藏檔", async () => {
  // 這裡只比對取出的位元組。圖片能否解碼由 app.js 處理，所以不用準備完整的 PNG。
  const pngA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const pngB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 8, 7, 6]);
  const zip = buildTestZip(
    [
      { name: "doodles/", data: "" },
      { name: "__MACOSX/._000001.png", data: pngA },
      { name: "readme.txt", data: "hello" },
      { name: "000001.png", data: pngA, method: 0 },
      { name: "sub/000002.PNG", data: pngB, method: 0 },
    ],
    { comment: "展場備份" },
  );

  const dir = await readZipDirectory(zip);
  assert.equal(dir.entries.length, 2);
  assert.equal(dir.skippedOversize, 0);
  assert.deepEqual(
    dir.entries.map((e) => e.name),
    ["000001.png", "sub/000002.PNG"],
  );

  const outA = await extractZipEntry(zip, dir.entries[0]);
  const outB = await extractZipEntry(zip, dir.entries[1]);
  assert.deepEqual(outA, pngA);
  assert.deepEqual(outB, pngB);
});

test("讀取電腦重新壓縮的 deflate ZIP", async () => {
  const payload = new Uint8Array(4096);
  for (let i = 0; i < payload.length; i += 1) payload[i] = i % 251;
  const zip = buildTestZip([{ name: "recompressed.png", data: payload, method: 8 }]);

  const dir = await readZipDirectory(zip);
  assert.equal(dir.entries.length, 1);
  assert.equal(dir.entries[0].method, 8);

  const out = await extractZipEntry(zip, dir.entries[0]);
  assert.deepEqual(out, payload);
});

test("讀取 ZIP64 格式（包含超過 4 GiB 位移的切片檔案）", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 10, 20, 30, 40]);
  const zip = buildTestZip([{ name: "000001.png", data: png, method: 0 }], { forceZip64: true });

  const dir = await readZipDirectory(zip);
  assert.equal(dir.entries.length, 1);
  assert.deepEqual(await extractZipEntry(zip, dir.entries[0]), png);

  // 模擬實際位移超過 4 GiB 的 ZIP64，驗證只透過 File.slice 就能讀到目標位置。
  const baseOffset = 0x1_0000_0040;
  const nameBytes = enc.encode("big.png");
  const lh = new ArrayBuffer(30 + nameBytes.byteLength);
  const lhv = new DataView(lh);
  lhv.setUint32(0, 0x04034b50, true);
  lhv.setUint16(4, 20, true);
  lhv.setUint32(18, png.byteLength, true);
  lhv.setUint32(22, png.byteLength, true);
  lhv.setUint16(26, nameBytes.byteLength, true);
  new Uint8Array(lh, 30).set(nameBytes);
  const localBlock = concatBytes([new Uint8Array(lh), png]);

  const cdOffset = baseOffset + localBlock.byteLength;
  const cd = new ArrayBuffer(46 + nameBytes.byteLength + 12);
  const cdv = new DataView(cd);
  cdv.setUint32(0, 0x02014b50, true);
  cdv.setUint16(4, 45, true);
  cdv.setUint16(6, 45, true);
  cdv.setUint32(20, png.byteLength, true);
  cdv.setUint32(24, png.byteLength, true);
  cdv.setUint16(28, nameBytes.byteLength, true);
  cdv.setUint16(30, 12, true);
  cdv.setUint32(42, 0xffffffff, true);
  new Uint8Array(cd, 46).set(nameBytes);
  // 這筆只有檔案位置超過 32 位元，ZIP64 額外欄位只放位置，省略兩個大小欄位。
  const extraStart = 46 + nameBytes.byteLength;
  cdv.setUint16(extraStart, 0x0001, true);
  cdv.setUint16(extraStart + 2, 8, true);
  cdv.setBigUint64(extraStart + 4, BigInt(baseOffset), true);

  const eocd64Offset = cdOffset + cd.byteLength;
  const eocd64 = new ArrayBuffer(56);
  const v64 = new DataView(eocd64);
  v64.setUint32(0, 0x06064b50, true);
  v64.setBigUint64(4, 44n, true);
  v64.setUint16(12, 45, true);
  v64.setUint16(14, 45, true);
  v64.setBigUint64(24, 1n, true);
  v64.setBigUint64(32, 1n, true);
  v64.setBigUint64(40, BigInt(cd.byteLength), true);
  v64.setBigUint64(48, BigInt(cdOffset), true);

  const loc = new ArrayBuffer(20);
  const lv = new DataView(loc);
  lv.setUint32(0, 0x07064b50, true);
  lv.setBigUint64(8, BigInt(eocd64Offset), true);
  lv.setUint32(16, 1, true);

  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, cd.byteLength, true);
  ev.setUint32(16, 0xffffffff, true);

  const tailBlock = concatBytes([new Uint8Array(cd), new Uint8Array(eocd64), new Uint8Array(loc), new Uint8Array(eocd)]);
  const totalSize = cdOffset + tailBlock.byteLength;
  const segments = [
    { start: baseOffset, bytes: localBlock },
    { start: cdOffset, bytes: tailBlock },
  ];

  // 只為每次要求的範圍配置記憶體。兩段資料以外的位置補零，省下前面 4 GiB 的空間。
  const sparseFile = {
    size: totalSize,
    slice(start, end) {
      const len = Math.max(0, end - start);
      const buf = new Uint8Array(len);
      for (const seg of segments) {
        const overlapStart = Math.max(start, seg.start);
        const overlapEnd = Math.min(end, seg.start + seg.bytes.byteLength);
        if (overlapStart < overlapEnd) {
          buf.set(
            seg.bytes.subarray(overlapStart - seg.start, overlapEnd - seg.start),
            overlapStart - start,
          );
        }
      }
      return new Blob([buf]);
    },
  };

  const sparseDir = await readZipDirectory(sparseFile);
  assert.equal(sparseDir.entries.length, 1);
  assert.equal(sparseDir.entries[0].localOffset, baseOffset);
  assert.deepEqual(await extractZipEntry(sparseFile, sparseDir.entries[0]), png);
});

test("單張超過上限會略過，且解壓縮時也會攔截標頭造假的大檔", async () => {
  const zipHeaderOversize = buildTestZip([
    { name: "huge.png", data: new Uint8Array([1, 2, 3]), reportedUncompressed: 25 * 1024 * 1024 },
    { name: "ok.png", data: new Uint8Array([4, 5, 6]) },
  ]);
  const dir = await readZipDirectory(zipHeaderOversize);
  assert.equal(dir.skippedOversize, 1);
  assert.equal(dir.entries.length, 1);
  assert.equal(dir.entries[0].name, "ok.png");

  // 標頭宣稱只有 10 bytes，但實際 deflate 解出來是 4096 bytes。
  const bigRaw = new Uint8Array(4096).fill(65);
  const sneakyZip = buildTestZip([
    { name: "bomb.png", data: bigRaw, method: 8, reportedUncompressed: 10 },
  ]);
  const sneakyDir = await readZipDirectory(sneakyZip, 512);
  assert.equal(sneakyDir.entries.length, 1);
  await assert.rejects(
    () => extractZipEntry(sneakyZip, sneakyDir.entries[0], 512),
    (err) => err instanceof ZipError && err.code === "oversize",
  );
});

test("加密與損壞的 ZIP 會回報明確錯誤", async () => {
  const encrypted = buildTestZip([{ name: "secret.png", data: "abc", flags: 0x0001 }]);
  await assert.rejects(
    () => readZipDirectory(encrypted),
    (err) => err instanceof ZipError && err.code === "encrypted" && err.message.includes("加密"),
  );

  const broken = new Blob([enc.encode("this is definitely not a zip file")]);
  await assert.rejects(
    () => readZipDirectory(broken),
    (err) => err instanceof ZipError && err.code === "corrupt",
  );
});
