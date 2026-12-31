// 檢查 poster.js 繪製乖乖彩蛋時的按需載入、預覽與輸出一致、以及載入失敗回退星芒。
import { test } from "node:test";
import assert from "node:assert/strict";
import { computePosterZones, computeSnackSlot } from "../layout.js";
import { drawPoster } from "../poster.js";

function createFakeCanvas() {
  const draws = [];
  const ctx = {
    imageSmoothingEnabled: false,
    imageSmoothingQuality: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    setTransform() {},
    fillRect() {},
    save() {},
    restore() {},
    beginPath() {},
    roundRect() {},
    fill() {},
    stroke() {},
    setLineDash() {},
    translate() {},
    rotate() {},
    measureText: () => ({ width: 100, actualBoundingBoxAscent: 20, actualBoundingBoxDescent: 4 }),
    fillText() {},
    drawImage(img, x, y, width, height) {
      draws.push({ src: img.src, x, y, width, height });
    },
  };
  return {
    width: 0,
    height: 0,
    getContext: () => ctx,
    draws,
  };
}

async function withMockBrowser(shouldFail, run) {
  const requested = [];
  const prevImage = globalThis.Image;
  const prevDocument = globalThis.document;

  globalThis.document = {};
  globalThis.Image = class FakeImage {
    constructor() {
      this.naturalWidth = 168;
      this.naturalHeight = 208;
    }
    set src(value) {
      this._src = value;
      requested.push(value);
      queueMicrotask(() => {
        if (shouldFail(value)) {
          this.onerror?.(new Error("mock load error"));
        } else {
          this.onload?.();
        }
      });
    }
    get src() {
      return this._src;
    }
  };

  try {
    return await run(requested);
  } finally {
    globalThis.Image = prevImage;
    globalThis.document = prevDocument;
  }
}

test("沒觸發彩蛋時不載入零食包，照常畫星芒", async () => {
  await withMockBrowser(
    () => false,
    async (requested) => {
      const canvas = createFakeCanvas();
      await drawPoster(canvas, {
        sizeId: "a3-portrait",
        title: "一群塗鴉正在接管展場",
        assetsBase: "test-normal/",
      });

      assert.equal(requested.some((src) => src.includes("snack-bag.svg")), false);
      const stars = canvas.draws.filter((d) => d.src.endsWith("shapes/starburst.svg"));
      assert.equal(stars.length, 2);
      const zones = computePosterZones(2923, 4134);
      assert.deepEqual(
        stars.map(({ x, y, width, height }) => ({ x, y, width, height })),
        [zones.decorations.topStarburst, zones.decorations.bottomStarburst],
      );
    },
  );
});

test("標題為「乖乖」時載入零食包並取代兩個星芒，預覽與原尺寸座標一致", async () => {
  await withMockBrowser(
    () => false,
    async (requested) => {
      const previewCanvas = createFakeCanvas();
      const exportCanvas = createFakeCanvas();

      await drawPoster(previewCanvas, {
        sizeId: "social",
        title: "  乖乖  ",
        scale: 0.5,
        assetsBase: "test-egg/",
      });
      await drawPoster(exportCanvas, {
        sizeId: "social",
        title: "乖乖",
        scale: 1,
        assetsBase: "test-egg/",
      });

      assert.equal(requested.filter((src) => src.endsWith("mascots/snack-bag.svg")).length, 1);

      const zones = computePosterZones(1080, 1350);
      const expected = [
        computeSnackSlot(zones.decorations.topStarburst),
        computeSnackSlot(zones.decorations.bottomStarburst),
      ];

      for (const canvas of [previewCanvas, exportCanvas]) {
        assert.equal(canvas.draws.some((d) => d.src.endsWith("shapes/starburst.svg")), false);
        const snacks = canvas.draws.filter((d) => d.src.endsWith("mascots/snack-bag.svg"));
        assert.deepEqual(
          snacks.map(({ x, y, width, height }) => ({ x, y, width, height })),
          expected,
        );
      }
    },
  );
});

test("零食包載入失敗時照常畫星芒，且不影響之後重試", async () => {
  let failSnack = true;

  await withMockBrowser(
    (src) => failSnack && src.endsWith("mascots/snack-bag.svg"),
    async () => {
      const fallbackCanvas = createFakeCanvas();
      await drawPoster(fallbackCanvas, {
        sizeId: "display",
        title: "乖乖",
        assetsBase: "test-fallback/",
      });

      const stars = fallbackCanvas.draws.filter((d) => d.src.endsWith("shapes/starburst.svg"));
      assert.equal(stars.length, 2);
      assert.equal(fallbackCanvas.draws.some((d) => d.src.endsWith("mascots/snack-bag.svg")), false);

      // 之後恢復可載入時，能重新載入並畫出零食包。
      failSnack = false;
      const retryCanvas = createFakeCanvas();
      await drawPoster(retryCanvas, {
        sizeId: "display",
        title: "乖乖",
        assetsBase: "test-fallback/",
      });

      assert.equal(retryCanvas.draws.filter((d) => d.src.endsWith("mascots/snack-bag.svg")).length, 2);
    },
  );
});
