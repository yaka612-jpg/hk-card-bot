import crypto from "node:crypto";
import { PAYMENT_METHODS, ALL_PAYMENT_METHOD_KEYS } from "./rebateEngine.js";

const processedMessageIds = new Set();
const MAX_PROCESSED_IDS = 2000;

function markProcessed(msgId) {
  if (!msgId) return true;
  if (processedMessageIds.has(msgId)) return false;
  processedMessageIds.add(msgId);
  if (processedMessageIds.size > MAX_PROCESSED_IDS) {
    const oldest = processedMessageIds.values().next().value;
    processedMessageIds.delete(oldest);
  }
  return true;
}

function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) return true;
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected =
    "sha256=" +
    crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const sigBuf = Buffer.from(signatureHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1e6) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function clip(str, max) {
  const s = String(str || "").trim();
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + "…";
}

function extractIncoming(msg) {
  if (msg.type === "text" && msg.text?.body) {
    return { kind: "text", text: msg.text.body, actionId: null };
  }
  if (msg.type === "interactive") {
    const btn = msg.interactive?.button_reply;
    if (btn) {
      return { kind: "interactive", text: btn.title || "", actionId: btn.id || null };
    }
    const list = msg.interactive?.list_reply;
    if (list) {
      return { kind: "interactive", text: list.title || "", actionId: list.id || null };
    }
  }
  return { kind: "other", text: "", actionId: null };
}

async function callWhatsAppApi(payload, token, phoneNumberId) {
  if (!token || !phoneNumberId) {
    console.log(`[WhatsApp DRY-RUN]:\n${JSON.stringify(payload, null, 2)}\n`);
    return;
  }
  const url = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      ...payload,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    console.error("Failed to send WhatsApp message:", res.status, errText);
  }
}

async function sendWhatsAppText(to, bodyText, token, phoneNumberId) {
  await callWhatsAppApi(
    {
      to,
      type: "text",
      text: { body: clip(bodyText, 4000), preview_url: false },
    },
    token,
    phoneNumberId
  );
}

async function sendWhatsAppButtons(to, bodyText, buttons, token, phoneNumberId) {
  // Meta limit: max 3 buttons, title <= 20 chars, body <= 1024 chars
  if (String(bodyText || "").length > 1000) {
    await sendWhatsAppText(to, bodyText, token, phoneNumberId);
    await callWhatsAppApi(
      {
        to,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: "👇 快捷操作：" },
          action: {
            buttons: buttons.slice(0, 3).map((b) => ({
              type: "reply",
              reply: { id: b.id, title: clip(b.title, 20) },
            })),
          },
        },
      },
      token,
      phoneNumberId
    );
    return;
  }

  await callWhatsAppApi(
    {
      to,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: bodyText },
        action: {
          buttons: buttons.slice(0, 3).map((b) => ({
            type: "reply",
            reply: { id: b.id, title: clip(b.title, 20) },
          })),
        },
      },
    },
    token,
    phoneNumberId
  );
}

async function sendWhatsAppList(to, bodyText, buttonLabel, sectionTitle, rows, token, phoneNumberId) {
  // Meta limit: max 10 rows total, row title <= 24 chars, description <= 72 chars
  await callWhatsAppApi(
    {
      to,
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: clip(bodyText, 1000) },
        action: {
          button: clip(buttonLabel, 20),
          sections: [
            {
              title: clip(sectionTitle, 24),
              rows: rows.slice(0, 10).map((r) => ({
                id: r.id,
                title: clip(r.title, 24),
                ...(r.description ? { description: clip(r.description, 72) } : {}),
              })),
            },
          ],
        },
      },
    },
    token,
    phoneNumberId
  );
}

export function buildWhatsAppBankListRows(catalogue, db, userId, page = 0) {
  const banks = catalogue.listBanks();
  const ownedSet = new Set(db.getUserCardIds(userId));
  const pageSize = 9; // leave 1 slot for Next/Prev pagination (max 10 rows total)
  const totalPages = Math.max(1, Math.ceil(banks.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const start = safePage * pageSize;
  const slice = banks.slice(start, start + pageSize);

  const rows = slice.map((b, i) => {
    const bankIdx = start + i;
    const bankCards = catalogue.getCardsByBank(b.en);
    const ownedCount = bankCards.filter((c) => ownedSet.has(c.id)).length;
    return {
      id: `wa:bank:${bankIdx}:0`,
      title: `${b.zh} (${b.en})`,
      description: ownedCount > 0 ? `已持有 ${ownedCount} / ${b.count} 張卡` : `共 ${b.count} 張卡`,
    };
  });

  if (safePage + 1 < totalPages) {
    rows.push({
      id: `wa:banks:${safePage + 1}`,
      title: `➡️ 更多銀行（第 ${safePage + 2}/${totalPages} 頁）`,
      description: "瀏覽其餘發卡銀行",
    });
  } else if (safePage > 0) {
    rows.push({
      id: `wa:banks:0`,
      title: "⬅️ 返回第 1 頁銀行",
      description: "回到銀行清單開頭",
    });
  }

  return { rows, safePage, totalPages };
}

export function buildWhatsAppBankCardRows(catalogue, db, userId, bankIdx, page = 0) {
  const banks = catalogue.listBanks();
  const bank = banks[bankIdx];
  if (!bank) return null;

  const cards = catalogue.getCardsByBank(bank.en);
  const ownedSet = new Set(db.getUserCardIds(userId));
  const pageSize = 8; // leave up to 2 slots for pagination + back
  const totalPages = Math.max(1, Math.ceil(cards.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = cards.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const rows = slice.map((c) => {
    const owned = ownedSet.has(c.id);
    return {
      id: `wa:toggle:${bankIdx}:${safePage}:${c.id}`,
      title: `${owned ? "✅" : "⬜"} ${c.name.zh}`,
      description: owned ? "已加入銀包（撳一下移除）" : "未加入（撳一下加入銀包）",
    };
  });

  if (safePage + 1 < totalPages) {
    rows.push({
      id: `wa:bank:${bankIdx}:${safePage + 1}`,
      title: `➡️ 更多${bank.zh}卡（${safePage + 2}/${totalPages}）`,
      description: "睇呢間銀行其餘信用卡",
    });
  }

  rows.push({
    id: `wa:banks:${Math.floor(bankIdx / 9)}`,
    title: "⬅️ 返回銀行列表",
    description: "揀其他銀行加／減卡",
  });

  return { bank, rows };
}

export function createWhatsAppWebhookHandler({ botHandler, db, catalogue }) {
  const cleanInvisible = (s) =>
    String(s || "")
      .replace(/[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
      .trim();

  const getConfig = () => ({
    verifyToken: cleanInvisible(process.env.WHATSAPP_VERIFY_TOKEN || "hkcard2026"),
    accessToken: cleanInvisible(
      process.env.WHATSAPP_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN || ""
    ),
    phoneNumberId: String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").replace(/\D/g, ""),
    appSecret: cleanInvisible(process.env.WHATSAPP_APP_SECRET || ""),
  });

  const handleUserMessage = async (from, incoming, cfg) => {
    const userId = `wa_${from}`;
    const actionId = incoming.actionId;
    const trimmed = String(incoming.text || "").trim();
    const lower = trimmed.toLowerCase();

    // 1. Bank list picker ("wa:banks:<page>" or "加卡" / "銀行" / "加／減卡")
    if (
      (actionId && actionId.startsWith("wa:banks:")) ||
      ["銀行", "加卡", "加/減卡", "加／減卡", "揀銀行"].includes(lower)
    ) {
      const page = actionId ? Number(actionId.split(":")[2] || 0) : 0;
      const { rows, safePage, totalPages } = buildWhatsAppBankListRows(
        catalogue,
        db,
        userId,
        page
      );
      await sendWhatsAppList(
        from,
        `🏦 *揀選銀行加／減信用卡*（第 ${safePage + 1}/${totalPages} 頁）\n撳下面掣揀銀行，再逐張剔選（✅）或取消（⬜）：`,
        "🏦 揀選銀行",
        "發卡銀行",
        rows,
        cfg.accessToken,
        cfg.phoneNumberId
      );
      return;
    }

    // 2. Specific bank's card list ("wa:bank:<bankIdx>:<page>")
    if (actionId && actionId.startsWith("wa:bank:")) {
      const [, , bankIdxStr, pageStr] = actionId.split(":");
      const built = buildWhatsAppBankCardRows(
        catalogue,
        db,
        userId,
        Number(bankIdxStr),
        Number(pageStr || 0)
      );
      if (built) {
        await sendWhatsAppList(
          from,
          `💳 *${built.bank.zh} (${built.bank.en})*\n撳下面掣選擇信用卡即可加入（✅）或移除（⬜）：`,
          "💳 揀選信用卡",
          `${built.bank.zh}信用卡`,
          built.rows,
          cfg.accessToken,
          cfg.phoneNumberId
        );
        return;
      }
    }

    // 3. Toggle card ownership ("wa:toggle:<bankIdx>:<page>:<cardId>")
    if (actionId && actionId.startsWith("wa:toggle:")) {
      const [, , bankIdxStr, pageStr, cardId] = actionId.split(":");
      const bankIdx = Number(bankIdxStr);
      const page = Number(pageStr || 0);
      const card = catalogue.getCardById(cardId);
      const ownedSet = new Set(db.getUserCardIds(userId));

      let statusLine = "";
      let promptSelectable = false;
      if (ownedSet.has(cardId)) {
        db.removeUserCard(userId, cardId);
        statusLine = `🗑️ 已移除：*${card ? card.name.zh : cardId}*`;
      } else {
        db.addUserCard(userId, cardId);
        statusLine = `✅ 已加入：*${card ? card.name.zh : cardId}*`;
        if (card?.selectable_bonus) {
          promptSelectable = true;
        }
      }

      // If user just added a 最紅自主獎賞 card, prompt them to pick 5X category
      if (promptSelectable && card) {
        const rows = card.selectable_bonus.options.map((opt) => ({
          id: `wa:bonus:${bankIdx}:${page}:${card.id}:${opt.key}`,
          title: opt.label,
          description: `全投 5X 享 ${(card.selectable_bonus.chosen_rate * 100).toFixed(1)}% 回贈`,
        }));
        await sendWhatsAppList(
          from,
          `${statusLine}\n\n🎯 ${card.selectable_bonus.prompt}`,
          "🎯 揀自選獎賞",
          "最紅自主獎賞類別",
          rows,
          cfg.accessToken,
          cfg.phoneNumberId
        );
        return;
      }

      const built = buildWhatsAppBankCardRows(catalogue, db, userId, bankIdx, page);
      if (built) {
        await sendWhatsAppList(
          from,
          `${statusLine}\n\n可繼續撳下面掣加／減 *${built.bank.zh}* 嘅卡，或者直接打字問消費回贈！`,
          "💳 繼續加／減卡",
          `${built.bank.zh}信用卡`,
          built.rows,
          cfg.accessToken,
          cfg.phoneNumberId
        );
        return;
      }
    }

    // 4. Selectable bonus chosen ("wa:bonus:<bankIdx>:<page>:<cardId>:<optKey>")
    if (actionId && actionId.startsWith("wa:bonus:")) {
      const [, , bankIdxStr, pageStr, cardId, optKey] = actionId.split(":");
      const card = catalogue.getCardById(cardId);
      let statusLine = "✅ 已設定自選獎賞！";
      if (card?.selectable_bonus) {
        db.setCardBonus(userId, cardId, optKey);
        const opt = card.selectable_bonus.options.find((o) => o.key === optKey);
        statusLine = `✅ 已設定 *${card.name.zh}* 全投 *${opt ? opt.label : optKey}*！`;
      }
      const built = buildWhatsAppBankCardRows(
        catalogue,
        db,
        userId,
        Number(bankIdxStr),
        Number(pageStr || 0)
      );
      if (built) {
        await sendWhatsAppList(
          from,
          `${statusLine}\n\n可繼續加／減 *${built.bank.zh}* 嘅卡，或直接問消費回贈！`,
          "💳 繼續加／減卡",
          `${built.bank.zh}信用卡`,
          built.rows,
          cfg.accessToken,
          cfg.phoneNumberId
        );
        return;
      }
    }

    // 5. Payment methods interactive list ("wa:pay" or "付款方式")
    if (
      actionId === "wa:pay" ||
      ["付款方式", "支付方式", "設定付款方式"].includes(lower)
    ) {
      const pmState = db.getUserPaymentMethods(userId, ALL_PAYMENT_METHOD_KEYS);
      const enabledSet = new Set(pmState.methods);
      const rows = PAYMENT_METHODS.map((pm) => ({
        id: `wa:paytoggle:${pm.key}`,
        title: `${enabledSet.has(pm.key) ? "✅" : "⬜"} ${pm.label}`,
        description: enabledSet.has(pm.key) ? "目前啟用（撳一下停用）" : "目前停用（撳一下啟用）",
      }));
      await sendWhatsAppList(
        from,
        "💳 *預先選擇你可用嘅付款方式*\n撳下面掣開關（✅／⬜）：",
        "💳 揀付款方式",
        "付款方式",
        rows,
        cfg.accessToken,
        cfg.phoneNumberId
      );
      return;
    }

    if (actionId && actionId.startsWith("wa:paytoggle:")) {
      const key = actionId.split(":")[2];
      const pm = PAYMENT_METHODS.find((m) => m.key === key);
      let status = "✅ 已更新付款方式";
      if (pm) {
        const res = db.toggleUserPaymentMethod(userId, key, ALL_PAYMENT_METHOD_KEYS);
        status = res.enabled ? `✅ 已啟用：*${pm.short}*` : `⬜ 已停用：*${pm.short}*`;
      }
      const pmState = db.getUserPaymentMethods(userId, ALL_PAYMENT_METHOD_KEYS);
      const enabledSet = new Set(pmState.methods);
      const rows = PAYMENT_METHODS.map((m) => ({
        id: `wa:paytoggle:${m.key}`,
        title: `${enabledSet.has(m.key) ? "✅" : "⬜"} ${m.label}`,
        description: enabledSet.has(m.key) ? "目前啟用（撳一下停用）" : "目前停用（撳一下啟用）",
      }));
      await sendWhatsAppList(
        from,
        `${status}\n\n可繼續調整其他付款方式：`,
        "💳 調整付款方式",
        "付款方式",
        rows,
        cfg.accessToken,
        cfg.phoneNumberId
      );
      return;
    }

    // 6. Wallet view ("wa:wallet" or "我嘅卡")
    if (
      actionId === "wa:wallet" ||
      ["我嘅卡", "我的卡", "銀包", "卡組", "cards"].includes(lower)
    ) {
      const reply = botHandler.myCardsMessage(userId);
      await sendWhatsAppButtons(
        from,
        reply,
        [
          { id: "wa:banks:0", title: "➕ 加／減卡" },
          { id: "wa:pay", title: "💳 付款方式" },
          { id: "wa:carry", title: "🎒 今日帶咩卡" },
        ],
        cfg.accessToken,
        cfg.phoneNumberId
      );
      return;
    }

    // 7. Carry today ("wa:carry" or "今日帶咩卡")
    if (
      actionId === "wa:carry" ||
      ["今日帶咩卡", "帶咩卡", "今日帶卡"].includes(lower)
    ) {
      const reply = botHandler.carryTodayMessage(userId, "daily");
      await sendWhatsAppButtons(
        from,
        reply,
        [
          { id: "wa:banks:0", title: "➕ 加／減卡" },
          { id: "wa:pay", title: "💳 付款方式" },
          { id: "wa:wallet", title: "👛 我嘅卡" },
        ],
        cfg.accessToken,
        cfg.phoneNumberId
      );
      return;
    }

    // 8. Portfolio recommendation ("wa:rec")
    if (actionId === "wa:rec") {
      const reply = botHandler.portfolioRecommendMessage(userId);
      await sendWhatsAppButtons(
        from,
        reply,
        [
          { id: "wa:banks:0", title: "➕ 加／減卡" },
          { id: "wa:wallet", title: "👛 我嘅卡" },
          { id: "wa:carry", title: "🎒 今日帶咩卡" },
        ],
        cfg.accessToken,
        cfg.phoneNumberId
      );
      return;
    }

    // 8b. Latest promos ("wa:promos")
    if (actionId === "wa:promos") {
      const reply = botHandler.latestPromosMessage(userId);
      await sendWhatsAppButtons(
        from,
        reply,
        [
          { id: "wa:banks:0", title: "➕ 加／減卡" },
          { id: "wa:wallet", title: "👛 我嘅卡" },
          { id: "wa:carry", title: "🎒 今日帶咩卡" },
        ],
        cfg.accessToken,
        cfg.phoneNumberId
      );
      return;
    }

    // 9. Welcome / help ("hi", "hello", "help", "menu", "開始")
    if (
      ["hi", "hello", "help", "menu", "start", "你好", "開始", "點用", "幫手"].includes(
        lower
      )
    ) {
      const reply = botHandler.helpMessage(userId);
      await sendWhatsAppButtons(
        from,
        reply,
        [
          { id: "wa:promos", title: "🔥 最新優惠" },
          { id: "wa:banks:0", title: "➕ 加／減卡" },
          { id: "wa:wallet", title: "👛 我嘅卡" },
        ],
        cfg.accessToken,
        cfg.phoneNumberId
      );
      return;
    }

    // 10. Default: handle any spend query or text command + attach quick action buttons
    const reply = botHandler.handleMessage(userId, trimmed);
    await sendWhatsAppButtons(
      from,
      reply,
      [
        { id: "wa:banks:0", title: "➕ 加／減卡" },
        { id: "wa:wallet", title: "👛 我嘅卡" },
        { id: "wa:pay", title: "💳 付款方式" },
      ],
      cfg.accessToken,
      cfg.phoneNumberId
    );
  };

  return {
    isConfigured() {
      const cfg = getConfig();
      return Boolean(cfg.accessToken && cfg.phoneNumberId);
    },

    async handleRequest(req, res, reqUrl) {
      if (reqUrl.pathname !== "/webhook" && reqUrl.pathname !== "/webhook/") {
        return false;
      }
      const cfg = getConfig();

      // GET /webhook: Meta verification handshake
      if (req.method === "GET") {
        const mode = reqUrl.searchParams.get("hub.mode");
        const token = reqUrl.searchParams.get("hub.verify_token");
        const challenge = reqUrl.searchParams.get("hub.challenge");
        if (mode === "subscribe" && token === cfg.verifyToken) {
          console.log("[WhatsApp] Webhook verified successfully.");
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end(challenge || "");
        } else {
          console.warn("[WhatsApp] Webhook verification failed.");
          res.writeHead(403, { "Content-Type": "text/plain" });
          res.end("Forbidden");
        }
        return true;
      }

      // POST /webhook: Incoming WhatsApp messages
      if (req.method === "POST") {
        try {
          const rawBody = await readRawBody(req);
          const signature = req.headers["x-hub-signature-256"];
          if (!verifyMetaSignature(rawBody, signature, cfg.appSecret)) {
            console.warn("[WhatsApp] Invalid X-Hub-Signature-256 header.");
            res.writeHead(401, { "Content-Type": "text/plain" });
            res.end("Invalid signature");
            return true;
          }

          const payload = rawBody.length ? JSON.parse(rawBody.toString("utf8")) : {};
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("EVENT_RECEIVED");

          const entries = payload.entry || [];
          for (const entry of entries) {
            for (const change of entry.changes || []) {
              const messages = change.value?.messages || [];
              for (const msg of messages) {
                if (!markProcessed(msg.id)) continue;
                const incoming = extractIncoming(msg);
                if (msg.from && (incoming.actionId || incoming.text)) {
                  await handleUserMessage(msg.from, incoming, cfg);
                }
              }
            }
          }
        } catch (err) {
          console.error("[WhatsApp] Webhook error:", err);
          if (!res.headersSent) {
            res.writeHead(400, { "Content-Type": "text/plain" });
            res.end("Bad Request");
          }
        }
        return true;
      }

      return false;
    },
  };
}
