# 國旅副駕 v1

開車國旅用的 PWA（可以加到 iPhone 主畫面的網頁 App）。資料只存在手機瀏覽器，沒有後端。

## 功能

| 分頁 | 做什麼 | 資料來源 |
|---|---|---|
| 收藏 | 收藏的店依「離中心點的距離」排序，一鍵導航、看營業時間；可標「室內」 | 你自己加／Google Takeout 匯入 |
| 停車 | 中心點半徑內的停車場與即時剩餘車位，有空位的排前面 | 交通部 TDX |
| 天氣 | 未來 12 小時逐時降雨機率；會下雨時列出附近的「室內」收藏當雨天備案 | Open-Meteo（免金鑰） |
| 回家 | 到家的直線距離、Google 地圖導航回家（含即時路況）、1968 國道路況 | Google 地圖、高公局 |

**中心點**：頂端下拉選單可以切成「我的位置」或任何一間收藏的店。出發前把中心切到目的地，就能先看那邊的停車場和天氣。

## 部署到 GitHub Pages（約 5 分鐘）

PWA 需要 https 才能定位，GitHub Pages 免費又有 https：

1. 在 GitHub 開一個新的 repo，例如 `guoluu-fujia`（可以設成 Public；裡面沒有任何個人資料）。
2. 把這個資料夾的檔案全部推上去（`index.html` 要在根目錄）。
3. repo → Settings → Pages → Source 選 `main` 分支、`/ (root)` → Save。
4. 一兩分鐘後打開 `https://<你的帳號>.github.io/guoluu-fujia/`。
5. iPhone 用 **Safari** 打開 → 分享 → 「加入主畫面」。

用 Claude Code 的話，直接說「幫我把這個資料夾推到新的 GitHub repo 並開啟 Pages」即可。

## TDX 金鑰（停車用）

1. 到 https://tdx.transportdata.tw/ 註冊會員（免費）。
2. 會員中心 → 資料服務 → API 金鑰 → 建立，拿到 Client Id / Client Secret。
3. App → 設定 → 貼上 → 儲存。

沒填金鑰也能試，但匿名查詢每天次數很少。金鑰只存在手機的 localStorage。

## 加收藏的三種方式

- **完整 Google 地圖網址**（網址裡有 `@緯度,經度` 或 `!3d…!4d…`）。iPhone 分享出來的 `maps.app.goo.gl` 短網址讀不到座標，要先在 Safari 打開、再複製網址列。
- **用名稱搜尋**（OpenStreetMap）：景點、老街通常找得到，小吃店常常找不到。
- **到現場用目前位置**：最準。
- **Google Takeout 匯入**：takeout.google.com → 只勾「地圖（你的地點）」→ 解壓後選 `已儲存的地點.json`（英文介面叫 `Saved Places.json`）。注意：自訂清單（想去的地點等）匯出的是沒有座標的 CSV，v1 還不支援。

## 已知限制 / 待驗證

- **TDX 與 Open-Meteo 的跨網域呼叫（CORS）尚未在真機測過**。如果停車頁顯示「連不上停車資料」，就要加一個小代理（例如 Cloudflare Worker）轉發 TDX 請求。
- 停車場所屬縣市用「離中心最近的 3 個縣市」來猜，在縣市交界之外的大縣（例如南投山區）可能漏掉。
- 不是每個停車場都有即時車位；沒有的會顯示「沒有即時資料」。
- 「看營業時間」只是幫你打開 Google 地圖，App 本身不判斷店休。

## 下一版候選

- 票夾：訂房確認、門票截圖存在手機（IndexedDB），沒網路也打得開。
- iOS 捷徑：在 Google 地圖按分享 → 直接把店加進收藏（解決短網址問題）。
- 店休檢查：接 Google Places API，出發前一次檢查所有目的地今天有沒有開。
- 收假回程建議：用高公局歷史旅行時間，提醒幾點前出發比較不塞。

## 檔案

```
index.html            畫面與樣式
app.js                全部邏輯
sw.js                 Service Worker（只快取 App 本身，API 不快取）
manifest.webmanifest  PWA 設定
icon-*.png            App 圖示
```
