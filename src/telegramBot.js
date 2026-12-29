import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { BotDatabase } from "./db.js";
import { CardCatalogue } from "./cardCatalogue.js";
import { CardBotHandler } from "./botLogic.js";
import {
  PAYMENT_METHODS,
  ALL_PAYMENT_METHOD_KEYS,
  formatPaymentMethods,
} from "./rebateEngine.js";
import {
  DEFAULT_BOT_USERNAME,
  DEFAULT_PROMO_CHANNEL,
  getTodayHkt,
  scanAndDistillPromos,
  buildBotDeepLink,
  formatAdminPromoPreview,
  formatChannelPromoPost,
  formatSocialTrafficCopy,
} from "./promoRadar.js";

export function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function toTelegramHtml(text) {
  // 1. Escape HTML special chars
  let escaped = escapeHtml(text);

  // 2. Convert `inline code` -> <code>...</code>
  escaped = escaped.replace(/`([^`\n]+)`/g, "<code>$1</code>");

  // 3. Convert WhatsApp *bold* -> <b>...</b>
  escaped = escaped.replace(/\*([^*\n]+)\*/g, "<b>$1</b>");

  return escaped;
}

export const MAIN_REPLY_KEYBOARD = {
  keyboard: [
    [{ text: "🔥 最新優惠" }, { text: "🎒 今日帶咩卡" }],
    [{ text: "👛 我嘅卡" }, { text: "➕ 加／減卡" }],
    [{ text: "💳 付款方式" }, { text: "🌟 新卡推介" }],
  ],
  resize_keyboard: true,
  is_persistent: true,
};

const PUBLISHED_SNAPSHOT_PATH = path.resolve(
  process.cwd(),
  "data/published_promos.json"
);

export class TelegramCardBot {
  constructor({
    token,
    db,
    catalogue,
    botHandler,
    botUsername,
    fetchImpl,
    publishedSnapshotPath = null,
  } = {}) {
    this.token = token;
    this.db = db;
    this.catalogue = catalogue;
    this.bot = botHandler;
    this.botUsername =
      (
        botUsername ||
        process.env.TG_BOT_USERNAME ||
        db?.getSetting?.("bot_username") ||
        DEFAULT_BOT_USERNAME
      )
        .replace(/^@/, "")
        .trim() || DEFAULT_BOT_USERNAME;
    this.fetchImpl = fetchImpl || fetch;
    this.publishedSnapshotPath = publishedSnapshotPath;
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

  async sendLatestPromos(chatId, userId) {
    const { text, promos } = this.bot.latestPromosResult(userId);
    await this.callApi("sendMessage", {
      chat_id: chatId,
      text: toTelegramHtml(text),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: this.buildLatestPromosInlineKeyboard(promos),
    });
  }

  async sendPromoLanding(chatId, userId, promoId, trafficSource = "deeplink") {
    const res = this.bot.promoLandingResult(userId, promoId, {
      omitInlineUrls: true,
      trafficSource,
    });
    if (!res.found) {
      await this.sendLatestPromos(chatId, userId);
      return;
    }
    await this.callApi("sendMessage", {
      chat_id: chatId,
      text: toTelegramHtml(res.text),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: this.buildActionInlineKeyboard(
        res.recommendedCards,
        userId,
        `promo_${res.promo.id}`,
        res.promo
      ),
    });
  }

  async handleTextMessage(chatId, rawText) {
    const userId = `tg_${chatId}`;
    const trimmed = String(rawText || "").trim();

    // 1. /start with optional traffic deep-link payload (?start=deal_<id> | apply_<cardId> | promos)
    const startMatch = trimmed.match(/^\/start(?:\s+(.+))?$/i);
    if (startMatch) {
      const payload = (startMatch[1] || "").trim();
      if (payload === "channel_pin") {
        this.db.logPromoTrafficClick({
          promoId: "channel_pin",
          userId,
          source: "channel_pin",
        });
      }
      if (payload === "promos" || payload === "deals") {
        this.db.logPromoTrafficClick({
          promoId: "promos_digest",
          userId,
          source: "promos_deeplink",
        });
        await this.sendLatestPromos(chatId, userId);
        return;
      }
      if (payload.startsWith("deal_")) {
        const promoId = payload.slice(5).trim();
        await this.sendPromoLanding(chatId, userId, promoId, "tg_deeplink");
        return;
      }
      if (payload.startsWith("apply_")) {
        const cardId = payload.slice(6).trim();
        const card = this.catalogue.getCardById(cardId);
        if (card) {
          this.db.logReferralClick({
            userId,
            cardId: card.id,
            source: "channel_deeplink",
          });
          const detail = this.bot.cardApplyDetailMessage(card);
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
                [
                  { text: "➕ 我都有呢張卡", callback_data: `addcard:${card.id}` },
                  { text: "🔥 最新優惠", callback_data: "promos:list" },
                ],
              ],
            },
          });
          return;
        }
      }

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
      trimmed === "/promos" ||
      trimmed === "/deals" ||
      trimmed === "🔥 最新優惠" ||
      trimmed === "最新優惠"
    ) {
      await this.sendLatestPromos(chatId, userId);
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
      const ch = this.getPromoChannelId();
      await this.callApi("sendMessage", {
        chat_id: chatId,
        text: toTelegramHtml(
          [
            `🆔 你嘅 Chat ID 係：\`${chatId}\``,
            `📢 目前綁定公開頻道：${ch ? `\`${ch}\`` : "未設定（可用 `/setchannel @頻道名` 綁定）"}`,
            "",
            `如要鎖定管理員權限，可喺 Railway / Render Variables 設定 \`ADMIN_CHAT_ID=${chatId}\`。`,
          ].join("\n")
        ),
        parse_mode: "HTML",
        reply_markup: MAIN_REPLY_KEYBOARD,
      });
      return;
    }

    // Admin commands: /scan, /radar, /pending, /setchannel, /initchannel, /channelkit, /mgm, /setref, /setcode, /setlink, /delref, /links, /refs, /stats
    if (
      trimmed === "/scan" ||
      trimmed === "/radar" ||
      trimmed === "/pending" ||
      trimmed === "/initchannel" ||
      trimmed === "/channelkit" ||
      trimmed === "/mgm" ||
      trimmed.startsWith("/setchannel") ||
      trimmed === "/stats" ||
      trimmed === "/links" ||
      trimmed === "/refs" ||
      trimmed.startsWith("/setlink") ||
      trimmed.startsWith("/setcode") ||
      trimmed.startsWith("/setref") ||
      trimmed.startsWith("/delref")
    ) {
      if (!this.isAdmin(chatId)) {
        await this.callApi("sendMessage", {
          chat_id: chatId,
          text: "⛔ 此指令只限管理員使用。",
        });
        return;
      }
      this.rememberAdminIfUnset(chatId);

      if (trimmed === "/mgm") {
        await this.sendMgmBulkTemplate(chatId);
        return;
      }

      if (trimmed === "/channelkit") {
        await this.sendChannelLaunchKit(chatId);
        return;
      }

      if (trimmed === "/initchannel") {
        const ch = this.getPromoChannelId();
        if (!ch) {
          await this.sendChannelLaunchKit(chatId);
          return;
        }
        await this.callApi("sendMessage", {
          chat_id: chatId,
          text: `🚀 正在幫頻道 ${ch} 自動發佈置頂開台 Post 及最新精選優惠…`,
        });
        const initRes = await this.initializeChannelContent(ch, { forceAll: true });
        await this.callApi("sendMessage", {
          chat_id: chatId,
          text: toTelegramHtml(
            initRes.ok
              ? `✅ *頻道開台完成！*\n• 頻道：\`${ch}\`\n• 已發佈開台介紹 Post${initRes.pinned ? "（已自動置頂 📌）" : ""}\n• 已鋪上 *${initRes.postedCount}* 則最新信用卡優惠！`
              : `⚠️ 發佈失敗：${initRes.error}\n請確認已將 \`@${this.botUsername}\` 加入頻道管理員並開啟「Post Messages」權限。`
          ),
          parse_mode: "HTML",
        });
        return;
      }

      if (trimmed.startsWith("/setchannel")) {
        const arg = trimmed.replace(/^\/setchannel\s*/i, "").trim();
        if (!arg) {
          await this.sendChannelLaunchKit(chatId);
          return;
        }
        if (["off", "none", "clear", "停用"].includes(arg.toLowerCase())) {
          this.db.setSetting("promo_channel_id", "");
          await this.callApi("sendMessage", {
            chat_id: chatId,
            text: "✅ 已停用 Telegram Channel 自動出 Post（審批後仍會上架 Bot 內「🔥 最新優惠」並出社交文案）。",
          });
          return;
        }
        this.db.setSetting("promo_channel_id", arg);
        await this.callApi("sendMessage", {
          chat_id: chatId,
          text: toTelegramHtml(
            `✅ 已綁定公開優惠 Channel：\`${arg}\`\n\n撳下面掣即可 **一鍵幫新頻道鋪滿置頂開台 Post ＋ 目前 5 則最新信用卡優惠** 👇`
          ),
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "🚀 一鍵鋪滿開台置頂 Post ＋ 5 則最新優惠",
                  callback_data: "initchannel",
                },
              ],
            ],
          },
        });
        return;
      }

      if (trimmed === "/scan" || trimmed === "/radar") {
        await this.callApi("sendMessage", {
          chat_id: chatId,
          text: "🔍 正在自動掃描全港最新信用卡優惠並精簡重點，請稍候約 5 秒…",
        });
        await this.runScanAndNotifyAdmin({
          triggerChatId: chatId,
          forceShowPending: true,
        });
        return;
      }

      if (trimmed === "/pending") {
        const pending = this.db.getPendingPromos(getTodayHkt(), 5);
        if (pending.length === 0) {
          await this.callApi("sendMessage", {
            chat_id: chatId,
            text: "✅ 目前冇待審批嘅優惠！輸入 /scan 可即時掃描最新優惠。",
          });
          return;
        }
        for (const p of pending) {
          await this.sendAdminPromoPreview(chatId, p);
        }
        return;
      }

      let reply = "";
      if (trimmed === "/stats") {
        reply = this.bot.clickStatsMessage();
      } else if (trimmed === "/links" || trimmed === "/refs") {
        reply = this.bot.listReferralLinksMessage();
      } else if (trimmed.startsWith("/delref")) {
        reply = this.bot.deleteReferralMessage(trimmed.replace(/^\/delref\s*/i, ""));
      } else if (trimmed.startsWith("/setcode")) {
        reply = this.bot.setReferralLinkMessage(
          trimmed.replace(/^\/setcode\s*/i, ""),
          "code"
        );
      } else if (trimmed.startsWith("/setref")) {
        reply = this.bot.setReferralLinkMessage(
          trimmed.replace(/^\/setref\s*/i, ""),
          "auto"
        );
      } else {
        reply = this.bot.setReferralLinkMessage(
          trimmed.replace(/^\/setlink\s*/i, ""),
          "link"
        );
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
    if (["優惠", "著數", "精選優惠", "今日優惠", "promos", "deals"].includes(lower)) {
      await this.sendLatestPromos(chatId, userId);
      return;
    }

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

  getAdminChatId() {
    const envAdmin = (process.env.ADMIN_CHAT_ID || "").trim();
    if (envAdmin) return envAdmin;
    return (this.db.getSetting("admin_chat_id") || "").trim();
  }

  rememberAdminIfUnset(chatId) {
    if (!(process.env.ADMIN_CHAT_ID || "").trim() && !this.db.getSetting("admin_chat_id")) {
      this.db.setSetting("admin_chat_id", String(chatId));
    }
  }

  isAdmin(chatId) {
    const adminId = this.getAdminChatId();
    if (!adminId) return true;
    return String(chatId) === adminId;
  }

  getPromoChannelId() {
    const envChannel = (process.env.PROMO_CHANNEL_ID || "").trim();
    if (envChannel) return envChannel;
    const saved = this.db.getSetting("promo_channel_id");
    if (saved !== null) return saved.trim();
    return DEFAULT_PROMO_CHANNEL;
  }

  buildLatestPromosInlineKeyboard(promos = []) {
    const rows = [];
    const badges = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"];
    promos.forEach((p, idx) => {
      rows.push([
        {
          text: `🧮 試算 ${badges[idx] || idx + 1} ${p.bankTag}（${p.sampleQuery}）`,
          callback_data: `dealcalc:${p.id}`,
        },
      ]);
    });

    const promosDeepLink = buildBotDeepLink(this.botUsername, "promos");
    const shareText = encodeURIComponent(
      "全港最新信用卡優惠精選懶人包！仲可以 1 秒計埋你手上邊張卡回贈最高："
    );
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(promosDeepLink)}&text=${shareText}`;

    const ch = this.getPromoChannelId();
    if (ch && ch.startsWith("@")) {
      rows.push([
        {
          text: `📢 訂閱每日著數 Channel (${ch})`,
          url: `https://t.me/${ch.slice(1)}`,
        },
      ]);
    }

    rows.push([
      { text: "➕ 加／減我嘅卡", callback_data: "banks:list" },
      { text: "📤 分享優惠榜", url: shareUrl },
    ]);
    return { inline_keyboard: rows };
  }

  buildAdminPreviewKeyboard(promo) {
    const hasChannel = Boolean(this.getPromoChannelId());
    return {
      inline_keyboard: [
        [
          {
            text: hasChannel
              ? "✅ 發佈 Channel ＋ 優惠專區"
              : "✅ 上架「🔥 最新優惠」",
            callback_data: `pubpromo:${promo.id}`,
          },
          { text: "❌ 略過", callback_data: `skippromo:${promo.id}` },
        ],
        [
          {
            text: "📱 出 Threads / IG / WA 吸流短文案",
            callback_data: `socpromo:${promo.id}`,
          },
        ],
      ],
    };
  }

  getPromoReferralInfo(promo) {
    if (!promo?.cardId) return null;
    const card = this.catalogue.getCardById(promo.cardId);
    if (!card) return null;
    return this.bot.getEffectiveReferral(card);
  }

  async sendMgmBulkTemplate(chatId) {
    const template = [
      "/setref",
      "Mox | code:填你嘅Mox碼 | 開戶迎新賺高達 $1,000",
      "bank:安信 | code:填OmyCard碼 | EarnMORE/WeWa 推薦額外回贈",
      "bank:AEON | code:填AEON碼 | App 填推薦碼享額外迎新",
      "bank:sim | code:填sim碼 | 申請填碼享推薦獎賞",
      "bank:滙豐 | https://填Reward+推薦連結 | 滙豐推薦親友額外獎賞錢",
      "bank:渣打 | https://填渣打推薦連結 | 渣打推薦親友額外回贈",
      "bank:Citi | https://填Citi推薦連結 | Citi 推薦親友迎新獎賞",
      "bank:DBS | https://填Card+推薦連結 | DBS 推薦親友迎新",
      "bank:美國運通 | https://填Amex推薦連結 | Amex 推薦額外里數/回贈",
      "bank:信銀國際 | code:填inMotion碼 | Motion 卡推薦迎新",
    ].join("\n");

    const html = [
      "🔑 <b>全港銀行 MGM 推薦碼／連結一鍵批量匯入範本</b>",
      "",
      "1️⃣ 單撳下面灰底文字即可複製成段範本",
      "2️⃣ 刪走你暫時未填嗰幾行，換入你自己嘅真 Code 或推薦 Link",
      "3️⃣ 直接貼返入呢個對話 Send 俾我，一次過自動套用晒全線銀行卡種！",
      "",
      `<code>${escapeHtml(template)}</code>`,
      "",
      "💡 亦可以隨時單獨加一張卡：<code>/setcode Mox 你嘅Code</code> 或 <code>/setlink Red https://...</code>，打 <code>/refs</code> 睇目前已生效清單。",
    ].join("\n");

    await this.callApi("sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
  }

  buildChannelPostKeyboard(promo) {
    const rows = [
      [
        {
          text: `🧮 一撳即計「${promo.sampleQuery}」邊張最抵`,
          url: buildBotDeepLink(this.botUsername, `deal_${promo.id}`),
        },
      ],
    ];

    if (promo.cardId) {
      const card = this.catalogue.getCardById(promo.cardId);
      if (card) {
        const shortName = card.name.zh.replace(/信用卡$|卡$/, "").trim();
        const hasPublicBase = Boolean((process.env.PUBLIC_BASE_URL || "").trim());
        const eff = this.bot.getEffectiveReferral(card);

        if (eff.referralCode) {
          rows.push([
            {
              text: `🔑 拎 ${shortName} 推薦碼＋迎新申請`,
              url: buildBotDeepLink(this.botUsername, `apply_${card.id}`),
            },
          ]);
        } else if (hasPublicBase && eff.url) {
          rows.push([
            {
              text: `🎁 立即申請 ${shortName}（賺迎新）`,
              url: this.bot.getTrackedUrl(card, "channel", `channel_${promo.id}`),
            },
          ]);
        } else {
          rows.push([
            {
              text: `🎁 查看 ${shortName} 迎新／申請`,
              url: buildBotDeepLink(this.botUsername, `apply_${card.id}`),
            },
          ]);
        }
      }
    }

    rows.push([
      {
        text: "🔥 睇全港最新信用卡優惠榜",
        url: buildBotDeepLink(this.botUsername, "promos"),
      },
    ]);

    return { inline_keyboard: rows };
  }

  async sendAdminPromoPreview(chatId, promo) {
    await this.callApi("sendMessage", {
      chat_id: chatId,
      text: toTelegramHtml(formatAdminPromoPreview(promo)),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: this.buildAdminPreviewKeyboard(promo),
    });
    this.db.markPromoNotified(promo.id);
  }

  async sendSocialCopyMessage(chatId, promo) {
    const refInfo = this.getPromoReferralInfo(promo);
    const { threadsCopy, whatsappCopy } = formatSocialTrafficCopy(
      promo,
      this.botUsername,
      this.getPromoChannelId(),
      refInfo
    );
    const html = [
      "📱 <b>即貼吸流短文案</b>（撳一下灰底文字即自動複製全文！）",
      "",
      "🧵 <b>Threads / IG / FB 懶人包版：</b>",
      `<code>${escapeHtml(threadsCopy)}</code>`,
      "",
      "🟢 <b>WhatsApp Channel / 群組版：</b>",
      `<code>${escapeHtml(whatsappCopy)}</code>`,
    ].join("\n");

    await this.callApi("sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
  }

  savePublishedSnapshot() {
    if (!this.publishedSnapshotPath) return;
    try {
      const active = this.db.getPublishedPromos(getTodayHkt(), 20);
      fs.writeFileSync(
        this.publishedSnapshotPath,
        JSON.stringify(
          {
            updated_at: new Date().toISOString(),
            promos: active,
          },
          null,
          2
        ) + "\n"
      );
    } catch {
      // Ignore on read-only filesystems
    }
  }

  async publishPromo(promoId) {
    const promo = this.db.getPromoById(promoId);
    if (!promo) return { ok: false, reason: "not_found" };

    let channelMessageId = null;
    let channelPosted = false;
    let channelError = null;
    const channelId = this.getPromoChannelId();
    const refInfo = this.getPromoReferralInfo(promo);

    if (channelId) {
      try {
        const sent = await this.callApi("sendMessage", {
          chat_id: channelId,
          text: toTelegramHtml(formatChannelPromoPost(promo, refInfo)),
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: this.buildChannelPostKeyboard(promo),
        });
        channelMessageId = sent?.message_id ? String(sent.message_id) : null;
        channelPosted = true;
      } catch (err) {
        channelError = err.message;
      }
    }

    const updated = this.db.updatePromoStatus(promoId, "published", channelMessageId);
    this.savePublishedSnapshot();

    return {
      ok: true,
      promo: updated,
      channelId,
      channelPosted,
      channelError,
    };
  }

  buildChannelWelcomePost() {
    const text = [
      "💳 *香港信用卡回贈・每日著數雷達*",
      "",
      "自動掃描全港 20 間銀行、73 張信用卡最新優惠，只揀真正高回贈著數，3 行睇晒重點、零廢話！",
      "",
      "✅ *即用最抵 vs 需登記* 分層顯示",
      "✅ *埋單 1 秒試算*（打句 `壽司郎 $600`、`日本旅行 $5000` 即計）",
      "✅ *自動扣減外幣手續費＋配對 Apple Pay / 八達通 / AlipayHK*",
      "",
      "👇 撳下面按鈕免費開啟信用卡回贈小助手，揀定你手頭有邊幾張卡：",
    ].join("\n");

    const markup = {
      inline_keyboard: [
        [
          {
            text: "🧮 免費開啟信用卡回贈計數 Bot",
            url: buildBotDeepLink(this.botUsername, "channel_pin"),
          },
        ],
        [
          {
            text: "🔥 睇全港最新信用卡優惠榜",
            url: buildBotDeepLink(this.botUsername, "promos"),
          },
        ],
      ],
    };

    return { text, markup };
  }

  async sendChannelLaunchKit(chatId) {
    const cur = this.getPromoChannelId();
    const suggestedName = "香港信用卡回贈・著數雷達";
    const suggestedBio = `每日精選香港20間銀行信用卡最新回贈、迎新同限時著數，3行睇晒重點！埋單1秒計邊張卡最抵 👉 @${this.botUsername}`;
    const suggestedHandle = "hk_card_radar";

    const html = [
      "📢 <b>30 秒開台懶人包（單撳灰底字即自動複製）</b>",
      `目前綁定頻道：${cur ? `<code>${escapeHtml(cur)}</code>` : "未綁定"}`,
      "",
      "1️⃣ 喺 Telegram 撳 <b>新增頻道 (New Channel)</b>，貼上：",
      `• 頻道名稱：<code>${escapeHtml(suggestedName)}</code>`,
      `• 頻道簡介：<code>${escapeHtml(suggestedBio)}</code>`,
      `• 公開連結（Public Link）：<code>${escapeHtml(suggestedHandle)}</code>（或 <code>hk_rebate_deals</code>）`,
      "",
      "2️⃣ 入頻道 <b>Administrators → Add Admin</b>，搜尋並加入：",
      `👉 <code>@${escapeHtml(this.botUsername)}</code>`,
      "",
      "✨ <b>一加完做 Admin，我會自動偵測並即刻幫你：</b>",
      "• 自動綁定頻道（唔使自己打指令）",
      "• 自動出開台介紹 Post 並置頂 📌",
      "• 自動鋪滿最新 5 則香港信用卡精選優惠！",
    ].join("\n");

    await this.callApi("sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(cur
        ? {
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: "🚀 一鍵鋪滿開台置頂 Post ＋ 5 則最新優惠",
                    callback_data: "initchannel",
                  },
                ],
              ],
            },
          }
        : {}),
    });
  }

  async initializeChannelContent(channelId, { forceAll = false } = {}) {
    if (!channelId) return { ok: false, error: "未設定頻道" };

    // Best-effort auto-fill channel description if bot has Change Channel Info permission
    try {
      await this.callApi("setChatDescription", {
        chat_id: channelId,
        description: `每日精選香港20間銀行信用卡最新回贈、迎新同限時著數，3行睇晒重點！埋單1秒計邊張卡最抵 👉 @${this.botUsername}`,
      });
    } catch {
      // Optional permission; ignore if disabled
    }

    let welcomeMsgId = null;
    let pinned = false;
    try {
      const welcome = this.buildChannelWelcomePost();
      const sentWelcome = await this.callApi("sendMessage", {
        chat_id: channelId,
        text: toTelegramHtml(welcome.text),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: welcome.markup,
      });
      welcomeMsgId = sentWelcome?.message_id || null;
    } catch (err) {
      return { ok: false, error: err.message };
    }

    if (welcomeMsgId) {
      try {
        await this.callApi("pinChatMessage", {
          chat_id: channelId,
          message_id: welcomeMsgId,
          disable_notification: true,
        });
        pinned = true;
      } catch {
        // Optional pin permission; ignore if disabled
      }
    }

    const activePromos = this.db.getPublishedPromos(getTodayHkt(), 5);
    // Post oldest -> newest so the highest/newest deal appears as the latest bottom post
    const ordered = [...activePromos].reverse();
    let postedCount = 0;

    for (const promo of ordered) {
      if (!forceAll && promo.channelMessageId) continue;
      try {
        const sent = await this.callApi("sendMessage", {
          chat_id: channelId,
          text: toTelegramHtml(formatChannelPromoPost(promo)),
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: this.buildChannelPostKeyboard(promo),
        });
        if (sent?.message_id) {
          this.db.updatePromoStatus(promo.id, "published", String(sent.message_id));
        }
        postedCount += 1;
      } catch (err) {
        console.warn(`[channelInit] Failed posting promo ${promo.id}: ${err.message}`);
      }
    }

    return { ok: true, welcomeMsgId, pinned, postedCount };
  }

  async handleMyChatMember(memberUpdate) {
    const chat = memberUpdate?.chat;
    const fromId = memberUpdate?.from?.id;
    const newStatus = memberUpdate?.new_chat_member?.status;
    if (!chat || chat.type !== "channel") return;

    if (fromId && !this.isAdmin(fromId)) {
      return;
    }
    if (fromId) {
      this.rememberAdminIfUnset(fromId);
    }

    const channelIdentifier = chat.username ? `@${chat.username}` : String(chat.id);

    if (newStatus === "left" || newStatus === "kicked") {
      const cur = this.getPromoChannelId();
      if (cur === channelIdentifier || cur === String(chat.id)) {
        this.db.setSetting("promo_channel_id", "");
      }
      return;
    }

    if (newStatus === "administrator") {
      this.db.setSetting("promo_channel_id", channelIdentifier);
      const alreadyInitFor = this.db.getSetting("channel_initialized_for");
      const notifyChatId = fromId || this.getAdminChatId();

      if (alreadyInitFor !== String(chat.id)) {
        this.db.setSetting("channel_initialized_for", String(chat.id));
        const initRes = await this.initializeChannelContent(channelIdentifier, {
          forceAll: true,
        });
        if (notifyChatId) {
          const channelLink = chat.username
            ? `https://t.me/${chat.username}`
            : `（私有頻道 ID：\`${chat.id}\`）`;
          await this.callApi("sendMessage", {
            chat_id: notifyChatId,
            text: toTelegramHtml(
              initRes.ok
                ? [
                    `🎉 *成功偵測並自動開好 Channel：「${chat.title || channelIdentifier}」！*`,
                    "",
                    `• 已自動綁定廣播頻道：\`${channelIdentifier}\``,
                    `• 已自動發佈開台介紹 Post${initRes.pinned ? "（並已置頂 📌）" : ""}`,
                    `• 已自動鋪上 *${initRes.postedCount}* 則最新香港信用卡精選優惠！`,
                    `• 頻道傳送門：${channelLink}`,
                    "",
                    "之後每逢掃描到新優惠，你撳一下 *「✅ 發佈 Channel ＋ 優惠專區」* 就會自動同步出 Post 引流返 Bot！",
                  ].join("\n")
                : `✅ 已自動綁定頻道 \`${channelIdentifier}\`，但自動出開台 Post 時遇到權限提示：${initRes.error}（請開啟 Post Messages 權限後打 \`/initchannel\`）。`
            ),
            parse_mode: "HTML",
            disable_web_page_preview: true,
          });
        }
      }
    }
  }

  async runScanAndNotifyAdmin({
    triggerChatId = null,
    forceShowPending = false,
    rawCandidates = null,
  } = {}) {
    const todayHkt = getTodayHkt();
    const scanRes = await scanAndDistillPromos({
      catalogue: this.catalogue,
      rawCandidates,
      todayHkt,
      maxResults: 8,
      fetchImpl: this.fetchImpl,
    });

    let newlyInserted = 0;
    for (const p of scanRes.promos) {
      if (this.db.insertScannedPromo(p, "pending")) {
        newlyInserted += 1;
      }
    }

    const targetChatId = triggerChatId || this.getAdminChatId();
    if (!targetChatId) {
      return { ...scanRes, newlyInserted, sentPreviews: 0 };
    }

    const toSend = forceShowPending
      ? this.db.getPendingPromos(todayHkt, 5)
      : this.db.getUnnotifiedPendingPromos(todayHkt, 5);

    if (triggerChatId) {
      const ch = this.getPromoChannelId();
      await this.callApi("sendMessage", {
        chat_id: triggerChatId,
        text: toTelegramHtml(
          [
            `📡 *優惠雷達掃描完成*`,
            `• 掃描文章：*${scanRes.scannedCount}* 篇 → 提煉有效優惠：*${scanRes.matchedCount}* 則（新增 *${newlyInserted}* 則）`,
            `• 廣播頻道：${ch ? `\`${ch}\`` : "未綁定（直接上架 Bot「🔥 最新優惠」，可用 `/setchannel @頻道名` 綁定）"}`,
            toSend.length > 0
              ? `👇 以下係最高分嘅 *${toSend.length}* 則待審批優惠，可逐張揀或撳下面一鍵全部上架：`
              : "✅ 目前最新精選優惠已經全部上架 Bot「🔥 最新優惠」專區！",
          ].join("\n")
        ),
        parse_mode: "HTML",
        ...(toSend.length > 0
          ? {
              reply_markup: {
                inline_keyboard: [
                  [
                    {
                      text: `🚀 一鍵全部上架「🔥 最新優惠」（${toSend.length} 則）`,
                      callback_data: "puballpromos",
                    },
                  ],
                ],
              },
            }
          : {
              reply_markup: {
                inline_keyboard: [
                  [{ text: "🔥 查看 Bot 內最新優惠專區", callback_data: "promos:list" }],
                ],
              },
            }),
      });
    }

    for (const p of toSend) {
      await this.sendAdminPromoPreview(targetChatId, p);
    }

    return { ...scanRes, newlyInserted, sentPreviews: toSend.length };
  }

  buildActionInlineKeyboard(
    recommendedCards = [],
    userId = "anon",
    source = "spend",
    activePromo = null
  ) {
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

    const shareTargetUrl = activePromo
      ? buildBotDeepLink(this.botUsername, `deal_${activePromo.id}`)
      : `https://t.me/${this.botUsername}`;
    const shareText = encodeURIComponent(
      activePromo
        ? `${activePromo.headline} — ${activePromo.rewardSummary}！一撳即計你手頭邊張卡最抵：`
        : "呢個香港信用卡回贈 Bot 好方便！埋單前打句「壽司郎 $600」即刻計晒即用最抵＋需登記回贈，仲識提今日帶咩卡："
    );
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(shareTargetUrl)}&text=${shareText}`;

    rows.push([
      { text: "🔥 最新優惠", callback_data: "promos:list" },
      { text: "🎒 今日帶咩卡", callback_data: "carry:scene:daily" },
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

    if (data === "promos:list") {
      await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      await this.sendLatestPromos(chatId, userId);
      return;
    }

    if (data.startsWith("dealcalc:")) {
      const promoId = data.slice("dealcalc:".length).trim();
      await this.callApi("answerCallbackQuery", {
        callback_query_id: cb.id,
        text: "🧮 正在即場計算最抵信用卡…",
      });
      await this.sendPromoLanding(chatId, userId, promoId, "bot_promos");
      return;
    }

    if (data.startsWith("addcard:")) {
      const cardId = data.slice("addcard:".length).trim();
      const card = this.catalogue.getCardById(cardId);
      if (card) {
        this.db.addUserCard(userId, card.id);
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: `✅ 已將 ${card.name.zh} 加入你嘅銀包！`,
        });
      } else {
        await this.callApi("answerCallbackQuery", { callback_query_id: cb.id });
      }
      return;
    }

    if (
      data === "initchannel" ||
      data === "puballpromos" ||
      data.startsWith("pubpromo:") ||
      data.startsWith("skippromo:") ||
      data.startsWith("socpromo:")
    ) {
      if (!this.isAdmin(chatId)) {
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: "⛔ 只限管理員操作",
        });
        return;
      }
      this.rememberAdminIfUnset(chatId);

      if (data === "initchannel") {
        const ch = this.getPromoChannelId();
        if (!ch) {
          await this.callApi("answerCallbackQuery", {
            callback_query_id: cb.id,
            text: "請先將 Bot 加入頻道管理員！",
          });
          await this.sendChannelLaunchKit(chatId);
          return;
        }
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: "🚀 正在鋪滿開台置頂 Post ＋ 5 則最新優惠…",
        });
        const initRes = await this.initializeChannelContent(ch, { forceAll: true });
        await this.callApi("sendMessage", {
          chat_id: chatId,
          text: toTelegramHtml(
            initRes.ok
              ? `✅ *頻道開台完成！*\n• 頻道：\`${ch}\`\n• 已發佈開台介紹 Post${initRes.pinned ? "（已自動置頂 📌）" : ""}\n• 已鋪上 *${initRes.postedCount}* 則最新信用卡優惠！`
              : `⚠️ 發佈失敗：${initRes.error}\n請確認已將 \`@${this.botUsername}\` 加入頻道管理員並開啟「Post Messages」權限。`
          ),
          parse_mode: "HTML",
        });
        return;
      }

      if (data === "puballpromos") {
        const pending = this.db.getPendingPromos(getTodayHkt(), 5);
        let count = 0;
        for (const p of pending) {
          const res = await this.publishPromo(p.id);
          if (res.ok) count += 1;
        }
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: `✅ 已一鍵上架 ${count} 則優惠至「🔥 最新優惠」專區！`,
        });
        await this.sendLatestPromos(chatId, userId);
        return;
      }

      if (data.startsWith("socpromo:")) {
        const promoId = data.slice("socpromo:".length).trim();
        const promo = this.db.getPromoById(promoId);
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: promo ? "📱 已生成 Threads / IG / WA 短文案" : "搵唔到呢則優惠",
        });
        if (promo) {
          await this.sendSocialCopyMessage(chatId, promo);
        }
        return;
      }

      if (data.startsWith("skippromo:")) {
        const promoId = data.slice("skippromo:".length).trim();
        const promo = this.db.updatePromoStatus(promoId, "skipped");
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: "⏭️ 已略過此優惠",
        });
        if (promo && messageId) {
          await this.callApi("editMessageText", {
            chat_id: chatId,
            message_id: messageId,
            text: toTelegramHtml(`⏭️ *【已略過】* ${promo.headline}`),
            parse_mode: "HTML",
            disable_web_page_preview: true,
          });
        }
        return;
      }

      if (data.startsWith("pubpromo:")) {
        const promoId = data.slice("pubpromo:".length).trim();
        const pubRes = await this.publishPromo(promoId);
        if (!pubRes.ok) {
          await this.callApi("answerCallbackQuery", {
            callback_query_id: cb.id,
            text: "搵唔到呢則優惠",
          });
          return;
        }
        await this.callApi("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: pubRes.channelPosted
            ? "✅ 已發佈至 Channel ＋ Bot 優惠榜！"
            : "✅ 已上架 Bot「🔥 最新優惠」！",
        });

        const channelNote = pubRes.channelPosted
          ? `📢 已自動出 Post 至頻道：\`${pubRes.channelId}\``
          : pubRes.channelError
            ? `⚠️ 頻道發佈失敗（${pubRes.channelError}），但已上架 Bot「🔥 最新優惠」`
            : "📢 未設定公開頻道（可用 `/setchannel @頻道名` 綁定），已上架 Bot「🔥 最新優惠」";

        if (messageId) {
          await this.callApi("editMessageText", {
            chat_id: chatId,
            message_id: messageId,
            text: toTelegramHtml(
              [
                `✅ *【已正式發佈】*`,
                `🔥 *${pubRes.promo.headline}*`,
                `💰 ${pubRes.promo.rewardSummary}`,
                channelNote,
              ].join("\n")
            ),
            parse_mode: "HTML",
            disable_web_page_preview: true,
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: "📱 重新出 Threads / IG / WA 短文案",
                    callback_data: `socpromo:${pubRes.promo.id}`,
                  },
                ],
              ],
            },
          });
        }

        await this.sendSocialCopyMessage(chatId, pubRes.promo);
        return;
      }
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
    } else if (update.my_chat_member) {
      await this.handleMyChatMember(update.my_chat_member);
    }
  }

  async startPolling() {
    const me = await this.callApi("getMe");
    if (me?.username) {
      this.botUsername = me.username;
      this.db.setSetting("bot_username", me.username);
    }
    await this.callApi("deleteWebhook", { drop_pending_updates: false });
    await this.callApi("setMyCommands", {
      commands: [
        { command: "start", description: "開啟信用卡回贈小助手選單" },
        { command: "promos", description: "🔥 全港最新信用卡優惠精選" },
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
          allowed_updates: ["message", "callback_query", "my_chat_member"],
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

function scheduleDailyHktReload(catalogue, cardsUrl, tgBot = null) {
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
      if (tgBot) {
        await tgBot.runScanAndNotifyAdmin();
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

function schedulePromoRadar(tgBot) {
  const hours = Math.max(1, Number(process.env.PROMO_SCAN_INTERVAL_HOURS || 6));
  const intervalMs = hours * 3600 * 1000;

  // Initial background scan shortly after boot (pushes previews if ADMIN_CHAT_ID is known)
  setTimeout(() => {
    tgBot
      .runScanAndNotifyAdmin()
      .then((r) =>
        console.log(
          `[promoRadar] Initial scan: ${r.matchedCount} promos (${r.newlyInserted} new, ${r.sentPreviews} sent to admin)`
        )
      )
      .catch((err) => console.warn(`[promoRadar] Initial scan warning: ${err.message}`));
  }, 8000).unref();

  setInterval(() => {
    tgBot
      .runScanAndNotifyAdmin()
      .then((r) =>
        console.log(
          `[promoRadar] Periodic scan: ${r.matchedCount} promos (${r.newlyInserted} new, ${r.sentPreviews} sent to admin)`
        )
      )
      .catch((err) => console.warn(`[promoRadar] Periodic scan warning: ${err.message}`));
  }, intervalMs).unref();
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
  if (fs.existsSync(PUBLISHED_SNAPSHOT_PATH)) {
    try {
      const snap = JSON.parse(fs.readFileSync(PUBLISHED_SNAPSHOT_PATH, "utf8"));
      if (Array.isArray(snap?.promos)) {
        const seeded = db.seedPublishedPromos(snap.promos, getTodayHkt());
        if (seeded > 0) console.log(`Seeded ${seeded} published promos from snapshot`);
      }
    } catch (err) {
      console.warn(`Snapshot seed skipped: ${err.message}`);
    }
  }

  const botHandler = new CardBotHandler({ db, catalogue });
  const tgBot = new TelegramCardBot({
    token,
    db,
    catalogue,
    botHandler,
    publishedSnapshotPath: PUBLISHED_SNAPSHOT_PATH,
  });

  const cardsUrl = (process.env.CARDS_JSON_URL || "").trim();
  if (cardsUrl) {
    catalogue
      .reloadFromUrl(cardsUrl)
      .then((n) => console.log(`Loaded ${n} cards from CARDS_JSON_URL`))
      .catch((err) => console.warn(`Initial CARDS_JSON_URL load failed (using local file): ${err.message}`));
  }
  scheduleDailyHktReload(catalogue, cardsUrl, tgBot);
  schedulePromoRadar(tgBot);

  // Health-check, Matte-Titanium Web Portal, WhatsApp /webhook & /go/<cardId> server
  const { createWebPortalHandler } = await import("./webPortal.js");
  const waWebhook = createWhatsAppWebhookHandler({ botHandler, db, catalogue });
  const webPortal = createWebPortalHandler({
    db,
    catalogue,
    botHandler,
    getBotUsername: () => tgBot.botUsername,
    getChannelId: () => tgBot.getPromoChannelId(),
  });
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

          // 3. Public Matte-Titanium Web Portal & JSON APIs (/, /deals, /api/*, /assets/*)
          if (await webPortal(req, res, reqUrl)) {
            return;
          }
        } catch (err) {
          console.error("HTTP handler error:", err.message);
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            status: "ok",
            mode: "telegram_whatsapp_web",
            whatsapp_configured: waWebhook.isConfigured(),
            cards_loaded: catalogue.getAllCards().length,
            last_updated: catalogue.meta?.last_updated || null,
          })
        );
      })
      .listen(port, "0.0.0.0", () => {
        console.log(`Web Portal, Health, WhatsApp /webhook & /go/ listening on 0.0.0.0:${port}`);
      });
  }

  tgBot.startPolling();
}
