import http from "node:http";
import { BotDatabase } from "./db.js";
import { CardCatalogue } from "./cardCatalogue.js";
import { CardBotHandler } from "./botLogic.js";
import {
  PAYMENT_METHODS,
  ALL_PAYMENT_METHOD_KEYS,
  formatPaymentMethods,
} from "./rebateEngine.js";

export function toTelegramHtml(text) {
  // 1. Escape HTML special chars
  let escaped = String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  // 2. Convert `inline code` -> <code>...</code>
  escaped = escaped.replace(/`([^`\n]+)`/g, "<code>$1</code>");

  // 3. Convert WhatsApp *bold* -> <b>...</b>
  escaped = escaped.replace(/\*([^*\n]+)\*/g, "<b>$1</b>");

  return escaped;
}

export const MAIN_REPLY_KEYBOARD = {
  keyboard: [
    [{ text: "🎒 今日帶咩卡" }, { text: "👛 我嘅卡" }],
    [{ text: "➕ 加／減卡" }, { text: "💳 付款方式" }],
    [{ text: "🌟 新卡推介" }, { text: "❓ 點樣用" }],
  ],
  resize_keyboard: true,
  is_persistent: true,
};

export class TelegramCardBot {
  constructor({ token, db, catalogue, botHandler }) {
    this.token = token;
    this.db = db;
    this.catalogue = catalogue;
    this.bot = botHandler;
    this.offset = 0;
    this.running = false;
  }

  get apiBase() {
    return `https://api.telegram.org/bot${this.token}`;
  }

  async callApi(method, payload = {}) {
    const res = await fetch(`${this.apiBase}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) {
      throw new Error(`Telegram API ${method} error: ${data.description || res.status}`);
    }
    return data.result;
  }

  buildBanksInlineKeyboard(userId) {
    const banks = this.catalogue.listBanks();
    const ownedSet = new Set(this.db.getUserCardIds(userId));
    const rows = [];
    let currentRow = [];

    banks.forEach((b, idx) => {
      const bankCards = this.catalogue.getCardsByBank(b.en);
      const ownedCount = bankCards.filter((c) => ownedSet.has(c.id)).length;
      const badge = ownedCount > 0 ? ` (${ownedCount}/${b.count})` : ` (${b.count})`;
      currentRow.push({
        text: `${b.zh}${badge}`,
        callback_data: `bank:${idx}`,
      });
      if (currentRow.length === 3) {
        rows.push(currentRow);
        currentRow = [];
      }
    });
    if (currentRow.length > 0) rows.push(currentRow);

    rows.push([{ text: "👛 查看我嘅銀包", callback_data: "wallet:view" }]);
    return { inline_keyboard: rows };
  }

  buildBankCardsInlineKeyboard(userId, bankIdx) {
    const banks = this.catalogue.listBanks();
    const bank = banks[bankIdx];
    if (!bank) return { inline_keyboard: [] };

    const cards = this.catalogue.getCardsByBank(bank.en);
    const ownedSet = new Set(this.db.getUserCardIds(userId));

    const rows = cards.map((card) => {
      const hasCard = ownedSet.has(card.id);
      return [
        {
          text: `${hasCard ? "✅" : "⬜"} ${card.name.zh}`,
          callback_data: `toggle:${bankIdx}:${card.id}`,
        },
      ];
    });

    rows.push([
      { text: "⬅️ 返回銀行列表", callback_data: "banks:list" },
      { text: "👛 完成並睇銀包", callback_data: "wallet:view" },
    ]);

    return { bank, markup: { inline_keyboard: rows } };
  }

  buildBonusSelectorKeyboard(card, bankIdx, currentKey) {
    const sb = card.selectable_bonus;
    const rows = sb.options.map((opt) => [
      {
        text: `${currentKey === opt.key ? "✅ " : ""}${opt.label}`,
        callback_data: `bonus:${bankIdx}:${card.id}:${opt.key}`,
      },
    ]);
    rows.push([
      {
        text: bankIdx >= 0 ? "⬅️ 返回銀行卡列表" : "👛 返回我嘅銀包",
        callback_data: bankIdx >= 0 ? `bank:${bankIdx}` : "wallet:view",
      },
    ]);
    return { inline_keyboard: rows };
  }

  buildWalletInlineKeyboard(userId) {
    const ownedIds = this.db.getUserCardIds(userId);
    const bonuses = this.db.getUserCardBonuses(userId);
    const rows = [];

    for (const id of ownedIds) {
      const card = this.catalogue.getCardById(id);
      if (card?.selectable_bonus) {
        const chosenKey = bonuses[card.id];
        const opt = card.selectable_bonus.options.find((o) => o.key === chosenKey);
        const label = opt
          ? `⚙️ 更改 ${card.name.zh}（${opt.label}）`
          : `🎯 設定 ${card.name.zh} 最紅自主獎賞`;
        rows.push([{ text: label, callback_data: `cfg:${card.id}` }]);
      }
    }

    rows.push([
      { text: "🎒 今日帶咩卡", callback_data: "carry:scene:daily" },
      { text: "💳 設定付款方式", callback_data: "pay:menu" },
    ]);
    rows.push([
      { text: "➕ 揀銀行加／減卡", callback_data: "banks:list" },
      { text: "🌟 睇卡組缺口推介", callback_data: "rec:portfolio" },
    ]);
    return { inline_keyboard: rows };
  }

  buildCarryTodayInlineKeyboard(userId, activeScene = "daily") {
    const ownedIds = this.db.getUserCardIds(userId);
    const rows = [];
    if (ownedIds.length > 0) {
      rows.push([
        { text: "📱 設定已入電話嘅卡", callback_data: "carry:edit:in_phone" },
        { text: "👛 設定隨身拎住嘅卡", callback_data: "carry:edit:carry_physical" },
      ]);
      rows.push([
        {
          text: `${activeScene === "daily" ? "• " : ""}🚶 日常出街`,
          callback_data: "carry:scene:daily",
        },
        {
          text: `${activeScene === "dining" ? "• " : ""}🍜 出街食飯`,
          callback_data: "carry:scene:dining",
        },
      ]);
      rows.push([
        {
          text: `${activeScene === "supermarket" ? "• " : ""}🛒 行超市`,
          callback_data: "carry:scene:supermarket",
        },
        {
          text: `${activeScene === "travel" ? "• " : ""}✈️ 去旅行`,
          callback_data: "carry:scene:travel",
        },
      ]);
    } else {
      rows.push([{ text: "➕ 揀銀行加卡", callback_data: "banks:list" }]);
    }
    rows.push([
      { text: "💳 付款方式", callback_data: "pay:menu" },
      { text: "👛 我嘅卡", callback_data: "wallet:view" },
    ]);
    return { inline_keyboard: rows };
  }

  buildCarryToggleInlineKeyboard(userId, field) {
    const ownedIds = this.db.getUserCardIds(userId);
    const carryMap = this.db.getUserCardCarryMap(userId);
    const isPhone = field === "in_phone";

    const rows = ownedIds
      .map((id) => this.catalogue.getCardById(id))
      .filter(Boolean)
      .map((card) => {
        const st = carryMap[card.id] || { inPhone: false, carryPhysical: false };
        const checked = isPhone ? st.inPhone : st.carryPhysical;
        const phoneSupported = (card.supported_payments || []).some((m) =>
          ["apple_pay", "google_pay", "unionpay_app", "alipay", "wechat_pay"].includes(m)
        );
        const hint = isPhone && !phoneSupported ? "（只限實體）" : "";
        return [
          {
            text: `${checked ? "✅" : "⬜"} ${card.name.zh}${hint}`,
            callback_data: `carrytoggle:${field}:${card.id}`,
          },
        ];
      });

    rows.push([
      isPhone
        ? { text: "👛 轉設定隨身實體卡", callback_data: "carry:edit:carry_physical" }
        : { text: "📱 轉設定已入電話嘅卡", callback_data: "carry:edit:in_phone" },
      { text: "🎒 返回今日帶咩卡", callback_data: "carry:scene:daily" },
    ]);

    return { inline_keyboard: rows };
  }

  buildPaymentMethodsInlineKeyboard(userId) {
    const pmState = this.db.getUserPaymentMethods(userId, ALL_PAYMENT_METHOD_KEYS);
    const enabledSet = new Set(pmState.methods);
    const rows = [];
    let currentRow = [];

    for (const pm of PAYMENT_METHODS) {
      currentRow.push({
        text: `${enabledSet.has(pm.key) ? "✅" : "⬜"} ${pm.label}`,
        callback_data: `paytoggle:${pm.key}`,
      });
      if (currentRow.length === 2) {
        rows.push(currentRow);
        currentRow = [];
      }
    }
    if (currentRow.length > 0) rows.push(currentRow);

    rows.push([
      { text: "🍎 iPhone 常用", callback_data: "paypreset:iphone" },
      { text: "🤖 Android 常用", callback_data: "paypreset:android" },
    ]);
    rows.push([
      { text: "✅ 全部啟用", callback_data: "paypreset:all" },
      { text: "👛 睇我嘅卡", callback_data: "wallet:view" },
    ]);

    return { inline_keyboard: rows };
  }

  paymentMethodsPromptText(userId) {
    const pmState = this.db.getUserPaymentMethods(userId, ALL_PAYMENT_METHOD_KEYS);
    const activeText =
      pmState.methods.length > 0
        ? formatPaymentMethods(pmState.methods)
        : "（未啟用任何付款方式）";
    return [
      "💳 *預先選擇你可用嘅付款方式*",
      "撳下面掣剔選（✅）或取消（⬜），計回贈時會自動配對每張卡支援嘅付款方式（例如銀聯唔支援 Google Pay、JCB/AE 唔支援支付寶同微信）：",
      "",
      `目前啟用：*${activeText}*`,
    ].join("\n");
  }

  async handleTextMessage(chatId, rawText) {
    const userId = `tg_${chatId}`;
    const trimmed = String(rawText || "").trim();

    // Strip Telegram slash commands & button emojis
    if (
      trimmed === "/start" ||
      trimmed === "/help" ||
      trimmed === "❓ 點樣用" ||
      trimmed === "📖 點樣用"
    ) {
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(this.bot.helpMessage(userId)),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: MAIN_REPLY_KEYBOARD,
      });
      return;
    }

    if (
      trimmed === "/carry" ||
      trimmed === "🎒 今日帶咩卡" ||
      trimmed === "今日帶咩卡" ||
      trimmed === "帶咩卡"
    ) {
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(this.bot.carryTodayMessage(userId, "daily")),
        parse_mode: "HTML",
        reply_markup: this.buildCarryTodayInlineKeyboard(userId, "daily"),
      });
      return;
    }

    if (
      trimmed === "/pay" ||
      trimmed === "💳 付款方式" ||
      trimmed === "付款方式" ||
      trimmed === "設定付款方式"
    ) {
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(this.paymentMethodsPromptText(userId)),
        parse_mode: "HTML",
        reply_markup: this.buildPaymentMethodsInlineKeyboard(userId),
      });
      return;
    }

    if (
      trimmed === "/banks" ||
      trimmed === "➕ 加／減卡" ||
      trimmed === "➕ 揀銀行加卡" ||
      trimmed === "銀行" ||
      trimmed === "加卡"
    ) {
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(
          "🏦 *揀銀行加／減卡*\n撳入銀行直接剔選（✅）或取消（⬜）："
        ),
        parse_mode: "HTML",
        reply_markup: this.buildBanksInlineKeyboard(userId),
      });
      return;
    }

    if (trimmed === "/cards" || trimmed === "👛 我嘅卡") {
      const reply = this.bot.myCardsMessage(userId);
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(reply),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: this.buildWalletInlineKeyboard(userId),
      });
      return;
    }

    if (trimmed === "/myid") {
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(`🆔 你嘅 Chat ID 係：\`${chatId}\`\n\n如要鎖定管理員權限，可喺 Railway / Render Variables 設定 \`ADMIN_CHAT_ID=${chatId}\`。`),
        parse_mode: "HTML",
        reply_markup: MAIN_REPLY_KEYBOARD,
      });
      return;
    }

    // Admin commands: /setlink, /links, /stats
    if (
      trimmed === "/stats" ||
      trimmed === "/links" ||
      trimmed.startsWith("/setlink")
    ) {
      if (!this.isAdmin(chatId)) {
        await this.callApi("sendMessage", {
          chat_id: chatId,
          text: "⛔ 此指令只限管理員使用。",
        });
        return;
      }
      let reply = "";
      if (trimmed === "/stats") {
        reply = this.bot.clickStatsMessage();
      } else if (trimmed === "/links") {
        reply = this.bot.listReferralLinksMessage();
      } else {
        reply = this.bot.setReferralLinkMessage(trimmed.replace(/^\/setlink\s*/i, ""));
      }
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(reply),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: MAIN_REPLY_KEYBOARD,
      });
      return;
    }

    if (trimmed === "/recommend" || trimmed === "🌟 新卡推介") {
      const { text, recommendedCards } = this.bot.portfolioRecommendResult(userId, {
        omitInlineUrls: true,
      });
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(text),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: this.buildActionInlineKeyboard(recommendedCards, userId, "portfolio"),
      });
      return;
    }

    // Check if this is a standard non-spend command vs a spend query
    const lower = trimmed.toLowerCase();
    const isNonSpendCommand =
      ["hi", "hello", "help", "menu", "start", "你好", "幫手", "目錄", "點用",
       "銀行", "睇銀行", "所有銀行", "卡庫", "所有卡", "睇卡",
       "我嘅卡", "我的卡", "銀包", "卡組", "my cards", "cards",
       "清空卡", "清空銀包", "reset"].includes(lower) ||
      /^(?:加卡|新增卡?|我有|add|刪卡|刪除卡?|移除卡?|remove|del|設定|設置|揀獎賞|set|搵卡|查卡|搜尋|search|推介|推薦|有咩卡好|開邊張卡|申請邊張|recommend|付款方式|支付方式|設定付款方式|今日帶咩卡|帶咩卡|今日帶卡)\b/i.test(trimmed) ||
      (this.catalogue.getCardsByBank(trimmed).length > 0 && trimmed.length <= 12);

    if (isNonSpendCommand) {
      const reply = this.bot.handleMessage(userId, trimmed);
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(reply),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: MAIN_REPLY_KEYBOARD,
      });
      return;
    }

    // Spending query: show clean advice + inline tracked Apply buttons + quick actions
    const { text, recommendedCards } = this.bot.spendAdviceResult(userId, trimmed, {
      omitInlineUrls: true,
    });
    await this.callApi("sendMessage", {
      chat_id: chatId,
      text: toTelegramHtml(text),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: this.buildActionInlineKeyboard(recommendedCards, userId, "spend"),
    });
  }

  isAdmin(chatId) {
    const adminId = (process.env.ADMIN_CHAT_ID || "").trim();
    if (!adminId) return true;
    return String(chatId) === adminId;
  }

  buildActionInlineKeyboard(recommendedCards = [], userId = "anon", source = "spend") {
    const rows = [];
    const hasPublicBase = Boolean((process.env.PUBLIC_BASE_URL || "").trim());

    for (const card of recommendedCards) {
      const shortName = card.name.zh.replace(/信用卡$|卡$/, "");
      if (hasPublicBase) {
        rows.push([
          {
            text: `🎁 立即申請 ${shortName}`,
            url: this.bot.getTrackedUrl(card, userId, source),
          },
        ]);
      } else {
        rows.push([
          {
            text: `🎁 申請／迎新詳情：${shortName}`,
            callback_data: `refclick:${source}:${card.id}`,
          },
        ]);
      }
    }

    const shareText = encodeURIComponent(
      "呢個香港信用卡回贈 Bot 好方便！埋單前打句「壽司郎 $600」即刻計晒即用最抵＋需登記回贈，仲識提今日帶咩卡："
    );
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent("https://t.me/hk_rebate_2026_bot")}&text=${shareText}`;

    rows.push([
      { text: "🎒 今日帶咩卡", callback_data: "carry:scene:daily" },
      { text: "💳 付款方式", callback_data: "pay:menu" },
      { text: "📤 分享", url: shareUrl },
    ]);

    return { inline_keyboard: rows };
  }

  async handleCallbackQuery(cb) {
    const chatId = cb.message?.chat?.id;
    const messageId = cb.message?.message_id;
    const data = cb.data || "";
    if (!chatId) return;

    const userId = `tg_${chatId}`;

    if (data === "banks:list") {
      await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      await this.callApi("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: toTelegramHtml(
          "🏦 *請揀選發卡銀行／機構*\n撳入去之後可以直接剔選（✅）或取消（⬜）你持有嘅信用卡："
        ),
        parse_mode: "HTML",
        reply_markup: this.buildBanksInlineKeyboard(userId),
      });
      return;
    }

    if (data.startsWith("bank:")) {
      const bankIdx = Number(data.split(":")[1]);
      const { bank, markup } = this.buildBankCardsInlineKeyboard(userId, bankIdx);
      await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      if (bank) {
        await this.callApi("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text: toTelegramHtml(
            `💳 *${bank.zh} (${bank.en})*\n直接撳卡名即可加入（✅）或移除（⬜）：`
          ),
          parse_mode: "HTML",
          reply_markup: markup,
        });
      }
      return;
    }

    if (data.startsWith("toggle:")) {
      const [, bankIdxStr, cardId] = data.split(":");
      const bankIdx = Number(bankIdxStr);
      const card = this.catalogue.getCardById(cardId);
      const ownedSet = new Set(this.db.getUserCardIds(userId));

      let toast = "";
      let addedSelectable = false;
      if (ownedSet.has(cardId)) {
        this.db.removeUserCard(userId, cardId);
        toast = `已移除：${card ? card.name.zh : cardId}`;
      } else {
        this.db.addUserCard(userId, cardId);
        toast = `✅ 已加入：${card ? card.name.zh : cardId}`;
        if (card?.selectable_bonus) {
          addedSelectable = true;
        }
      }

      await this.callApi("answerCallbackQuery", {
        callback_query_id: cb.id,
        text: toast,
      });

      // Immediately prompt for 最紅自主獎賞 when adding a selectable_bonus card
      if (addedSelectable && card) {
        const bonuses = this.db.getUserCardBonuses(userId);
        await this.callApi("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text: toTelegramHtml(
            `🎯 *${card.name.zh}*\n${card.selectable_bonus.prompt}`
          ),
          parse_mode: "HTML",
          reply_markup: this.buildBonusSelectorKeyboard(
            card,
            bankIdx,
            bonuses[card.id]
          ),
        });
        return;
      }

      const { bank, markup } = this.buildBankCardsInlineKeyboard(userId, bankIdx);
      if (bank) {
        await this.callApi("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text: toTelegramHtml(
            `💳 *${bank.zh} (${bank.en})*\n直接撳卡名即可加入（✅）或移除（⬜）：`
          ),
          parse_mode: "HTML",
          reply_markup: markup,
        });
      }
      return;
    }

    if (data.startsWith("cfg:")) {
      const cardId = data.split(":")[1];
      const card = this.catalogue.getCardById(cardId);
      await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      if (card?.selectable_bonus) {
        const bonuses = this.db.getUserCardBonuses(userId);
        await this.callApi("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text: toTelegramHtml(
            `🎯 *${card.name.zh}*\n${card.selectable_bonus.prompt}`
          ),
          parse_mode: "HTML",
          reply_markup: this.buildBonusSelectorKeyboard(
            card,
            -1,
            bonuses[card.id]
          ),
        });
      }
      return;
    }

    if (data.startsWith("bonus:")) {
      const [, bankIdxStr, cardId, optionKey] = data.split(":");
      const bankIdx = Number(bankIdxStr);
      const card = this.catalogue.getCardById(cardId);
      if (card?.selectable_bonus) {
        this.db.setCardBonus(userId, cardId, optionKey);
        const opt = card.selectable_bonus.options.find((o) => o.key === optionKey);
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: `✅ 已設定：${opt ? opt.label : optionKey}`,
        });
      } else {
        await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      }

      if (bankIdx >= 0) {
        const { bank, markup } = this.buildBankCardsInlineKeyboard(userId, bankIdx);
        if (bank) {
          await this.callApi("editMessageText", {
            chat_id: chatId,
            message_id: messageId,
            text: toTelegramHtml(
              `💳 *${bank.zh} (${bank.en})*\n直接撳卡名即可加入（✅）或移除（⬜）：`
            ),
            parse_mode: "HTML",
            reply_markup: markup,
          });
        }
      } else {
        const reply = this.bot.myCardsMessage(userId);
        await this.callApi("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text: toTelegramHtml(reply),
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: this.buildWalletInlineKeyboard(userId),
        });
      }
      return;
    }

    if (data.startsWith("carry:scene:")) {
      const scene = data.split(":")[2] || "daily";
      await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      await this.callApi("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: toTelegramHtml(this.bot.carryTodayMessage(userId, scene)),
        parse_mode: "HTML",
        reply_markup: this.buildCarryTodayInlineKeyboard(userId, scene),
      });
      return;
    }

    if (data.startsWith("carry:edit:")) {
      const field = data.split(":")[2] === "in_phone" ? "in_phone" : "carry_physical";
      const header =
        field === "in_phone"
          ? "📱 *設定已入電話嘅卡*\n剔選（✅）你已經加入 Apple Pay / Google Pay / 雲閃付 / 電子錢包嘅卡："
          : "👛 *設定隨身拎住嘅實體卡*\n剔選（✅）你而家放喺銀包隨身帶住嘅卡：";
      await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      await this.callApi("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: toTelegramHtml(header),
        parse_mode: "HTML",
        reply_markup: this.buildCarryToggleInlineKeyboard(userId, field),
      });
      return;
    }

    if (data.startsWith("carrytoggle:")) {
      const [, field, cardId] = data.split(":");
      const card = this.catalogue.getCardById(cardId);
      const res = this.db.toggleUserCardCarry(userId, cardId, field);
      const label = field === "in_phone" ? "已入電話" : "隨身實體卡";
      const checked = field === "in_phone" ? res.inPhone : res.carryPhysical;
      const header =
        field === "in_phone"
          ? "📱 *設定已入電話嘅卡*\n剔選（✅）你已經加入 Apple Pay / Google Pay / 雲閃付 / 電子錢包嘅卡："
          : "👛 *設定隨身拎住嘅實體卡*\n剔選（✅）你而家放喺銀包隨身帶住嘅卡：";
      await this.callApi("answerCallbackQuery", {
        callback_query_id: cb.id,
        text: checked
          ? `✅ ${card ? card.name.zh : cardId}：已標記為${label}`
          : `⬜ ${card ? card.name.zh : cardId}：已取消${label}`,
      });
      await this.callApi("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: toTelegramHtml(header),
        parse_mode: "HTML",
        reply_markup: this.buildCarryToggleInlineKeyboard(userId, field),
      });
      return;
    }

    if (data === "pay:menu") {
      await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      await this.callApi("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: toTelegramHtml(this.paymentMethodsPromptText(userId)),
        parse_mode: "HTML",
        reply_markup: this.buildPaymentMethodsInlineKeyboard(userId),
      });
      return;
    }

    if (data.startsWith("paytoggle:")) {
      const methodKey = data.split(":")[1];
      const pm = PAYMENT_METHODS.find((m) => m.key === methodKey);
      if (pm) {
        const res = this.db.toggleUserPaymentMethod(
          userId,
          methodKey,
          ALL_PAYMENT_METHOD_KEYS
        );
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: res.enabled ? `✅ 已啟用：${pm.short}` : `⬜ 已停用：${pm.short}`,
        });
        await this.callApi("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text: toTelegramHtml(this.paymentMethodsPromptText(userId)),
          parse_mode: "HTML",
          reply_markup: this.buildPaymentMethodsInlineKeyboard(userId),
        });
      } else {
        await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      }
      return;
    }

    if (data.startsWith("paypreset:")) {
      const preset = data.split(":")[1];
      let toast = "✅ 已套用預設";
      if (preset === "iphone") {
        this.db.setUserPaymentMethods(
          userId,
          ["contactless", "apple_pay", "octopus", "alipay", "unionpay_app", "wechat_pay"],
          ALL_PAYMENT_METHOD_KEYS
        );
        toast = "🍎 已套用 iPhone 常用付款方式";
      } else if (preset === "android") {
        this.db.setUserPaymentMethods(
          userId,
          ["contactless", "google_pay", "octopus", "alipay", "unionpay_app", "wechat_pay"],
          ALL_PAYMENT_METHOD_KEYS
        );
        toast = "🤖 已套用 Android 常用付款方式";
      } else {
        this.db.resetUserPaymentMethods(userId);
        toast = "✅ 已啟用全部付款方式";
      }
      await this.callApi("answerCallbackQuery", {
        callback_query_id: cb.id,
        text: toast,
      });
      await this.callApi("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: toTelegramHtml(this.paymentMethodsPromptText(userId)),
        parse_mode: "HTML",
        reply_markup: this.buildPaymentMethodsInlineKeyboard(userId),
      });
      return;
    }

    if (data === "wallet:view") {
      await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      const reply = this.bot.myCardsMessage(userId);
      await this.callApi("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: toTelegramHtml(reply),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: this.buildWalletInlineKeyboard(userId),
      });
      return;
    }

    if (data.startsWith("refclick:")) {
      const [, source, cardId] = data.split(":");
      const card = this.catalogue.getCardById(cardId);
      if (card) {
        this.db.logReferralClick({ userId, cardId, source: source || "inline" });
        const detail = this.bot.cardApplyDetailMessage(card);
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: `🎁 正在開啟 ${card.name.zh} 申請詳情`,
        });
        await this.callApi("sendMessage", {
          chat_id: chatId,
          text: toTelegramHtml(detail.text),
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: {
            inline_keyboard: [
              ...(detail.url
                ? [[{ text: `🔗 前往申請 ${card.name.zh}`, url: detail.url }]]
                : []),
              [{ text: "👛 睇我嘅卡", callback_data: "wallet:view" }],
            ],
          },
        });
      } else {
        await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      }
      return;
    }

    if (data === "rec:portfolio") {
      await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      const { text, recommendedCards } = this.bot.portfolioRecommendResult(userId, {
        omitInlineUrls: true,
      });
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(text),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: this.buildActionInlineKeyboard(recommendedCards, userId, "portfolio"),
      });
      return;
    }

    await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
  }

  async processUpdate(update) {
    if (update.message?.text && update.message?.chat?.id) {
      await this.handleTextMessage(update.message.chat.id, update.message.text);
    } else if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
    }
  }

  async startPolling() {
    const me = await this.callApi("getMe");
    await this.callApi("deleteWebhook", { drop_pending_updates: false });
    await this.callApi("setMyCommands", {
      commands: [
        { command: "start", description: "開啟信用卡回贈小助手選單" },
        { command: "banks", description: "撳掣揀銀行加／減信用卡" },
        { command: "carry", description: "今日帶咩卡（管理入電話／隨身實體卡）" },
        { command: "pay", description: "預先揀選你可用嘅付款方式" },
        { command: "cards", description: "查看我目前嘅銀包卡組" },
        { command: "recommend", description: "分析卡組缺口並推介新卡" },
      ],
    });

    console.log(`Telegram Bot @${me.username} is live and polling!`);
    this.running = true;

    while (this.running) {
      try {
        const updates = await this.callApi("getUpdates", {
          offset: this.offset,
          timeout: 25,
          allowed_updates: ["message", "callback_query"],
        });

        for (const u of updates) {
          this.offset = u.update_id + 1;
          try {
            await this.processUpdate(u);
          } catch (err) {
            console.error("Error handling Telegram update:", err);
          }
        }
      } catch (err) {
        console.error("Polling error (retrying in 3s):", err.message);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
}

import { runDailyUpdate } from "./updatePromos.js";
import { createWhatsAppWebhookHandler } from "./whatsappWebhook.js";

function scheduleDailyHktReload(catalogue, cardsUrl) {
  const runReload = async () => {
    try {
      if (cardsUrl) {
        const count = await catalogue.reloadFromUrl(cardsUrl);
        console.log(
          `[08:00 HKT reload] Catalogue refreshed from URL (${count} cards, updated: ${catalogue.meta?.last_updated || "n/a"})`
        );
      } else {
        await runDailyUpdate();
        const count = catalogue.reloadFromDisk();
        console.log(
          `[08:00 HKT update] Promos updated & reloaded (${count} cards, updated: ${catalogue.meta?.last_updated || "n/a"})`
        );
      }
    } catch (err) {
      console.error("[08:00 HKT update] Failed:", err.message);
    }
  };

  // Compute ms until next 00:00 UTC (= 08:00 HKT)
  const scheduleNext = () => {
    const now = new Date();
    const next = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
    );
    if (next.getTime() <= now.getTime()) {
      next.setUTCDate(next.getUTCDate() + 1);
    }
    const delayMs = next.getTime() - now.getTime();
    setTimeout(async () => {
      await runReload();
      scheduleNext();
    }, delayMs).unref();
  };

  scheduleNext();
}

// Direct CLI entrypoint when running `node src/telegramBot.js`
if (import.meta.url === `file://${process.argv[1]}`) {
  const token = (process.env.TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) {
    console.error("Missing TG_BOT_TOKEN or TELEGRAM_BOT_TOKEN environment variable.");
    process.exit(1);
  }

  const db = new BotDatabase(process.env.DATABASE_PATH || undefined);
  const catalogue = new CardCatalogue();
  const botHandler = new CardBotHandler({ db, catalogue });
  const tgBot = new TelegramCardBot({ token, db, catalogue, botHandler });

  const cardsUrl = (process.env.CARDS_JSON_URL || "").trim();
  if (cardsUrl) {
    catalogue
      .reloadFromUrl(cardsUrl)
      .then((n) => console.log(`Loaded ${n} cards from CARDS_JSON_URL`))
      .catch((err) => console.warn(`Initial CARDS_JSON_URL load failed (using local file): ${err.message}`));
  }
  scheduleDailyHktReload(catalogue, cardsUrl);

  // Health-check, WhatsApp /webhook & /go/<cardId> click-tracking redirect server
  const waWebhook = createWhatsAppWebhookHandler({ botHandler, db, catalogue });
  const port = Number(process.env.PORT || 0);
  if (port > 0) {
    http
      .createServer(async (req, res) => {
        try {
          const reqUrl = new URL(req.url || "/", `http://localhost:${port}`);

          // 1. WhatsApp Cloud API Webhook (GET verify / POST messages)
          if (await waWebhook.handleRequest(req, res, reqUrl)) {
            return;
          }

          // 2. Referral click-tracking redirect (/go/<cardId>)
          if (reqUrl.pathname.startsWith("/go/")) {
            const cardId = decodeURIComponent(reqUrl.pathname.slice(4)).replace(/\/.*$/, "");
            const card = catalogue.getCardById(cardId);
            if (card) {
              const u = reqUrl.searchParams.get("u") || "web";
              const src = reqUrl.searchParams.get("src") || "redirect";
              db.logReferralClick({ userId: u, cardId: card.id, source: src });
              const { url } = botHandler.getEffectiveReferral(card);
              if (url) {
                res.writeHead(302, { Location: url, "Cache-Control": "no-store" });
                res.end();
                return;
              }
            }
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Card link not found");
            return;
          }
        } catch (err) {
          console.error("HTTP handler error:", err.message);
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            status: "ok",
            mode: "telegram_and_whatsapp",
            whatsapp_configured: waWebhook.isConfigured(),
            cards_loaded: catalogue.getAllCards().length,
            last_updated: catalogue.meta?.last_updated || null,
          })
        );
      })
      .listen(port, "0.0.0.0", () => {
        console.log(`Health, WhatsApp /webhook & /go/ server listening on 0.0.0.0:${port}`);
      });
  }

  tgBot.startPolling();
}
