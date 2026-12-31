/**
 * 海報繪製（預覽與原尺寸 PNG 共用同一套座標與版面）。
 * app.js 傳入縮圖和設定，這裡用 layout.js 算出每個元素的位置。
 */
import {
  chooseCardAspect,
  computeCollageLayout,
  computePosterZones,
  computeSnackSlot,
  getPosterSize,
  getPosterTheme,
  isSnackEasterEgg,
} from "./layout.js";

const HEADING_FONT = '"Sarasa Mono TC", "Microsoft JhengHei", sans-serif';
const BODY_FONT = '"GenSekiGothic TW", "Microsoft JhengHei", sans-serif';
const FOOTER_TEXT = "亂入中 Breaking Doodles · SKETCH. COLLIDE. CREATE.";
const EMPTY_HINT = "拖放塗鴉 ZIP 或多張 PNG 到這裡，就能預覽海報";

const ASSET_FILES = {
  wordmark: "logo/wordmark-zh.svg",
  bezier: "mascots/bezier-sticker.svg",
  clipdrop: "mascots/clipdrop-sticker.svg",
  starburst: "shapes/starburst.svg",
};
const SNACK_BAG_FILE = "mascots/snack-bag.svg";

const imageCache = new Map();

// 快取載入中的 Promise，連續重畫時可以共用。失敗就移除，下次才能重試。
function loadImage(src) {
  if (!imageCache.has(src)) {
    imageCache.set(
      src,
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => {
          imageCache.delete(src);
          reject(new Error(`素材載入失敗：${src}`));
        };
        img.src = src;
      }),
    );
  }
  return imageCache.get(src);
}

async function loadBrandAssets(assetsBase = "assets/") {
  const entries = Object.entries(ASSET_FILES);
  const loaded = await Promise.all(entries.map(([, file]) => loadImage(`${assetsBase}${file}`)));
  return Object.fromEntries(entries.map(([key], i) => [key, loaded[i]]));
}

/** 畫字前依實際文字觸發對應分檔字體下載，避免罕見字退回系統字。 */
async function ensureFonts(title, subtitle, hasDoodles) {
  if (!document.fonts || typeof document.fonts.load !== "function") return;
  const headingChars = `${title || "亂"}${FOOTER_TEXT}`;
  const bodyChars = `${subtitle || "亂"}${hasDoodles ? "" : EMPTY_HINT}`;
  await Promise.allSettled([
    document.fonts.load(`700 64px ${HEADING_FONT}`, headingChars),
    document.fonts.load(`700 36px ${BODY_FONT}`, bodyChars),
    document.fonts.load(`400 32px ${BODY_FONT}`, bodyChars),
  ]);
}

// 試到文字放得下或達到最小字級為止。畫布會保留最後試出的字型設定。
function fitFontSize(ctx, text, { weight, family, maxSize, minSize, maxWidth }) {
  let size = maxSize;
  ctx.font = `${weight} ${size}px ${family}`;
  while (size > minSize && ctx.measureText(text).width > maxWidth) {
    size = Math.max(minSize, Math.floor(size * 0.94));
    ctx.font = `${weight} ${size}px ${family}`;
  }
  return size;
}

function drawCenteredText(ctx, text, x, centerY, maxWidth) {
  // 畫字用的是基線座標。用「國」量出基線上下的高度差，把文字移到垂直中央。
  const box = ctx.measureText("國");
  const baselineOffset = (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
  ctx.fillText(text, x, centerY + baselineOffset, maxWidth);
}

function drawSticker(ctx, item, doodle, theme, fastShadow) {
  const hw = item.width / 2;
  const hh = item.height / 2;
  const minCard = Math.min(item.width, item.height);
  const radius = Math.min(64, Math.max(6, minCard * 0.11));
  const strokeWidth = Math.min(5, Math.max(1.2, minCard * 0.014));
  const shadowOffY = Math.min(14, Math.max(2, minCard * 0.024));

  ctx.save();
  // 先把原點移到貼紙中心，再繞中心旋轉。最後還原畫布，下一張才不會跟著轉。
  ctx.translate(item.cx, item.cy);
  ctx.rotate(item.angle);

  if (fastShadow) {
    // 超過數百張時以純位移底影取代高斯模糊，避免匯出大圖時畫布卡住。
    ctx.fillStyle = theme.stickerShadow;
    ctx.beginPath();
    ctx.roundRect(-hw + shadowOffY * 0.4, -hh + shadowOffY, item.width, item.height, radius);
    ctx.fill();
  } else {
    ctx.shadowColor = theme.stickerShadow;
    ctx.shadowBlur = Math.min(30, Math.max(4, minCard * 0.06));
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = shadowOffY;
  }

  ctx.fillStyle = theme.stickerFill;
  ctx.beginPath();
  ctx.roundRect(-hw, -hh, item.width, item.height, radius);
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.strokeStyle = theme.stickerStroke;
  ctx.lineWidth = strokeWidth;
  ctx.stroke();

  const innerPad = Math.max(2, minCard * 0.085);
  const availW = Math.max(1, item.width - innerPad * 2);
  const availH = Math.max(1, item.height - innerPad * 2);
  const scale = Math.min(availW / doodle.width, availH / doodle.height);
  const drawW = doodle.width * scale;
  const drawH = doodle.height * scale;

  ctx.drawImage(doodle.bitmap, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

function drawHeader(ctx, header, { title, subtitle, theme, wordmark }) {
  const centerX = header.x + header.width / 2;
  const hasTitle = Boolean(title);
  const hasSubtitle = Boolean(subtitle);

  const wmAspect = wordmark.naturalWidth > 0 ? wordmark.naturalWidth / wordmark.naturalHeight : 413 / 151;
  const maxWmH = header.height * (hasTitle ? 0.25 : 0.42);
  const maxWmW = header.width * 0.42;
  const wmH = Math.min(maxWmH, maxWmW / wmAspect);
  const wmW = wmH * wmAspect;

  const wmY = hasTitle
    ? header.y + header.height * (hasSubtitle ? 0.04 : 0.12)
    : header.y + (header.height - wmH) / 2;

  if (theme.wordmarkPlate) {
    const platePadX = wmH * 0.34;
    const platePadY = wmH * 0.16;
    ctx.save();
    ctx.fillStyle = theme.wordmarkPlate;
    ctx.beginPath();
    ctx.roundRect(
      centerX - wmW / 2 - platePadX,
      wmY - platePadY,
      wmW + platePadX * 2,
      wmH + platePadY * 2,
      999,
    );
    ctx.fill();
    ctx.restore();
  }
  ctx.drawImage(wordmark, centerX - wmW / 2, wmY, wmW, wmH);

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  if (hasTitle) {
    const titleY = header.y + header.height * (hasSubtitle ? 0.61 : 0.72);
    fitFontSize(ctx, title, {
      weight: 700,
      family: HEADING_FONT,
      maxSize: Math.round(header.height * 0.26),
      minSize: Math.max(16, Math.round(header.height * 0.11)),
      maxWidth: header.width,
    });
    ctx.fillStyle = theme.title;
    drawCenteredText(ctx, title, centerX, titleY, header.width);
  }

  if (hasSubtitle) {
    const subY = header.y + header.height * (hasTitle ? 0.89 : 0.78);
    fitFontSize(ctx, subtitle, {
      weight: 700,
      family: BODY_FONT,
      maxSize: Math.round(header.height * 0.135),
      minSize: Math.max(14, Math.round(header.height * 0.075)),
      maxWidth: header.width,
    });
    ctx.fillStyle = theme.subtitle;
    drawCenteredText(ctx, subtitle, centerX, subY, header.width);
  }
}

function drawEmptyGuide(ctx, grid, theme, minSide) {
  const radius = Math.round(minSide * 0.025);
  const dash = Math.round(minSide * 0.012);
  ctx.save();
  ctx.strokeStyle = theme.guideStroke;
  ctx.lineWidth = Math.max(2, Math.round(minSide * 0.003));
  ctx.setLineDash([dash, dash]);
  ctx.beginPath();
  ctx.roundRect(grid.x, grid.y, grid.width, grid.height, radius);
  ctx.stroke();
  ctx.setLineDash([]);

  const textWidth = grid.width * 0.82;
  fitFontSize(ctx, EMPTY_HINT, {
    weight: 400,
    family: BODY_FONT,
    maxSize: Math.round(minSide * 0.032),
    minSize: 18,
    maxWidth: textWidth,
  });
  ctx.fillStyle = theme.subtitle;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  drawCenteredText(ctx, EMPTY_HINT, grid.x + grid.width / 2, grid.y + grid.height / 2, textWidth);
  ctx.restore();
}

function drawFooter(ctx, footer, theme) {
  ctx.save();
  fitFontSize(ctx, FOOTER_TEXT, {
    weight: 700,
    family: HEADING_FONT,
    maxSize: Math.round(footer.height * 0.28),
    minSize: 12,
    maxWidth: footer.width,
  });
  ctx.fillStyle = theme.footer;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  drawCenteredText(ctx, FOOTER_TEXT, footer.x + footer.width / 2, footer.y + footer.height / 2, footer.width);
  ctx.restore();
}

/**
 * 繪製海報到指定 canvas。
 * scale < 1 時用來畫預覽，scale = 1 時畫原尺寸輸出，兩者共用同一套邏輯座標。
 * 等素材時若預覽已過期，會回傳 null。成功時回傳原尺寸寬高和張數。
 */
export async function drawPoster(
  canvas,
  {
    doodles = [],
    sizeId = "a3-portrait",
    themeId = "mist",
    title = "",
    subtitle = "",
    seed = 1,
    scale = 1,
    assetsBase = "assets/",
    isCurrent = () => true,
  },
) {
  const size = getPosterSize(sizeId);
  const theme = getPosterTheme(themeId);
  const cleanTitle = title.trim();
  const cleanSubtitle = subtitle.trim();
  // 零食包只在觸發彩蛋時載入；載入失敗就回傳 null，後面照常畫星芒。
  const snackPromise = isSnackEasterEgg(cleanTitle)
    ? loadImage(`${assetsBase}${SNACK_BAG_FILE}`).catch(() => null)
    : null;

  const [assets, snackBag] = await Promise.all([
    loadBrandAssets(assetsBase),
    snackPromise,
    ensureFonts(cleanTitle, cleanSubtitle, doodles.length > 0),
  ]);
  if (!isCurrent()) return null;

  const pixelWidth = Math.max(1, Math.round(size.width * scale));
  const pixelHeight = Math.max(1, Math.round(size.height * scale));
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("無法建立繪圖環境，可能是裝置記憶體不足。");
  }

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, size.width, size.height);

  const zones = computePosterZones(size.width, size.height);
  const { bezier, clipdrop, topStarburst, bottomStarburst } = zones.decorations;

  ctx.drawImage(assets.bezier, bezier.x, bezier.y, bezier.width, bezier.height);
  if (snackBag) {
    const topSnack = computeSnackSlot(topStarburst);
    const bottomSnack = computeSnackSlot(bottomStarburst);
    ctx.drawImage(snackBag, topSnack.x, topSnack.y, topSnack.width, topSnack.height);
    ctx.drawImage(snackBag, bottomSnack.x, bottomSnack.y, bottomSnack.width, bottomSnack.height);
  } else {
    ctx.drawImage(assets.starburst, topStarburst.x, topStarburst.y, topStarburst.width, topStarburst.height);
    ctx.drawImage(assets.starburst, bottomStarburst.x, bottomStarburst.y, bottomStarburst.width, bottomStarburst.height);
  }
  ctx.drawImage(assets.clipdrop, clipdrop.x, clipdrop.y, clipdrop.width, clipdrop.height);

  drawHeader(ctx, zones.header, {
    title: cleanTitle,
    subtitle: cleanSubtitle,
    theme,
    wordmark: assets.wordmark,
  });

  if (doodles.length === 0) {
    drawEmptyGuide(ctx, zones.grid, theme, Math.min(size.width, size.height));
  } else {
    const cardAspect = chooseCardAspect(doodles.map((d) => d.width / d.height));
    const layout = computeCollageLayout({
      count: doodles.length,
      area: zones.grid,
      seed,
      cardAspect,
    });
    const fastShadow = layout.items.length > 250;
    for (const item of layout.items) {
      drawSticker(ctx, item, doodles[item.orderIndex], theme, fastShadow);
    }
  }

  drawFooter(ctx, zones.footer, theme);
  return { width: size.width, height: size.height, count: doodles.length };
}
