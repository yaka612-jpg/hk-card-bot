# 香港信用卡回贈小助手（Telegram Bot）

收錄全港 20 間銀行、73 張熱門信用卡，支援：
- **即用最抵 vs 需登記** 分層顯示
- **預先選擇付款方式**（感應式拍卡、Apple Pay、Google Pay、八達通、AlipayHK、雲閃付、WeChat Pay）
- **今日帶咩卡**（記錄已入電話／隨身實體卡，自動建議今日帶咩卡）
- **每日朝早 8:00（香港時間）自動更新優惠**（GitHub Actions + Bot 08:05 HKT 自動熱載入）

---

## 一、24/7 放上網自己行（推薦 Railway）

### 方案 A：Railway（唔會休眠＋永久保存你嘅卡組）
1. 去 [railway.app](https://railway.app) 用 GitHub 登入 → **New Project → Deploy from GitHub Repo** → 揀 `hk-card-bot`。
2. 喺 **Variables** 加入以下環境變數：
   - `TG_BOT_TOKEN`：你嘅 Telegram Bot Token
   - `DATABASE_PATH`：`/data/bot.sqlite`
   - `CARDS_JSON_URL`：`https://raw.githubusercontent.com/yaka612-jpg/hk-card-bot/main/data/hk_cards.json`
3. 喺服務入面加一個 **Volume**，Mount Path 填 `/data`（咁重啟都唔會洗走你嘅卡組同付款方式）。
4. 撳 **Deploy** 完成！

### 方案 B：Render（免費版）
1. 去 [render.com](https://render.com) 用 GitHub 登入 → **New → Blueprint** → 揀 `hk-card-bot`（會自動讀取 `render.yaml`）。
2. 填入 `TG_BOT_TOKEN` → **Apply**。
3. 留意 Render 免費版閒置 15 分鐘會休眠，可配合免費 [UptimeRobot](https://uptimerobot.com) 每 5 分鐘 ping 一次你嘅 Render URL。

---

## 二、每日朝早 8:00（HKT）自動更新優惠

GitHub Actions 已經設定好 `.github/workflows/daily-update.yml`：
- 每日 **香港時間 08:00**（UTC 00:00）自動執行 `node src/updatePromos.js`：
  1. 自動清理已過期嘅推廣優惠（`valid_until`）。
  2. 自動抓取香港信用卡資訊站最新文章。
  3. （可選）如喺 GitHub Repo 的 **Settings → Secrets and variables → Actions** 加入免費嘅 `GEMINI_API_KEY`，會自動用 Gemini AI 解析新優惠並驗證寫入 `data/hk_cards.json`。
  4. 自動跑 `npm test` 驗證無誤先 push 上 GitHub。
- Bot 每日 **香港時間 08:05** 會自動從 `CARDS_JSON_URL` 熱載入最新 `hk_cards.json`，唔使人手重啟。
