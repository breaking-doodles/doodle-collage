/**
 * 串流讀取 ZIP（支援 stored、deflate、ZIP64），只透過 File.slice 讀檔尾目錄與單張圖片，
 * 避免一次把數千張塗鴉的大 ZIP 整個載進記憶體。
 * app.js 先讀目錄，再逐張取出圖片。tests/unzip.test.mjs 會模擬不同的 ZIP 格式。
 */

export const MAX_ENTRY_BYTES = 20 * 1024 * 1024;

// ZIP 用這些 4 位元組的標記辨認各種紀錄。讀取多位元組數字時，true 表示低位元組在前。
const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const MAX_U16 = 0xffff;
const MAX_U32 = 0xffffffff;
// 中央目錄會一次讀進記憶體，所以另設 128 MiB 上限，和單張圖片的限制分開。
const MAX_CD_BYTES = 128 * 1024 * 1024;

const utf8 = new TextDecoder("utf-8");

export class ZipError extends Error {
  constructor(message, code = "corrupt") {
    super(message);
    this.name = "ZipError";
    this.code = code;
  }
}

/** 略過資料夾、macOS 隱藏資源與非 PNG 檔案。 */
export function isSkippableZipPath(name) {
  if (!name || name.endsWith("/") || name.endsWith("\\")) return true;
  const normalized = name.replace(/\\/g, "/");
  if (/(^|\/)__MACOSX\//.test(normalized)) return true;
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);
  if (base.startsWith("._")) return true;
  return !/\.png$/i.test(base);
}

async function readSlice(file, start, end) {
  const buf = await file.slice(start, end).arrayBuffer();
  return new Uint8Array(buf);
}

// 回傳目錄結尾紀錄在檔尾切片裡的位置。找不到就回傳 -1。
function findEocdOffset(tail) {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  for (let pos = tail.byteLength - 22; pos >= 0; pos -= 1) {
    if (view.getUint32(pos, true) !== SIG_EOCD) continue;
    const commentLen = view.getUint16(pos + 20, true);
    // 註解長度必須剛好對齊檔尾，避免檔尾註解裡剛好出現同簽章造成誤判。
    if (pos + 22 + commentLen === tail.byteLength) return pos;
  }
  return -1;
}

// 直接把 ZIP64 的大小和檔案位置填回傳入的 sizes 物件。
function parseZip64Extra(extraBytes, sizes) {
  const view = new DataView(extraBytes.buffer, extraBytes.byteOffset, extraBytes.byteLength);
  let p = 0;
  while (p + 4 <= extraBytes.byteLength) {
    const id = view.getUint16(p, true);
    const len = view.getUint16(p + 2, true);
    p += 4;
    if (p + len > extraBytes.byteLength) break;
    if (id === 0x0001) {
      let q = p;
      const end = p + len;
      // ZIP64 規範規定欄位順序固定，且只在對應 32 位元欄位為 0xffffffff 時才出現。
      if (sizes.uncompressedSize === MAX_U32 && q + 8 <= end) {
        sizes.uncompressedSize = Number(view.getBigUint64(q, true));
        q += 8;
      }
      if (sizes.compressedSize === MAX_U32 && q + 8 <= end) {
        sizes.compressedSize = Number(view.getBigUint64(q, true));
        q += 8;
      }
      if (sizes.localOffset === MAX_U32 && q + 8 <= end) {
        sizes.localOffset = Number(view.getBigUint64(q, true));
      }
      return;
    }
    p += len;
  }
}

/** 讀取 ZIP 中央目錄，回傳可讀取的 PNG 項目清單與略過統計。 */
export async function readZipDirectory(file, maxEntryBytes = MAX_ENTRY_BYTES) {
  if (!file || typeof file.size !== "number" || file.size < 22) {
    throw new ZipError("這不是有效的 ZIP 檔案，或檔案已損壞。", "corrupt");
  }

  // 目錄結尾紀錄固定占 22 個位元組，後面最多再接 65,535 個位元組的註解。
  const tailSize = Math.min(file.size, 65557);
  const tailStart = file.size - tailSize;
  const tail = await readSlice(file, tailStart, file.size);
  const eocdPos = findEocdOffset(tail);
  if (eocdPos < 0) {
    throw new ZipError("這不是有效的 ZIP 檔案，或檔案已損壞。", "corrupt");
  }

  const eocdView = new DataView(tail.buffer, tail.byteOffset + eocdPos, 22);
  const diskNum = eocdView.getUint16(4, true);
  const cdDisk = eocdView.getUint16(6, true);
  if (diskNum !== 0 || cdDisk !== 0) {
    throw new ZipError("不支援分割壓縮的 ZIP 檔案，請先解壓縮後再選取圖片。", "unsupported");
  }

  let totalEntries = eocdView.getUint16(10, true);
  let cdSize = eocdView.getUint32(12, true);
  let cdOffset = eocdView.getUint32(16, true);

  // 一般欄位填滿時，往前找 20 個位元組的定位紀錄，再依它指的位置讀 ZIP64 資料。
  if (totalEntries === MAX_U16 || cdSize === MAX_U32 || cdOffset === MAX_U32) {
    const eocdFileOffset = tailStart + eocdPos;
    if (eocdFileOffset < 20) {
      throw new ZipError("ZIP64 目錄資料不完整，檔案可能已損壞。", "corrupt");
    }
    const locBytes = await readSlice(file, eocdFileOffset - 20, eocdFileOffset);
    const locView = new DataView(locBytes.buffer, locBytes.byteOffset, locBytes.byteLength);
    if (locView.getUint32(0, true) !== SIG_ZIP64_LOCATOR) {
      throw new ZipError("ZIP64 定位資料損壞，無法讀取這個檔案。", "corrupt");
    }
    const eocd64Offset = Number(locView.getBigUint64(8, true));
    if (!Number.isSafeInteger(eocd64Offset) || eocd64Offset < 0 || eocd64Offset + 56 > file.size) {
      throw new ZipError("ZIP64 目錄位置超出檔案範圍，檔案可能已損壞。", "corrupt");
    }
    const eocd64Bytes = await readSlice(file, eocd64Offset, eocd64Offset + 56);
    const eocd64View = new DataView(eocd64Bytes.buffer, eocd64Bytes.byteOffset, eocd64Bytes.byteLength);
    if (eocd64View.getUint32(0, true) !== SIG_ZIP64_EOCD) {
      throw new ZipError("ZIP64 目錄標頭損壞，無法讀取這個檔案。", "corrupt");
    }
    totalEntries = Number(eocd64View.getBigUint64(32, true));
    cdSize = Number(eocd64View.getBigUint64(40, true));
    cdOffset = Number(eocd64View.getBigUint64(48, true));
  }

  if (
    !Number.isSafeInteger(cdOffset) ||
    !Number.isSafeInteger(cdSize) ||
    cdOffset < 0 ||
    cdSize < 0 ||
    cdSize > MAX_CD_BYTES ||
    cdOffset + cdSize > file.size
  ) {
    throw new ZipError("ZIP 檔案目錄損壞，無法讀取。", "corrupt");
  }

  const cdBytes = await readSlice(file, cdOffset, cdOffset + cdSize);
  const cdView = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);

  const entries = [];
  let skippedOversize = 0;
  let skippedUnsupported = 0;
  let cursor = 0;
  let parsed = 0;

  while (cursor < cdBytes.byteLength) {
    if (cursor + 46 > cdBytes.byteLength || cdView.getUint32(cursor, true) !== SIG_CENTRAL) {
      throw new ZipError("ZIP 檔案目錄損壞，無法讀取。", "corrupt");
    }
    const flags = cdView.getUint16(cursor + 8, true);
    const method = cdView.getUint16(cursor + 10, true);
    const sizes = {
      compressedSize: cdView.getUint32(cursor + 20, true),
      uncompressedSize: cdView.getUint32(cursor + 24, true),
      localOffset: cdView.getUint32(cursor + 42, true),
    };
    const nameLen = cdView.getUint16(cursor + 28, true);
    const extraLen = cdView.getUint16(cursor + 30, true);
    const commentLen = cdView.getUint16(cursor + 32, true);
    const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
    if (nextCursor > cdBytes.byteLength) {
      throw new ZipError("ZIP 檔案目錄項目截斷，檔案可能已損壞。", "corrupt");
    }

    const name = utf8.decode(cdBytes.subarray(cursor + 46, cursor + 46 + nameLen));
    if (extraLen > 0) {
      parseZip64Extra(cdBytes.subarray(cursor + 46 + nameLen, cursor + 46 + nameLen + extraLen), sizes);
    }
    // 先移到下一筆再篩選。就算略過這個檔案，核對目錄總筆數時也要算進去。
    cursor = nextCursor;
    parsed += 1;

    if (isSkippableZipPath(name)) continue;

    if ((flags & 0x0001) !== 0 || method === 99) {
      throw new ZipError("這個 ZIP 檔有加密，請先在電腦解壓縮後再選取圖片。", "encrypted");
    }
    if (sizes.uncompressedSize > maxEntryBytes || (method === 0 && sizes.compressedSize > maxEntryBytes)) {
      skippedOversize += 1;
      continue;
    }
    if (method !== 0 && method !== 8) {
      skippedUnsupported += 1;
      continue;
    }
    if (
      !Number.isSafeInteger(sizes.localOffset) ||
      sizes.localOffset < 0 ||
      sizes.localOffset + 30 > file.size
    ) {
      skippedUnsupported += 1;
      continue;
    }

    entries.push({
      name,
      method,
      compressedSize: sizes.compressedSize,
      uncompressedSize: sizes.uncompressedSize,
      localOffset: sizes.localOffset,
    });
  }

  // 筆數對不上代表目錄缺了一段，寧可提示也不要默默漏圖。舊式 ZIP 的筆數只有 16 位元。
  if (parsed % 65536 !== totalEntries % 65536) {
    throw new ZipError("ZIP 檔案目錄不完整，檔案可能已損壞。", "corrupt");
  }

  return { entries, totalEntries, skippedOversize, skippedUnsupported };
}

// ZIP 的方法 8 使用原始 DEFLATE 串流。逐段讀取才能在取消或超過上限時提早停止。
async function inflateRawWithLimit(blob, maxBytes, signal) {
  if (typeof DecompressionStream === "undefined") {
    throw new ZipError("瀏覽器不支援解壓縮此 ZIP 格式，請先解壓縮後再選取 PNG。", "unsupported");
  }
  const stream = blob.stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel();
        throw new ZipError("已取消讀取。", "aborted");
      }
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      // 解壓時同步檢查上限，防止標頭造假或超大單張圖塞爆記憶體。
      if (total > maxBytes) {
        await reader.cancel();
        throw new ZipError("單張圖片解壓後超過上限。", "oversize");
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof ZipError) throw err;
    throw new ZipError("圖片解壓縮失敗，檔案可能已損壞。", "corrupt");
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** 依目錄項目只切出單一 PNG 並解壓，不載入整個 ZIP。 */
export async function extractZipEntry(file, entry, maxBytes = MAX_ENTRY_BYTES, signal) {
  if (signal?.aborted) throw new ZipError("已取消讀取。", "aborted");

  const headerBytes = await readSlice(file, entry.localOffset, entry.localOffset + 30);
  if (headerBytes.byteLength < 30) {
    throw new ZipError("單筆檔案標頭不完整。", "corrupt");
  }
  const view = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  if (view.getUint32(0, true) !== SIG_LOCAL) {
    throw new ZipError("單筆檔案標頭簽章不符。", "corrupt");
  }

  // 目錄指向單筆檔頭。要跳過固定的 30 個位元組、檔名和額外欄位，才是圖片資料。
  const localNameLen = view.getUint16(26, true);
  const localExtraLen = view.getUint16(28, true);
  const dataStart = entry.localOffset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > file.size || dataStart > dataEnd) {
    throw new ZipError("單筆檔案資料超出檔案範圍。", "corrupt");
  }

  const slice = file.slice(dataStart, dataEnd);
  if (entry.method === 0) {
    if (entry.compressedSize > maxBytes) {
      throw new ZipError("單張圖片超過上限。", "oversize");
    }
    return new Uint8Array(await slice.arrayBuffer());
  }
  if (entry.method === 8) {
    const bytes = await inflateRawWithLimit(slice, maxBytes, signal);
    if (bytes.byteLength !== entry.uncompressedSize) {
      throw new ZipError("圖片解壓後大小不符，檔案可能已損壞。", "corrupt");
    }
    return bytes;
  }
  throw new ZipError("不支援的壓縮方式。", "unsupported");
}
