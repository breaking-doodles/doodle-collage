/** 塗鴉大拼貼的畫面操作：選檔、串流解壓、去透明邊與縮圖、預覽與原尺寸 PNG 下載。 */
// app.js 串接 index.html 的操作介面、unzip.js 的讀檔流程，以及 layout.js 和 poster.js 的排版與繪圖。
import {
  DEFAULT_TITLE,
  POSTER_SIZES,
  POSTER_THEMES,
  chooseStoredMaxEdge,
  computePreviewSize,
  findOpaqueBounds,
  getPosterSize,
  getPosterTheme,
  nextSeed,
} from "./layout.js";
import { drawPoster } from "./poster.js";
import { MAX_ENTRY_BYTES, ZipError, extractZipEntry, readZipDirectory } from "./unzip.js";

const $ = (id) => document.getElementById(id);

const fileInput = $("file-input");
const pickFilesBtn = $("pick-files");
const stagePickBtn = $("stage-pick-files");
const dropzone = $("dropzone");
const previewDrop = $("preview-drop");
const emptyWall = $("empty-wall");
const posterWall = $("poster-wall");
const emptySpecEl = $("empty-spec");
const doodleCountEl = $("doodle-count");
const skipNoteEl = $("skip-note");
const previewSizeLabelEl = $("preview-size-label");
const progressBox = $("progress-box");
const progressText = $("progress-text");
const progressBar = $("progress-bar");
const cancelBtn = $("cancel-load");
const statusEl = $("load-status");
const errorEl = $("error");
const sizeChoicesEl = $("size-choices");
const themeChoicesEl = $("theme-choices");
const titleInput = $("title");
const subtitleInput = $("subtitle");
const shuffleBtn = $("shuffle");
const downloadBtn = $("download");
const downloadLabel = $("download-label");
const previewCanvas = $("preview-canvas");
const previewMeta = $("preview-meta");

const MAX_SCAN_EDGE = 1024;
const PREVIEW_MAX_EDGE = 1200;
const MAX_PIXELS = 40_000_000;
const SVG_NS = "http://www.w3.org/2000/svg";

let doodles = [];
let sizeId = POSTER_SIZES[0].id;
let themeId = "mist";
let seed = 1;
let subtitleEdited = false;
// 取消時會換掉批次編號。即使舊圖片稍後才解碼完成，也能認出它屬於上一批。
let loadToken = 0;
let loadController = null;
let isLoading = false;
let isExporting = false;
const BUSY_MESSAGE = "正在產生海報，完成後再選檔。";
let renderTurn = 0;

// 關閉後就不能再畫這批縮圖。匯出期間要等繪圖完成才能換檔。
function releaseDoodles(list) {
  for (const item of list) {
    if (item && item.bitmap && typeof item.bitmap.close === "function") {
      item.bitmap.close();
    }
  }
}

function updateControls() {
  const hasDoodles = doodles.length > 0;
  previewDrop.classList.toggle("has-doodles", hasDoodles);
  posterWall.setAttribute("aria-busy", String(isLoading || isExporting));
  emptyWall.hidden = hasDoodles;
  posterWall.hidden = !hasDoodles;
  if (hasDoodles) {
    doodleCountEl.textContent = doodles.length.toLocaleString("zh-TW");
  }

  shuffleBtn.disabled = !hasDoodles || isLoading || isExporting;
  pickFilesBtn.disabled = isExporting;
  stagePickBtn.disabled = isExporting;
  downloadBtn.disabled = !hasDoodles || isLoading || isExporting;
  downloadLabel.textContent = isExporting ? "正在產生原尺寸 PNG…" : "下載原尺寸 PNG";
}

function updateSpecText() {
  const size = getPosterSize(sizeId);
  const theme = getPosterTheme(themeId);
  const dpiNote = size.detail.includes("250 dpi") ? "（250 dpi）" : "";
  emptySpecEl.textContent = `${size.label} · ${size.width} × ${size.height} · ${theme.label}底`;
  previewSizeLabelEl.textContent = `${size.label} · ${theme.label}底`;
  previewMeta.textContent = `下載輸出 ${size.width} × ${size.height} px 原尺寸 PNG${dpiNote}，預覽為縮小版。`;
}

function setProgress(visible, current = 0, total = 1, label = "") {
  progressBox.hidden = !visible;
  if (!visible) return;
  progressBar.max = Math.max(1, total);
  progressBar.value = Math.min(current, Math.max(1, total));
  progressText.textContent = label || `正在讀取塗鴉 ${current} / ${total} 張…`;
}

function formatSkipList({ blank, corrupt, oversize, unsupported }) {
  const parts = [];
  if (blank > 0) parts.push(`空白圖 ${blank} 張`);
  if (corrupt > 0) parts.push(`損壞圖 ${corrupt} 張`);
  if (oversize > 0) parts.push(`檔案或尺寸太大 ${oversize} 張`);
  if (unsupported > 0) parts.push(`不支援格式 ${unsupported} 張`);
  return parts.join("、");
}

function formatSkipSummary(skipped) {
  const detail = formatSkipList(skipped);
  return detail ? `（略過 ${detail}）` : "";
}

/** 依四種海報比例建立 2px 線條的紙張與螢幕圖示。 */
function createSizeIcon(id) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "size-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const add = (tag, attrs) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  };

  if (id === "a3-portrait") {
    add("rect", { x: "6.5", y: "2", width: "11", height: "20", rx: "1.5" });
    add("line", { x1: "9.5", y1: "6", x2: "14.5", y2: "6" });
  } else if (id === "a3-landscape") {
    add("rect", { x: "2", y: "6.5", width: "20", height: "11", rx: "1.5" });
    add("line", { x1: "6", y1: "10", x2: "18", y2: "10" });
  } else if (id === "social") {
    add("rect", { x: "4.5", y: "3.5", width: "15", height: "17", rx: "2" });
    add("rect", { x: "7.5", y: "7", width: "9", height: "7.5", rx: "0.8" });
  } else {
    add("rect", { x: "2", y: "4.5", width: "20", height: "12", rx: "1.5" });
    add("line", { x1: "12", y1: "16.5", x2: "12", y2: "20" });
    add("line", { x1: "8", y1: "20", x2: "16", y2: "20" });
  }

  return svg;
}

/** 裁掉透明邊並縮小為 ImageBitmap，整個載入流程共用兩張暫存畫布以控管記憶體。 */
async function decodeAndTrim(blob, maxEdge, scratchCanvas, scratchCtx, tileCanvas, tileCtx) {
  let source;
  try {
    // 檔案很小的 PNG 也可能展開成上億像素，先看檔頭寫的寬高再決定要不要解碼。
    const head = new DataView(await blob.slice(0, 24).arrayBuffer());
    if (head.getUint32(16) * head.getUint32(20) > MAX_PIXELS) return { status: "toobig" };
    source = await createImageBitmap(blob);
  } catch {
    return { status: "corrupt" };
  }

  try {
    if (source.width <= 0 || source.height <= 0) return { status: "corrupt" };

    // 若使用者放入超大 PNG，先縮到合理尺寸再掃描透明邊，避免 getImageData 過慢。
    const scanScale = Math.min(1, MAX_SCAN_EDGE / Math.max(source.width, source.height));
    const scanW = Math.max(1, Math.round(source.width * scanScale));
    const scanH = Math.max(1, Math.round(source.height * scanScale));
    if (scratchCanvas.width !== scanW || scratchCanvas.height !== scanH) {
      scratchCanvas.width = scanW;
      scratchCanvas.height = scanH;
    } else {
      scratchCtx.clearRect(0, 0, scanW, scanH);
    }
    scratchCtx.drawImage(source, 0, 0, scanW, scanH);

    const imageData = scratchCtx.getImageData(0, 0, scanW, scanH);
    const bounds = findOpaqueBounds(imageData.data, scanW, scanH);
    if (!bounds) return { status: "blank" };

    // 邊界是用縮小的掃描圖量的，裁切時要換回原圖座標。
    const srcX = Math.max(0, Math.floor(bounds.x / scanScale));
    const srcY = Math.max(0, Math.floor(bounds.y / scanScale));
    const cropW = Math.min(source.width - srcX, Math.max(1, Math.ceil(bounds.width / scanScale)));
    const cropH = Math.min(source.height - srcY, Math.max(1, Math.ceil(bounds.height / scanScale)));

    const storeScale = Math.min(1, maxEdge / Math.max(cropW, cropH));
    const dstW = Math.max(1, Math.round(cropW * storeScale));
    const dstH = Math.max(1, Math.round(cropH * storeScale));
    if (tileCanvas.width !== dstW || tileCanvas.height !== dstH) {
      tileCanvas.width = dstW;
      tileCanvas.height = dstH;
    } else {
      tileCtx.clearRect(0, 0, dstW, dstH);
    }
    tileCtx.imageSmoothingEnabled = true;
    tileCtx.imageSmoothingQuality = "high";
    tileCtx.drawImage(source, srcX, srcY, cropW, cropH, 0, 0, dstW, dstH);

    const bitmap = await createImageBitmap(tileCanvas);
    return { status: "ok", doodle: { bitmap, width: dstW, height: dstH } };
  } catch {
    return { status: "corrupt" };
  } finally {
    source.close();
  }
}

// 暫停讀圖，讓瀏覽器有機會更新進度或處理取消按鈕。
function yieldFrame() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function cancelActiveLoad() {
  loadToken += 1;
  if (loadController) {
    loadController.abort();
    loadController = null;
  }
  isLoading = false;
  setProgress(false);
  updateControls();
}

// 混選時只讀第一個 ZIP。整批都沒有 ZIP 時，才逐張處理選到的 PNG。
async function loadFromFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;
  if (isExporting) {
    errorEl.textContent = BUSY_MESSAGE;
    return;
  }

  const zipFile = files.find((f) => /\.zip$/i.test(f.name) || f.type === "application/zip");
  const pngFiles = zipFile
    ? []
    : files.filter((f) => /\.png$/i.test(f.name) || f.type === "image/png");

  if (!zipFile && pngFiles.length === 0) {
    errorEl.textContent = "請選擇一個 .zip 檔，或多張 .png 塗鴉檔。";
    return;
  }

  cancelActiveLoad();
  const token = ++loadToken;
  const controller = new AbortController();
  loadController = controller;
  isLoading = true;
  errorEl.textContent = "";
  statusEl.textContent = "";
  updateControls();

  const skipped = { blank: 0, corrupt: 0, oversize: 0, unsupported: 0 };
  let itemsSource = [];

  try {
    if (zipFile) {
      setProgress(true, 0, 1, "正在讀取 ZIP 目錄…");
      const dir = await readZipDirectory(zipFile, MAX_ENTRY_BYTES);
      if (token !== loadToken || controller.signal.aborted) return;
      skipped.oversize += dir.skippedOversize;
      skipped.unsupported += dir.skippedUnsupported;
      itemsSource = dir.entries.map((entry) => ({ kind: "zip", file: zipFile, entry }));
    } else {
      for (const file of pngFiles) {
        if (file.size > MAX_ENTRY_BYTES) {
          skipped.oversize += 1;
        } else {
          itemsSource.push({ kind: "png", file });
        }
      }
    }
  } catch (err) {
    if (token !== loadToken) return;
    isLoading = false;
    loadController = null;
    setProgress(false);
    updateControls();
    errorEl.textContent = err instanceof ZipError ? err.message : "檔案讀取失敗，請確認檔案未損壞。";
    return;
  }

  if (itemsSource.length === 0) {
    isLoading = false;
    loadController = null;
    setProgress(false);
    updateControls();
    const skipNote = formatSkipSummary(skipped);
    errorEl.textContent = `沒有找到可拼貼的 PNG 圖片${skipNote}。`;
    return;
  }

  // 新檔案目錄確認可讀後才釋放舊縮圖，避免新舊兩批同時佔用大量記憶體。
  releaseDoodles(doodles);
  doodles = [];
  skipNoteEl.hidden = true;
  skipNoteEl.textContent = "";
  if (!subtitleEdited) subtitleInput.value = "";
  updateControls();

  const total = itemsSource.length;
  const maxEdge = chooseStoredMaxEdge(total);
  const loaded = [];

  const scratchCanvas = document.createElement("canvas");
  const scratchCtx = scratchCanvas.getContext("2d", { willReadFrequently: true });
  const tileCanvas = document.createElement("canvas");
  const tileCtx = tileCanvas.getContext("2d");

  let lastYield = performance.now();
  setProgress(true, 0, total, `正在讀取塗鴉 0 / ${total} 張…`);

  try {
    for (let i = 0; i < total; i += 1) {
      if (token !== loadToken || controller.signal.aborted) {
        releaseDoodles(loaded);
        return;
      }

      const task = itemsSource[i];
      let blob = null;

      if (task.kind === "zip") {
        try {
          const bytes = await extractZipEntry(task.file, task.entry, MAX_ENTRY_BYTES, controller.signal);
          blob = new Blob([bytes], { type: "image/png" });
        } catch (err) {
          if (err instanceof ZipError && err.code === "aborted") {
            releaseDoodles(loaded);
            return;
          }
          if (err instanceof ZipError && err.code === "oversize") {
            skipped.oversize += 1;
          } else if (err instanceof ZipError && err.code === "unsupported") {
            skipped.unsupported += 1;
          } else {
            skipped.corrupt += 1;
          }
        }
      } else {
        blob = task.file;
      }

      if (blob) {
        const result = await decodeAndTrim(blob, maxEdge, scratchCanvas, scratchCtx, tileCanvas, tileCtx);
        // 解碼期間可能已取消。剛產生的縮圖還沒放進 loaded，要另外釋放。
        if (token !== loadToken || controller.signal.aborted) {
          if (result.status === "ok") result.doodle.bitmap.close();
          releaseDoodles(loaded);
          return;
        }
        if (result.status === "ok") {
          loaded.push(result.doodle);
        } else if (result.status === "blank") {
          skipped.blank += 1;
        } else if (result.status === "toobig") {
          skipped.oversize += 1;
        } else {
          skipped.corrupt += 1;
        }
      }

      const doneCount = i + 1;
      const now = performance.now();
      if (doneCount === total || now - lastYield >= 24) {
        setProgress(true, doneCount, total, `正在讀取塗鴉 ${doneCount} / ${total} 張…`);
        await yieldFrame();
        lastYield = performance.now();
      }
    }
  } finally {
    scratchCanvas.width = 0;
    scratchCanvas.height = 0;
    tileCanvas.width = 0;
    tileCanvas.height = 0;
  }

  if (token !== loadToken || controller.signal.aborted) {
    releaseDoodles(loaded);
    return;
  }

  doodles = loaded;
  isLoading = false;
  loadController = null;
  setProgress(false);

  const skipDetail = formatSkipList(skipped);
  const skipNote = formatSkipSummary(skipped);
  if (doodles.length === 0) {
    errorEl.textContent = `沒有可用的塗鴉圖片${skipNote}。`;
    statusEl.textContent = "";
    skipNoteEl.hidden = true;
    skipNoteEl.textContent = "";
  } else {
    statusEl.textContent = `已載入 ${doodles.length} 張塗鴉${skipNote}`;
    skipNoteEl.hidden = !skipDetail;
    skipNoteEl.textContent = skipDetail ? `略過：${skipDetail}` : "";
    if (!subtitleEdited) {
      subtitleInput.value = `共 ${doodles.length} 張塗鴉`;
    }
  }

  updateControls();
  renderPreview();
}

async function renderPreview() {
  const mine = ++renderTurn;
  const size = getPosterSize(sizeId);
  const preview = computePreviewSize(size.width, size.height, PREVIEW_MAX_EDGE);
  updateSpecText();

  if (doodles.length === 0) {
    previewCanvas.setAttribute("aria-label", `塗鴉大拼貼預覽：尚未載入塗鴉，${size.label}`);
    return;
  }

  try {
    // 畫在暫存畫布再複製上來，連續調整設定時不會閃爍或被舊結果覆蓋。
    const buffer = document.createElement("canvas");
    const result = await drawPoster(buffer, {
      doodles,
      sizeId,
      themeId,
      title: titleInput.value,
      subtitle: subtitleInput.value,
      seed,
      scale: preview.scale,
      isCurrent: () => mine === renderTurn,
    });
    if (!result || mine !== renderTurn) return;

    previewCanvas.width = buffer.width;
    previewCanvas.height = buffer.height;
    previewCanvas.getContext("2d").drawImage(buffer, 0, 0);
    buffer.width = 0;
    buffer.height = 0;

    const titleText = titleInput.value.trim() || DEFAULT_TITLE;
    previewCanvas.setAttribute(
      "aria-label",
      `塗鴉大拼貼預覽：${titleText}，共 ${doodles.length} 張塗鴉，${size.label}`,
    );
  } catch {
    if (mine === renderTurn) {
      errorEl.textContent = "海報素材載入失敗，請重新整理再試。";
    }
  }
}

async function exportFullPng() {
  if (isExporting || isLoading || doodles.length === 0) return;

  isExporting = true;
  errorEl.textContent = "";
  updateControls();

  // 先讓瀏覽器重繪停用中的按鈕狀態，再開始原尺寸繪圖。
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

  const size = getPosterSize(sizeId);
  const exportCanvas = document.createElement("canvas");

  try {
    await drawPoster(exportCanvas, {
      doodles,
      sizeId,
      themeId,
      title: titleInput.value,
      subtitle: subtitleInput.value,
      seed,
      scale: 1,
    });

    const blob = await new Promise((resolve) => exportCanvas.toBlob(resolve, "image/png"));
    if (!blob) {
      throw new Error("blob-null");
    }

    const safeSize = size.label.replace(/\s+/g, "");
    const filename = `亂入中塗鴉大拼貼-${safeSize}-${doodles.length}張.png`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    // 先讓瀏覽器開始下載，稍後再釋放這個暫時網址。
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch {
    errorEl.textContent = "產生原尺寸 PNG 失敗，可能是裝置記憶體不足，請改選小一點的尺寸再試。";
  } finally {
    exportCanvas.width = 0;
    exportCanvas.height = 0;
    isExporting = false;
    if (errorEl.textContent === BUSY_MESSAGE) errorEl.textContent = "";
    updateControls();
  }
}

function buildChoiceButtons() {
  for (const size of POSTER_SIZES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "kit-option size-option";
    btn.dataset.sizeId = size.id;
    btn.setAttribute("aria-pressed", String(size.id === sizeId));
    btn.title = size.detail;

    const label = document.createElement("span");
    label.textContent = size.label;
    btn.append(createSizeIcon(size.id), label);

    btn.addEventListener("click", () => {
      if (sizeId === size.id) return;
      sizeId = size.id;
      for (const el of sizeChoicesEl.querySelectorAll("button")) {
        el.setAttribute("aria-pressed", String(el.dataset.sizeId === sizeId));
      }
      renderPreview();
    });
    sizeChoicesEl.append(btn);
  }

  for (const theme of Object.values(POSTER_THEMES)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "kit-option";
    btn.dataset.themeId = theme.id;
    btn.setAttribute("aria-pressed", String(theme.id === themeId));

    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.dataset.theme = theme.id;
    swatch.setAttribute("aria-hidden", "true");

    btn.append(swatch, document.createTextNode(theme.label));
    btn.addEventListener("click", () => {
      if (themeId === theme.id) return;
      themeId = theme.id;
      for (const el of themeChoicesEl.querySelectorAll("button")) {
        el.setAttribute("aria-pressed", String(el.dataset.themeId === themeId));
      }
      renderPreview();
    });
    themeChoicesEl.append(btn);
  }
}

function bindDropTarget(target) {
  // 拖過子元素也會觸發進出事件。等計數歸零才收起提示，避免閃爍。
  let depth = 0;
  target.addEventListener("dragenter", (event) => {
    event.preventDefault();
    depth += 1;
    target.classList.add("is-dragover");
  });
  target.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });
  target.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) target.classList.remove("is-dragover");
  });
  target.addEventListener("drop", (event) => {
    event.preventDefault();
    depth = 0;
    target.classList.remove("is-dragover");
    if (event.dataTransfer?.files?.length) {
      loadFromFiles(event.dataTransfer.files);
    }
  });
}

function openFilePicker() {
  // 清空 value 讓使用者重新選同一個檔案時也能觸發 change。
  fileInput.value = "";
  fileInput.click();
}

pickFilesBtn.addEventListener("click", openFilePicker);
stagePickBtn.addEventListener("click", openFilePicker);

fileInput.addEventListener("change", () => {
  if (fileInput.files?.length) {
    loadFromFiles(fileInput.files);
  }
});

cancelBtn.addEventListener("click", () => {
  if (!isLoading) return;
  cancelActiveLoad();
  statusEl.textContent = "已取消讀取。";
  renderPreview();
});

titleInput.addEventListener("input", renderPreview);

subtitleInput.addEventListener("input", () => {
  // 手動清空也算編輯，之後換檔要保留空白。
  subtitleEdited = true;
  renderPreview();
});

shuffleBtn.addEventListener("click", () => {
  if (doodles.length === 0) return;
  seed = nextSeed(seed);
  renderPreview();
});

$("poster-form").addEventListener("submit", (event) => {
  event.preventDefault();
  exportFullPng();
});

window.addEventListener("pagehide", (event) => {
  if (event.persisted) return; // 按上一頁回來時還要用。
  releaseDoodles(doodles);
  doodles = [];
});

bindDropTarget(dropzone);
bindDropTarget(previewDrop);
buildChoiceButtons();
updateControls();
renderPreview();
