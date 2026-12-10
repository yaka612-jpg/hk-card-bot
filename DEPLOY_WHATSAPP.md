# 接駁官方 WhatsApp Business Cloud API 同部署指南

以下步驟會教你點樣將 `hk-card-bot` 接駁到 **Meta 官方 WhatsApp Business Cloud API**，並免費／低成本部署上雲端（以 **Render** 或 **Railway** 為例）。

---

## 第一步：建立 Meta 開發者 App（免費）

1. 去 [Meta for Developers](https://developers.facebook.com/) 登入你嘅 Facebook 帳號。
2. 撳 **My Apps → Create App**：
   - Use case 揀 **Other** → App type 揀 **Business**。
   - 填 App Name（例如 `HK Card Rebate Bot`），建立 App。
3. 入到 App Dashboard 後，搵 **WhatsApp** 並撳 **Set up**。
4. 喺左邊選單入 **WhatsApp → API Setup**：
   - 記低 **Temporary access token**（之後會填落 `WHATSAPP_ACCESS_TOKEN`）。
   - 記低 **Phone number ID**（之後會填落 `WHATSAPP_PHONE_NUMBER_ID`）。
   - 喺 **To** 嗰欄加入你自己嘅香港電話號碼（收一次驗證碼），咁測試期間就可以直接用自己部電話同機械人傾計！
5. 去左邊選單 **App settings → Basic**，複製 **App Secret**（填入 `WHATSAPP_APP_SECRET`，用嚟驗證 Webhook 真偽）。

---

## 第二步：部署程式上雲端（取得 HTTPS 網址）

Meta 規定 Webhook 必須係公開嘅 **HTTPS** 網址。以下兩個平台都支援直接由 GitHub 部署：

### 方法 A：Render（有免費方案，最快試玩）
1. 將 `hk-card-bot` 資料夾推上你自己嘅 GitHub repo。
2. 去 [Render](https://render.com/) 登入 → **New + → Web Service**（或直接 **Blueprint** 讀取 `render.yaml`）。
3. 揀你嘅 repo，Runtime 揀 **Docker**（專案已準備好 `Dockerfile`）。
4. 喺 **Environment Variables** 填入：
   - `WHATSAPP_VERIFY_TOKEN`：自己作一串密碼（例如 `hkcard2026secret`）
   - `WHATSAPP_ACCESS_TOKEN`：第一步複製嘅 Token
   - `WHATSAPP_PHONE_NUMBER_ID`：第一步複製嘅 Phone Number ID
   - `WHATSAPP_APP_SECRET`：第一步複製嘅 App Secret
5. 部署完成後會得到一個網址，例如：`https://hk-card-whatsapp-bot.onrender.com`。
6. 用瀏覽器打開 `https://你嘅網址/health`，見到 `"status": "ok"` 同 `"whatsapp_configured": true` 就代表成功！

> **注意**：Render 免費方案閒置 15 分鐘會休眠，而且重啟會清空本地 SQLite 檔；正式公開俾其他人用時，建議加一個 Persistent Disk（掛載喺 `/var/data`，並將 `DATABASE_PATH` 設為 `/var/data/bot.sqlite`），或者改用 Railway Volume / Turso / PostgreSQL。

### 方法 B：Railway（長期運行唔休眠，月費 US$5 起）
1. 去 [Railway](https://railway.app/) → **New Project → Deploy from GitHub repo**。
2. 佢會自動偵測 `Dockerfile` 並建置。
3. 喺 **Variables** 加入上述 4 個環境變數，再喺 **Settings → Networking → Generate Domain** 產生 HTTPS 網址。
4. 想永久保存用家卡組，喺 Service 入面 **Add Volume** 掛載到 `/data`，再設 `DATABASE_PATH=/data/bot.sqlite`。

---

## 第三步：喺 Meta 後台綁定 Webhook

1. 返去 Meta Developer 後台，左邊選單入 **WhatsApp → Configuration**。
2. 喺 **Webhook** 撳 **Edit**：
   - **Callback URL**：`https://你嘅雲端網址/webhook`
   - **Verify token**：填入你頭先設喺雲端嘅 `WHATSAPP_VERIFY_TOKEN`
   - 撳 **Verify and save**（見到綠色勾代表連線成功！）。
3. 喺下方 **Webhook fields** 撳 **Manage**，將 **`messages`** 嗰一欄 **Subscribe（開啟）**。

---

## 第四步：即刻喺 WhatsApp 試玩！

用你喺第一步登記咗嘅電話，喺 WhatsApp send 訊息去 Meta 測試號碼：
- 輸入 `你好` → 睇主選單
- 輸入 `銀行` → 睇全港 15 間銀行
- 輸入 `加卡 滙豐紅卡, 渣打smart, earnmore` → 儲存你嘅卡組
- 輸入 `百佳買 $400` 或 `去日本旅行碌 $5000` → 即時計算最抵信用卡＋推介
- 輸入 `推介` → 分析你銀包缺口並推介新卡

---

## 第五步：正式公開上線前必做（3 件事）

1. **換永久 Access Token**：測試期嘅 Token 24 小時會過期。去 Meta Business Settings → **Users → System Users** 建立一個系統用戶，賦予 WhatsApp 權限並產生 **Never-expiring Token**，更新落 `WHATSAPP_ACCESS_TOKEN`。
2. **綁定正式電話號碼**：準備一張**未註冊過個人 WhatsApp** 嘅香港電話卡（例如平價儲值卡），喺 **API Setup → Add phone number** 驗證綁定。
3. **填好你嘅推薦連結**：喺 `data/hk_cards.json` 將每張卡嘅 `referral_url` 換成你實際嘅推薦／聯盟連結。
