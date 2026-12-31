<p align="center">
  <img src="assets/logo/logo-mark.svg" alt="亂入中 Breaking Doodles" width="84" />
</p>

<h1 align="center">亂入中 Breaking Doodles｜塗鴉大拼貼</h1>

<p align="center">
  給工作人員在展後整理成果，把整場塗鴉拼成一張大海報。<br />
  拖進 ZIP 就能拼，<strong>檔案不會上傳</strong>。
</p>

<p align="center">
  <img alt="A3 250 dpi" src="https://img.shields.io/badge/Poster-A3_250_dpi-40c2c2?style=flat-square" />
  <img alt="Vanilla JS" src="https://img.shields.io/badge/Frontend-ES_Modules-40c2c2?style=flat-square&logo=javascript&logoColor=white" />
  <img alt="No build" src="https://img.shields.io/badge/Build-not_needed-e35097?style=flat-square" />
  <img alt="GitHub Pages" src="https://img.shields.io/badge/GitHub_Pages-auto_deploy-2088FF?style=flat-square&logo=githubactions&logoColor=white" />
</p>

<p align="center">
  <a href="https://breaking-doodles.github.io/doodle-collage/"><strong>開啟塗鴉大拼貼</strong></a>　·　
  <a href="#能做什麼">能做什麼</a>　·　
  <a href="#快速開始">快速開始</a>　·　
  <a href="#專案結構">專案結構</a>　·　
  <a href="#維護">維護</a>
</p>

![塗鴉大拼貼](docs/images/page.jpg)

| A3 橫式，6 張 | 大螢幕，975 張 |
|:---:|:---:|
| <img src="docs/images/landscape.jpg" alt="6 張塗鴉的 A3 橫式海報" width="420" /> | <img src="docs/images/screen.jpg" alt="975 張塗鴉的大螢幕海報" width="420" /> |

<p align="center"><sub>舊版介面示意，使用測試塗鴉</sub></p>

---

## 能做什麼

| | 功能 | 說明 |
|---|---|---|
| 📦 | **讀取 ZIP** | 直接用塗鴉牆後台的整場下載，也能選多張 PNG；拖到青色策展牆即可匯入，手機可在頁面上方直接選檔 |
| 🧩 | **自動排版** | 依張數算欄列，每張都放進去，不裁切 |
| 🔀 | **重新排列** | 換一種順序和角度 |
| 📐 | **四種尺寸** | A3 直式、A3 橫式（250 dpi，iPhone 也能下載）、社群直式 1080 × 1350、大螢幕 3840 × 2160，附紙張比例圖示 |
| 🎨 | **三種底色** | 霧白、青、炭灰 |
| ✏️ | **改標題** | 副標會自動填入張數，改過後就不再自動更新 |
| 🟢 | **乖乖彩蛋** | 海報標題只填「乖乖」（前後有空白也算）時，海報上的兩個星芒裝飾會換成綠色零食包 |
| 🟢 | **404 彩蛋** | 在 404 頁點中間的「0」，它會變成乖乖，再被兩隻吉祥物吃掉。再點一次復原 |

> [!IMPORTANT]
> 空白、損壞、檔案超過 20 MB 或尺寸太大的圖會略過，並顯示略過幾張。下載失敗通常是記憶體不足，請改選小一點的尺寸。

## 運作方式

```mermaid
flowchart LR
  A[塗鴉牆後台<br/>整場下載] -->|ZIP| B[逐張讀取]
  B --> C[裁掉透明邊並縮小]
  C --> D[自動排版]
  D --> E[下載海報 PNG]
```

---

## 快速開始

線上版直接開 https://breaking-doodles.github.io/doodle-collage/ 。要在自己電腦上改，需要 **Node.js 20 以上**，不用安裝套件。

```powershell
npm start    # 本機預覽，開啟 http://127.0.0.1:4190/doodle-collage/
npm test     # 執行檢查
```

---

## 專案結構

有 ★ 的是最常改的檔案。

```text
doodle-collage/
├── layout.js            # ★ 尺寸、底色、預設標題與排版
├── poster.js            # ★ 海報繪製
├── unzip.js             # 讀取 ZIP
├── app.js               # 選檔、進度、預覽與下載
├── year.js              # 頁尾年份自動顯示今年，從 doodle-brand 複製
├── index.html           # 頁面，含連結分享用的 meta 標籤
├── 404.html             # 找不到頁面
├── styles/              # 樣式；色票在 tokens.css，字體在 fonts.css，共用元件在 kit.css，本頁版面在 tool.css
├── assets/              # 從 doodle-brand 複製的素材，不要直接改
├── fonts/               # 字型與授權
├── tests/               # 自動檢查
├── tools/preview.mjs    # 本機預覽
└── docs/SPEC.md         # 規格
```


---

## 維護

> [!WARNING]
> 合併到 `main` 會直接更新線上。請先開分支，再發 Pull Request。

- 上線前執行 `npm run brand:check`，確認素材和 `doodle-brand` 一致（兩個專案要放在同一層）。不一致時 GitHub 不會部署。
- 每天 09:27 GitHub 會自動同步素材並上線。404 範本有變時要手動改。
- 開發規則在 [`AGENTS.md`](AGENTS.md)。

## 授權

字型 Sarasa Mono TC 與 GenSekiGothic TW 採 SIL Open Font License 1.1，授權檔在 `fonts/`。
