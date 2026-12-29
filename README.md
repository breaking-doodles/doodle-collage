# 亂入中塗鴉大拼貼

給展覽工作人員用的純靜態網頁小工具，把塗鴉牆後台「整場下載」的 ZIP（或多張 PNG）拼成一張大海報下載。所有檔案只在瀏覽器本機處理，不上傳到任何伺服器。

網址：https://breaking-doodles.github.io/doodle-collage/

## 怎麼用

1. 開啟網頁後，把整場下載的 `.zip` 檔（或多張透明底 `.png` 塗鴉）拖進選檔區或預覽區，或點「選擇 ZIP 或多張 PNG」。
   - 支援不壓縮（stored）、重新壓縮（deflate）與大型 ZIP64；會自動略過資料夾、`__MACOSX`、非 PNG、全透明空白圖與單張超過 20 MB 的檔案。
   - 讀取中會顯示進度並可按「取消」；重新選檔會自動停止舊的讀取工作。
2. 選擇海報尺寸（A3 直式 300 dpi、A3 橫式 300 dpi、社群直式 1080 × 1350、大螢幕 3840 × 2160）與底色（霧白、青、炭灰）。
3. 視需要修改標題與副標。副標在載入後會自動填入「共 N 張塗鴉」；一旦手動修改或清空，之後重新選檔也不會自動覆蓋。
4. 按「重新排列」可換一組隨機種子，調整塗鴉順序與些微旋轉、偏移；按「下載原尺寸 PNG」輸出完整解析度海報。若裝置記憶體不足，改選較小尺寸再試即可。

## 怎麼改

本工具是純 HTML / CSS / 原生 JavaScript（ES Modules），不需建置、沒有外部相依套件：

| 檔案 | 用途 |
|---|---|
| `index.html` | 頁面骨架與連結分享 meta 標籤（請保留 `<head>` 的 `og:*` 與 `twitter:card`） |
| `styles/tokens.css` | 品牌色票變數 |
| `styles/fonts.css` | 本機字體分檔設定（Sarasa Mono TC 700、GenSekiGothic TW 400 / 700） |
| `styles/tool.css` | 工具頁版面與響應式樣式 |
| `unzip.js` | 用 `File.slice` 串流讀 ZIP 目錄與單張 PNG（支援 stored / deflate / ZIP64） |
| `layout.js` | 海報尺寸與底色設定、去透明邊偵測、決定性亂數與拼貼排版純函式 |
| `poster.js` | Canvas 海報繪製（預覽縮小版與原尺寸輸出共用同一套座標） |
| `app.js` | 畫面操作、進度與取消控制、縮圖快取與下載流程 |
| `tests/*.test.mjs` | 頁面資源、ZIP 讀取與排版的自動化測試 |

- 要調整海報尺寸、底色或預設標題：改 `layout.js` 的 `POSTER_SIZES`、`POSTER_THEMES`、`DEFAULT_TITLE`。
- 要調整海報版面、標題字級或貼紙陰影：改 `poster.js` 與 `layout.js` 的 `computePosterZones` / `computeCollageLayout`。
- `assets/` 裡的品牌 SVG 由 `../doodle-brand/` 複製而來，不要直接編輯；若有更新請用 `npm run brand:check` 檢查。

## 本機預覽與檢查

需要 Node.js 20 以上（不需 `npm install`）：

```bash
# 啟動本機預覽（僅開放本機 127.0.0.1），開啟 http://127.0.0.1:4190/doodle-collage/
npm start

# 執行所有單元測試與靜態檢查
npm test

# 檢查品牌素材是否與 ../doodle-brand/ 一致
npm run brand:check
```

## 字體授權

網頁與海報繪製使用的字體皆置於 `fonts/`（離線自託管，不連外部 CDN）：

- **Sarasa Mono TC（等距更紗黑體）**：用於標題與英文標語，授權條款見 `fonts/LICENSE-Sarasa-OFL-1.1.txt`（SIL Open Font License 1.1）。
- **GenSekiGothic TW（源石黑體）**：用於內文與副標，授權條款見 `fonts/LICENSE-GenSeki-OFL-1.1.txt`（SIL Open Font License 1.1）。
