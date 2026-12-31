// 直接檢查 layout.js 算出的裁切範圍和貼紙座標，不用開瀏覽器執行 poster.js。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  POSTER_SIZES,
  chooseCardAspect,
  chooseStoredMaxEdge,
  computeCollageLayout,
  computePosterZones,
  computePreviewSize,
  computeSnackSlot,
  createRng,
  findOpaqueBounds,
  getStickerCorners,
  isSnackEasterEgg,
  nextSeed,
  shuffleIndices,
} from "../layout.js";

// 兩個區塊只碰到邊線時，仍算沒有重疊。
function rectsOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

test("亂數種子決定性：同種子一致、換種子會變動", () => {
  const r1 = createRng(42);
  const r2 = createRng(42);
  assert.deepEqual(
    Array.from({ length: 8 }, () => r1()),
    Array.from({ length: 8 }, () => r2()),
  );

  const s2 = nextSeed(42);
  assert.notEqual(s2, 42);
  assert.ok(s2 > 0);

  const perm = shuffleIndices(20, createRng(7));
  assert.equal(perm.length, 20);
  assert.deepEqual([...perm].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i));
});

test("findOpaqueBounds 正確裁掉透明邊並略過全透明空白圖", () => {
  const blank = new Uint8ClampedArray(6 * 4 * 4);
  assert.equal(findOpaqueBounds(blank, 6, 4), null);

  // 極低雜訊 alpha (< 4) 仍視為空白。
  blank[3] = 2;
  assert.equal(findOpaqueBounds(blank, 6, 4), null);

  const img = new Uint8ClampedArray(10 * 8 * 4);
  const setPixel = (x, y, a) => {
    img[(y * 10 + x) * 4 + 3] = a;
  };
  setPixel(2, 1, 255);
  setPixel(7, 5, 180);
  assert.deepEqual(findOpaqueBounds(img, 10, 8), { x: 2, y: 1, width: 6, height: 5 });
});

test("縮圖邊長與預覽尺寸計算合理", () => {
  assert.equal(chooseStoredMaxEdge(10), 720);
  assert.equal(chooseStoredMaxEdge(100), 480);
  assert.equal(chooseStoredMaxEdge(1000), 220);
  assert.equal(chooseStoredMaxEdge(2500), 160);

  const preview = computePreviewSize(2923, 4134, 1200);
  assert.equal(Math.max(preview.width, preview.height), 1200);
  assert.ok(Math.abs(preview.width / preview.height - 2923 / 4134) < 0.01);

  assert.equal(chooseCardAspect([]), 1.2);
  assert.equal(chooseCardAspect([3, 3, 3]), 1.35);
  assert.equal(chooseCardAspect([0.2, 0.3]), 0.95);
});

test("四種海報尺寸的標題區、拼貼區、底部區與角落裝飾彼此不重疊", () => {
  for (const size of POSTER_SIZES) {
    const zones = computePosterZones(size.width, size.height);
    const boxes = [
      zones.header,
      zones.grid,
      zones.footer,
      ...Object.values(zones.decorations),
    ];

    for (const box of boxes) {
      assert.ok(box.x >= 0 && box.y >= 0, `${size.id} 超出左上邊界`);
      assert.ok(box.x + box.width <= size.width + 0.5, `${size.id} 超出右邊界`);
      assert.ok(box.y + box.height <= size.height + 0.5, `${size.id} 超出下邊界`);
      assert.ok(box.width > 0 && box.height > 0, `${size.id} 寬高無效`);
    }

    assert.equal(rectsOverlap(zones.header, zones.grid), false, `${size.id} header/grid 重疊`);
    assert.equal(rectsOverlap(zones.grid, zones.footer), false, `${size.id} grid/footer 重疊`);

    for (const [name, deco] of Object.entries(zones.decorations)) {
      assert.equal(rectsOverlap(deco, zones.grid), false, `${size.id} ${name} 蓋到拼貼區`);
      assert.equal(rectsOverlap(deco, zones.header), false, `${size.id} ${name} 蓋到標題區`);
      assert.equal(rectsOverlap(deco, zones.footer), false, `${size.id} ${name} 蓋到頁尾文字`);
    }
  }
});

test("1、7、100、1000 張在四種尺寸都全部放進拼貼區、最後一列置中且不互相大幅遮住", () => {
  const counts = [1, 7, 100, 1000];

  for (const size of POSTER_SIZES) {
    const { grid } = computePosterZones(size.width, size.height);

    for (const count of counts) {
      const layout = computeCollageLayout({ count, area: grid, seed: 123, cardAspect: 1.2 });
      assert.equal(layout.items.length, count, `${size.id} count=${count}`);

      // 每張原始索引都必須恰好出現一次。
      const seen = new Set(layout.items.map((item) => item.orderIndex));
      assert.equal(seen.size, count);

      for (const item of layout.items) {
        assert.equal(item.width, layout.cardWidth);
        assert.equal(item.height, layout.cardHeight);

        // 旋轉後的四個頂點都不能超出拼貼區。
        for (const corner of getStickerCorners(item)) {
          assert.ok(
            corner.x >= grid.x - 0.5 && corner.x <= grid.x + grid.width + 0.5,
            `${size.id} count=${count} X 超界`,
          );
          assert.ok(
            corner.y >= grid.y - 0.5 && corner.y <= grid.y + grid.height + 0.5,
            `${size.id} count=${count} Y 超界`,
          );
        }
      }

      // 驗證最後一列置中（平均中心 X 落在拼貼區中央 ± 最大偏移內）。
      const lastRow = layout.rows - 1;
      const lastItems = layout.items.filter((item) => item.row === lastRow);
      const avgX = lastItems.reduce((sum, item) => sum + item.cx, 0) / lastItems.length;
      const gridCenterX = grid.x + grid.width / 2;
      // 這裡用卡片寬度的 1.1 倍估算欄距，再取 4% 當作置中誤差的容許值。
      const maxJitterX = layout.cardWidth * 1.1 * 0.04;
      assert.ok(
        Math.abs(avgX - gridCenterX) <= maxJitterX + 1,
        `${size.id} count=${count} 最後一列未置中`,
      );

      // 驗證相鄰貼紙中心距足夠大，不會互相大幅遮住。
      const minAllowedDist = Math.min(layout.cardWidth, layout.cardHeight) * 0.88;
      for (let i = 0; i < layout.items.length; i += 1) {
        const a = layout.items[i];
        // 只檢查同列右側與下一列鄰居（網格結構中其他格距離更遠）。
        for (const j of [i + 1, i + layout.cols - 1, i + layout.cols, i + layout.cols + 1]) {
          if (j <= i || j >= layout.items.length) continue;
          const b = layout.items[j];
          if (Math.abs(a.row - b.row) > 1) continue;
          const dist = Math.hypot(a.cx - b.cx, a.cy - b.cy);
          assert.ok(dist >= minAllowedDist, `${size.id} count=${count} 貼紙過近重疊`);
        }
      }
    }
  }
});

test("相同種子排版完全相同，不同種子排版不同", () => {
  const { grid } = computePosterZones(2923, 4134);
  const a = computeCollageLayout({ count: 25, area: grid, seed: 99 });
  const b = computeCollageLayout({ count: 25, area: grid, seed: 99 });
  const c = computeCollageLayout({ count: 25, area: grid, seed: nextSeed(99) });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.items, c.items);
});

test("每種海報尺寸都不超過 iPhone 畫布上限", () => {
  for (const { label, width, height } of POSTER_SIZES) assert.ok(width * height <= 16_777_216, label);
});

test("乖乖彩蛋只在標題去掉頭尾空白後剛好是「乖乖」時觸發", () => {
  assert.equal(isSnackEasterEgg("乖乖"), true);
  assert.equal(isSnackEasterEgg("  乖乖  "), true);
  assert.equal(isSnackEasterEgg("\t\u3000乖乖\n"), true);

  assert.equal(isSnackEasterEgg(""), false);
  assert.equal(isSnackEasterEgg("   "), false);
  assert.equal(isSnackEasterEgg("一群塗鴉正在接管展場"), false);
  assert.equal(isSnackEasterEgg("乖乖塗鴉"), false);
  assert.equal(isSnackEasterEgg("乖 乖"), false);
  assert.equal(isSnackEasterEgg(null), false);
  assert.equal(isSnackEasterEgg(undefined), false);
});

test("四種海報尺寸的零食包都保持比例、置中於星芒位置，且不超界或蓋到其他元素", () => {
  const snackAspect = 168 / 208;

  for (const size of POSTER_SIZES) {
    const zones = computePosterZones(size.width, size.height);
    const { bezier, clipdrop, topStarburst, bottomStarburst } = zones.decorations;
    const topSnack = computeSnackSlot(topStarburst);
    const bottomSnack = computeSnackSlot(bottomStarburst);

    for (const [name, star, snack] of [
      ["topSnack", topStarburst, topSnack],
      ["bottomSnack", bottomStarburst, bottomSnack],
    ]) {
      // 保持 168×208 原始比例，並比原本星芒略大。
      assert.ok(Math.abs(snack.width / snack.height - snackAspect) < 1e-9, `${size.id} ${name} 比例跑掉`);
      assert.ok(snack.height > star.height, `${size.id} ${name} 應比原本星芒大一些`);

      // 中心點對齊原本星芒中心。
      const starCx = star.x + star.width / 2;
      const starCy = star.y + star.height / 2;
      const snackCx = snack.x + snack.width / 2;
      const snackCy = snack.y + snack.height / 2;
      assert.ok(Math.abs(snackCx - starCx) < 1e-9, `${size.id} ${name} 水平未置中`);
      assert.ok(Math.abs(snackCy - starCy) < 1e-9, `${size.id} ${name} 垂直未置中`);

      // 不超出海報邊界。
      assert.ok(snack.x >= 0 && snack.y >= 0, `${size.id} ${name} 超出左上邊界`);
      assert.ok(snack.x + snack.width <= size.width, `${size.id} ${name} 超出右邊界`);
      assert.ok(snack.y + snack.height <= size.height, `${size.id} ${name} 超出下邊界`);

      // 不蓋到拼貼區、文字區與兩隻吉祥物。
      assert.equal(rectsOverlap(snack, zones.grid), false, `${size.id} ${name} 蓋到拼貼區`);
      assert.equal(rectsOverlap(snack, zones.header), false, `${size.id} ${name} 蓋到標題區`);
      assert.equal(rectsOverlap(snack, zones.footer), false, `${size.id} ${name} 蓋到頁尾文字`);
      assert.equal(rectsOverlap(snack, bezier), false, `${size.id} ${name} 蓋到 bezier`);
      assert.equal(rectsOverlap(snack, clipdrop), false, `${size.id} ${name} 蓋到 clipdrop`);
    }

    assert.equal(rectsOverlap(topSnack, bottomSnack), false, `${size.id} 兩個零食包重疊`);
  }
});
