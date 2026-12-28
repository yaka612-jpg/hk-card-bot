# 香港信用卡回贈同優惠吸流小助手（Telegram + WhatsApp Bot）

輸入一筆日常消費（例如 `壽司郎 $600`），即刻計出你手頭邊張卡回贈最高；同時自動掃描全港最新信用卡優惠，一鍵審批出 Post 吸引新客入 Bot。

- **消費即計最抵**：涵蓋 20 間銀行、73 張香港信用卡，分開「即用最抵」同「需登記」，自動配對 Apple Pay、八達通、AlipayHK 等付款方式。
- **自動掃描＋精簡優惠吸流**：每 6 小時掃描香港信用卡優惠來源，濃縮成 3 行重點推俾管理員預覽；撳「✅ 一鍵發佈」即同步出公開 Telegram Channel、上架 Bot「🔥 最新優惠」，並生成 Threads / IG / WhatsApp 即貼短文案。
- **推薦連結變現追蹤**：支援 `/setlink` 換入你嘅申請連結，所有優惠 Post 同試算結果附帶引流按鈕，用 `/stats` 即睇引流同點擊人數。

### 輸出例子（Channel Post ＋ Threads 短文案）

```text
🔥 【恒生信用卡 x 7-Eleven】$71 換特別版匹克球拍＋enJoy 3X 積分
💰 著數：$71 換購球拍 · enJoy 卡綁定 yuu 享 3X 積分
📝 重點：簽滿 $200 · 需綁定 yuu（至 2027-01-17）
👉 撳掣 1 秒入 Bot 試算「7-Eleven $100」邊張卡最抵
```

**費用**：程式完全免費開源；用 Render 免費版可 \$0 試跑，或用 Railway（約 US\$5/月）24 小時穩定運行兼永久保存資料。

### 快速上手

```bash
# 1. 本地測試同即時試跑優惠雷達
npm test
npm run update:promos

# 2. 啟動 Bot（填入 TG_BOT_TOKEN 後）
TG_BOT_TOKEN=你嘅Token npm start
```

上線後喺 Telegram 對住個 Bot 打：
1. `/myid` — 查看你嘅管理員 Chat ID（可填入 `ADMIN_CHAT_ID`）。
2. `/setchannel @你嘅公開頻道` — 綁定公開 Telegram Channel（記得先加 Bot 做頻道管理員）。
3. `/scan` — 即時掃描全港最新優惠並收預覽卡，撳 **「✅ 一鍵發佈」** 即可出街＋一撳複製 Threads / IG / WhatsApp 短文案！
