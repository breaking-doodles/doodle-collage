/**
 * 海報尺寸、底色、透明邊偵測、決定性亂數與拼貼排版純函式。
 * 不依賴 DOM，方便用 node:test 直接驗證各種張數與尺寸。
 * app.js 用這裡的設定處理匯入和預覽，poster.js 依算出的座標畫海報。
 */

export const DEFAULT_TITLE = "一群塗鴉正在接管展場";

const SNACK_BAG_ASPECT = 168 / 208;
const SNACK_BAG_SCALE = 1.3;

/** 標題去掉頭尾空白後剛好是「乖乖」時，觸發零食包彩蛋。 */
export function isSnackEasterEgg(title) {
  return typeof title === "string" && title.trim() === "乖乖";
}

/** 將零食包保持原始比例（168×208）置中放進星芒位置，略為放大讓外觀清楚可見。 */
export function computeSnackSlot(slot) {
  const height = slot.height * SNACK_BAG_SCALE;
  const width = height * SNACK_BAG_ASPECT;
  const cx = slot.x + slot.width / 2;
  const cy = slot.y + slot.height / 2;
  return {
    x: cx - width / 2,
    y: cy - height / 2,
    width,
    height,
  };
}

// iPhone 畫布上限為 16,777,216 像素，A3 用 250 dpi（300 dpi 會超過）。
export const POSTER_SIZES = [
  { id: "a3-portrait", label: "A3 直式", detail: "250 dpi · 2923 × 4134", width: 2923, height: 4134 },
  { id: "a3-landscape", label: "A3 橫式", detail: "250 dpi · 4134 × 2923", width: 4134, height: 2923 },
  { id: "social", label: "社群直式", detail: "1080 × 1350", width: 1080, height: 1350 },
  { id: "display", label: "大螢幕", detail: "3840 × 2160", width: 3840, height: 2160 },
];

export const POSTER_THEMES = {
  mist: {
    id: "mist",
    label: "霧白",
    background: "#f6f8f7",
    title: "#414141",
    subtitle: "#595959",
    footer: "#595959",
    wordmarkPlate: null,
    stickerFill: "#ffffff",
    stickerStroke: "#d3d8d7",
    stickerShadow: "rgba(65, 65, 65, 0.14)",
    guideStroke: "#a7a9aa",
  },
  teal: {
    id: "teal",
    label: "青",
    background: "#40c2c2",
    title: "#193938",
    subtitle: "#193938",
    footer: "#193938",
    // 青底與粉紅字標對比不足，依美術規範加霧白底板維持辨識度。
    wordmarkPlate: "#f6f8f7",
    stickerFill: "#ffffff",
    stickerStroke: "rgba(25, 57, 56, 0.16)",
    stickerShadow: "rgba(25, 57, 56, 0.18)",
    guideStroke: "rgba(25, 57, 56, 0.45)",
  },
  charcoal: {
    id: "charcoal",
    label: "炭灰",
    background: "#414141",
    title: "#f6f8f7",
    subtitle: "#d1e4e2",
    footer: "#d1e4e2",
    wordmarkPlate: "#f6f8f7",
    stickerFill: "#ffffff",
    stickerStroke: "rgba(255, 255, 255, 0.2)",
    stickerShadow: "rgba(0, 0, 0, 0.34)",
    guideStroke: "rgba(246, 248, 247, 0.4)",
  },
};

export function getPosterSize(id) {
  return POSTER_SIZES.find((item) => item.id === id) ?? POSTER_SIZES[0];
}

export function getPosterTheme(id) {
  return POSTER_THEMES[id] ?? POSTER_THEMES.mist;
}

/** Mulberry32：精簡且跨平台一致的 32 位元決定性亂數產生器。 */
export function createRng(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    // 32 位元無號整數除以 2 的 32 次方，結果會落在 0 到 1 之間，包含 0、不含 1。
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 產生與前一次不同的新種子，讓「重新排列」每次都會換版面。 */
export function nextSeed(current) {
  const base = (current >>> 0) || 1;
  const candidate = (Math.imul(base, 1664525) + 1013904223) >>> 0;
  return candidate === base ? ((base + 1) >>> 0) || 1 : candidate || 1;
}

// 只打亂圖片的索引，原本的縮圖陣列維持原順序。
export function shuffleIndices(count, rng) {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** 依總張數決定縮圖保存的最大邊長，確保千張塗鴉不會塞爆瀏覽器記憶體。 */
export function chooseStoredMaxEdge(totalCount) {
  if (totalCount <= 30) return 720;
  if (totalCount <= 120) return 480;
  if (totalCount <= 400) return 320;
  if (totalCount <= 1200) return 220;
  return 160;
}

/** 掃描 RGBA 緩衝區找出非透明內容的最小包圍框；全透明回傳 null。 */
export function findOpaqueBounds(rgba, width, height, alphaThreshold = 4) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      // 每個像素依序存紅、綠、藍和透明度。只看第 4 個值，忽略幾乎透明的雜點。
      if (rgba[rowOffset + x * 4 + 3] >= alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** 計算預覽用的縮小畫布尺寸，維持與原圖相同比例。 */
export function computePreviewSize(width, height, maxEdge = 1200) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

/** 依實際塗鴉長寬比取中位數，讓貼紙既統一大小又貼近這場塗鴉的形狀。 */
export function chooseCardAspect(aspects, fallback = 1.2) {
  const valid = (aspects || []).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (valid.length === 0) return fallback;
  const mid = Math.floor(valid.length / 2);
  const median = valid.length % 2 === 1 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
  return Math.min(1.35, Math.max(0.95, median));
}

/**
 * 切出海報的頂部標題區、中央拼貼區、底部裝飾區與角落貼紙位置。
 * 各區域邊界互斥，確保吉祥物、星芒與文字不會蓋到任何一張塗鴉。
 */
export function computePosterZones(width, height) {
  const minSide = Math.min(width, height);
  const landscape = width > height;
  const padX = Math.round(minSide * 0.045);
  const padTop = Math.round(height * (landscape ? 0.036 : 0.032));
  const padBottom = Math.round(height * (landscape ? 0.032 : 0.026));

  const headerHeight = Math.round(height * (landscape ? 0.175 : 0.145));
  const footerHeight = Math.round(height * (landscape ? 0.095 : 0.068));
  const bandGap = Math.round(minSide * 0.02);

  // 頂部兩側保留給 Bezier 貼紙與星芒，標題文字只排在中間安全寬度內。
  const headerCornerReserve = Math.round(Math.min(width * 0.18, headerHeight * 1.15));
  const header = {
    x: padX + headerCornerReserve,
    y: padTop,
    width: width - (padX + headerCornerReserve) * 2,
    height: headerHeight,
  };

  const gridY = padTop + headerHeight + bandGap;
  const footerY = height - padBottom - footerHeight;
  const grid = {
    x: padX,
    y: gridY,
    width: width - padX * 2,
    height: Math.max(1, footerY - bandGap - gridY),
  };

  const footerCornerReserve = Math.round(Math.min(width * 0.22, footerHeight * 2.4));
  const footer = {
    x: padX + footerCornerReserve,
    y: footerY,
    width: width - (padX + footerCornerReserve) * 2,
    height: footerHeight,
  };

  // 依各 SVG 原始比例計算裝飾位置：bezier 171×149、clipdrop 277×124、starburst 178×190。
  const bezierH = Math.min(headerHeight * 0.86, headerCornerReserve * 0.82);
  const bezierW = bezierH * (171 / 149);
  const topStarH = Math.min(headerHeight * 0.56, headerCornerReserve * 0.62);
  const topStarW = topStarH * (178 / 190);

  const clipdropH = Math.min(footerHeight * 0.92, (footerCornerReserve * 0.86) / (277 / 124));
  const clipdropW = clipdropH * (277 / 124);
  const bottomStarH = Math.min(footerHeight * 0.72, footerCornerReserve * 0.48);
  const bottomStarW = bottomStarH * (178 / 190);

  return {
    header,
    grid,
    footer,
    decorations: {
      bezier: {
        x: padX,
        y: padTop + (headerHeight - bezierH) / 2,
        width: bezierW,
        height: bezierH,
      },
      topStarburst: {
        x: width - padX - topStarW,
        y: padTop + (headerHeight - topStarH) * 0.35,
        width: topStarW,
        height: topStarH,
      },
      bottomStarburst: {
        x: padX,
        y: footerY + (footerHeight - bottomStarH) / 2,
        width: bottomStarW,
        height: bottomStarH,
      },
      clipdrop: {
        x: width - padX - clipdropW,
        y: footerY + (footerHeight - clipdropH) / 2,
        width: clipdropW,
        height: clipdropH,
      },
    },
  };
}

/**
 * 依張數與可用區域自動計算最飽滿的欄列數、統一貼紙尺寸與亂入偏移。
 * 保證每張都放得進區域內（含旋轉四角不超界）、最後一列置中、不互相大幅遮住。
 */
export function computeCollageLayout({ count, area, seed = 1, cardAspect = 1.2 }) {
  if (!count || count <= 0 || !area || area.width <= 0 || area.height <= 0) {
    return { cols: 0, rows: 0, cardWidth: 0, cardHeight: 0, items: [] };
  }

  const maxAngle = count === 1 ? 0.045 : 0.092;
  const gapRatio = count === 1 ? 0 : 0.085;
  const jitterRatio = count === 1 ? 0 : 0.032;

  const cosA = Math.cos(maxAngle);
  const sinA = Math.sin(maxAngle);
  // 以卡片高度 = 1 正規化計算旋轉後超出的外擴寬高，避免外圈貼紙轉角超出區域。
  const extraW = Math.max(0, cardAspect * cosA + sinA - cardAspect);
  const extraH = Math.max(0, cardAspect * sinA + cosA - 1);

  let best = null;
  for (let cols = 1; cols <= count; cols += 1) {
    const rows = Math.ceil(count / cols);
    const stepFactorX = cardAspect * (1 + gapRatio);
    const stepFactorY = 1 + gapRatio;

    // 整排只在外緣預留旋轉空間。左右都可能偏移，所以偏移量要算兩次。
    const spanW = cols * cardAspect + (cols - 1) * cardAspect * gapRatio + extraW + 2 * jitterRatio * stepFactorX;
    const spanH = rows + (rows - 1) * gapRatio + extraH + 2 * jitterRatio * stepFactorY;

    let cardHeight = Math.min(area.width / spanW, area.height / spanH);
    if (count === 1) cardHeight *= 0.84;
    const cardWidth = cardHeight * cardAspect;
    const lastRowCount = count - (rows - 1) * cols;

    let score = cardWidth * cardHeight;
    // 張數較多且列數 >= 3 時，略微避免最後一列只剩孤單 1 張造成頭重腳輕。
    if (rows >= 3 && lastRowCount === 1 && count > 7) {
      score *= 0.94;
    }

    if (!best || score > best.score) {
      best = { cols, rows, cardWidth, cardHeight, score };
    }
  }

  const { cols, rows, cardWidth, cardHeight } = best;
  const gapX = cardWidth * gapRatio;
  const gapY = cardHeight * gapRatio;
  const stepX = cardWidth + gapX;
  const stepY = cardHeight + gapY;

  const gridWidth = cols * cardWidth + (cols - 1) * gapX;
  const gridHeight = rows * cardHeight + (rows - 1) * gapY;
  const originX = area.x + (area.width - gridWidth) / 2;
  const originY = area.y + (area.height - gridHeight) / 2;

  // 洗牌、偏移和旋轉共用同一串亂數。改變取用順序，同一個種子也會排出不同結果。
  const rng = createRng(seed);
  const order = shuffleIndices(count, rng);
  const items = new Array(count);

  for (let i = 0; i < count; i += 1) {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const rowCount = row === rows - 1 ? count - row * cols : cols;
    // 這列少了幾格，就把空出的寬度平分到左右兩側。
    const rowOffsetX = ((cols - rowCount) * stepX) / 2;

    const dx = (rng() * 2 - 1) * jitterRatio * stepX;
    const dy = (rng() * 2 - 1) * jitterRatio * stepY;
    const angle = (rng() * 2 - 1) * maxAngle;

    items[i] = {
      orderIndex: order[i],
      row,
      col,
      cx: originX + rowOffsetX + col * stepX + cardWidth / 2 + dx,
      cy: originY + row * stepY + cardHeight / 2 + dy,
      width: cardWidth,
      height: cardHeight,
      angle,
    };
  }

  return { cols, rows, cardWidth, cardHeight, items };
}

/** 計算旋轉後貼紙的四個頂點座標，供測試驗證不超出海報範圍。 */
export function getStickerCorners(item) {
  const hw = item.width / 2;
  const hh = item.height / 2;
  const cos = Math.cos(item.angle);
  const sin = Math.sin(item.angle);
  const local = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  return local.map(([lx, ly]) => ({
    x: item.cx + lx * cos - ly * sin,
    y: item.cy + lx * sin + ly * cos,
  }));
}
