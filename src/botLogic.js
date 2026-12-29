import {
  CATEGORY_LABELS,
  PAYMENT_METHODS,
  ALL_PAYMENT_METHOD_KEYS,
  formatPaymentMethods,
  parseSpendQuery,
  rankCardsForSpend,
  rankSplitForSpend,
  recommendNewCardsForSpend,
  recommendPortfolioGaps,
  recommendCarryToday,
} from "./rebateEngine.js";
import { searchMerchants, listMerchantCategories } from "./merchantCatalogue.js";
import { getTodayHkt } from "./promoRadar.js";

function pct(rate) {
  return `${Number((rate * 100).toFixed(2))}%`;
}

function hkd(amount) {
  return `$${Number(amount.toFixed(2))}`;
}

function shortPayText(methods = []) {
  if (!methods || methods.length === 0) return "";
  const compact = methods.map((m) =>
    m === "contactless"
      ? "拍卡"
      : m === "apple_pay"
        ? "Apple Pay"
        : m === "google_pay"
          ? "Google Pay"
          : m === "octopus"
            ? "八達通"
            : m === "alipay"
              ? "AlipayHK"
              : m === "unionpay_app"
                ? "雲閃付"
                : m === "wechat_pay"
                  ? "WeChat Pay"
                  : m
  );
  if (compact.length > 4) return "";
  return compact.join(" / ");
}

function shortNote(note, maxLen = 58) {
  const s = String(note || "").trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
}

const DIVIDER = "──────────";

export class CardBotHandler {
  constructor({ db, catalogue }) {
    this.db = db;
    this.catalogue = catalogue;
  }

  handleMessage(userId, rawText) {
    const text = String(rawText || "").trim();
    if (!text) return this.helpMessage(userId);

    const lower = text.toLowerCase();

    // 1. Help / Menu
    if (
      ["hi", "hello", "help", "menu", "start", "你好", "幫手", "目錄", "點用"].includes(
        lower
      )
    ) {
      return this.helpMessage(userId);
    }

    // 2. List banks
    if (["銀行", "睇銀行", "所有銀行", "卡庫", "所有卡", "睇卡"].includes(lower)) {
      return this.listBanksMessage();
    }

    // 3. View my wallet
    if (["我嘅卡", "我的卡", "銀包", "卡組", "my cards", "cards"].includes(lower)) {
      return this.myCardsMessage(userId);
    }

    // 3b. Payment methods view / set: "付款方式" or "付款方式 Apple Pay, 感應式, 八達通" or "付款方式 重設"
    if (["付款方式", "支付方式", "設定付款方式", "pay"].includes(lower)) {
      return this.paymentMethodsMessage(userId);
    }
    const pmMatch = text.match(/^(?:付款方式|支付方式|設定付款方式)\s+(.+)$/i);
    if (pmMatch) {
      return this.setPaymentMethodsMessage(userId, pmMatch[1]);
    }

    // 3c. Carry today: "今日帶咩卡" or "今日帶咩卡 去日本"
    if (["今日帶咩卡", "帶咩卡", "今日帶卡", "carry"].includes(lower)) {
      return this.carryTodayMessage(userId, "daily");
    }
    const carryMatch = text.match(/^(?:今日帶咩卡|帶咩卡|今日帶卡)\s+(.+)$/i);
    if (carryMatch) {
      return this.carryTodayMessage(userId, "daily", carryMatch[1].trim());
    }

    // 4. Clear wallet
    if (["清空卡", "清空銀包", "reset"].includes(lower)) {
      this.db.clearUserCards(userId);
      return "✅ 已清空你嘅信用卡組合。隨時輸入「加卡 滙豐Red, 渣打Smart」重新加入！";
    }

    // 5. Add cards: "加卡 red, smart, wakuwaku" or "我有 red, earnmore"
    const addMatch = text.match(/^(?:加卡|新增卡?|我有|add)\s+(.+)$/i);
    if (addMatch) {
      return this.addCardsMessage(userId, addMatch[1]);
    }

    // 6. Remove card: "刪卡 red"
    const removeMatch = text.match(/^(?:刪卡|刪除卡?|移除卡?|remove|del)\s+(.+)$/i);
    if (removeMatch) {
      return this.removeCardMessage(userId, removeMatch[1]);
    }

    // 6b. Set selectable bonus: "設定 VS 賞滋味" / "設定 白金 賞世界"
    const setBonusMatch = text.match(/^(?:設定|設置|揀獎賞|set)\s+(.+)$/i);
    if (setBonusMatch) {
      return this.setCardBonusMessage(userId, setBonusMatch[1]);
    }

    // 7. Search cards by bank or keyword: "搵卡 滙豐" or "查卡 渣打"
    const searchMatch = text.match(/^(?:搵卡|查卡|搜尋|search)\s+(.+)$/i);
    if (searchMatch) {
      return this.searchCardsMessage(searchMatch[1]);
    }

    // 8. Portfolio recommendation: "推介" / "有咩卡好" / "開邊張卡"
    if (
      /^(?:推介|推薦|有咩卡好|開邊張卡|申請邊張|recommend)/i.test(text)
    ) {
      return this.portfolioRecommendMessage(userId);
    }

    // 8b. Latest curated promos: "最新優惠" / "優惠" / "著數" / "promos"
    if (
      ["最新優惠", "優惠", "著數", "精選優惠", "今日優惠", "promos", "deals"].includes(lower)
    ) {
      return this.latestPromosMessage(userId);
    }

    // 8c. HK merchant directory & auto-categorization list: "商戶" / "店舖" / "商戶 超市"
    if (
      ["商戶", "店舖", "店鋪", "商店", "商戶分類", "店舖分類", "merchants", "/merchants", "stores"].includes(
        lower
      )
    ) {
      return this.listMerchantsMessage();
    }
    const merchantMatch = text.match(/^(?:商戶|店舖|店鋪|商店|merchants|\/merchants)\s+(.+)$/i);
    if (merchantMatch) {
      return this.listMerchantsMessage(merchantMatch[1].trim());
    }

    // 9. Direct bank name shortcut (e.g. user just sends "滙豐" or "HSBC")
    const bankCards = this.catalogue.getCardsByBank(text);
    if (bankCards.length > 0 && text.length <= 12) {
      return this.formatBankCards(text, bankCards);
    }

    // 10. Default: Treat as a spending query ("百佳買 $400", "日本旅行 $5000", "食壽司郎 $600")
    return this.spendAdviceMessage(userId, text);
  }

  helpMessage(userId) {
    const count = this.db.getUserCardIds(userId).length;
    const totalCatalogue = this.catalogue.getAllCards().length;
    return [
      "💳 *香港信用卡回贈小助手*",
      `收錄 ${totalCatalogue} 張卡｜你目前有 ${count} 張卡`,
      "",
      DIVIDER,
      "🛍️ *直接輸入消費即計最抵*",
      "• `壽司郎 $600`",
      "• `百佳買 $400`",
      "• `手機付款 $500`",
      "• `網購 $1500`",
      "• `日本旅行 $5000`",
      "",
      DIVIDER,
      "📱 *快捷鍵一覽*",
      "• *🔥 最新優惠* — 每日精選全港最新信用卡著數",
      "• *🏪 商戶分類* — 睇香港常用店舖名單同自動分類",
      "• *🎒 今日帶咩卡* — 記錄電話／隨身卡＋建議帶邊張",
      "• *👛 我嘅卡* — 睇銀包同設定自選獎賞",
      "• *➕ 加／減卡* — 撳銀行逐張剔選",
      "• *💳 付款方式* — 預設 Apple/Google Pay、八達通等",
      "• *🌟 新卡推介* — 睇卡組缺口推介",
    ].join("\n");
  }

  listMerchantsMessage(filterText = "") {
    const raw = String(filterText || "").trim();
    const catAliases = [
      { key: "dining", kws: ["餐飲", "食飯", "食", "餐廳", "外賣", "dining"] },
      { key: "supermarket", kws: ["超市", "便利店", "藥妝", "買餸", "supermarket"] },
      { key: "online", kws: ["網購", "網店", "家電", "電器", "online"] },
      { key: "travel", kws: ["旅遊", "旅行", "機票", "酒店", "travel"] },
      { key: "entertainment", kws: ["娛樂", "睇戲", "戲院", "串流", "打機", "entertainment"] },
      { key: "transport", kws: ["交通", "入油", "泊車", "充電", "transport"] },
      { key: "medical", kws: ["醫療", "醫生", "診所", "醫院", "medical"] },
      { key: "fitness", kws: ["健身", "運動", "gym", "fitness"] },
      { key: "overseas", kws: ["海外", "日本", "韓國", "外幣", "內地", "overseas"] },
      { key: "local_retail", kws: ["本地零售", "百貨", "商場", "零售", "local_retail"] },
    ];

    if (!raw) {
      const cats = listMerchantCategories(CATEGORY_LABELS);
      const total = cats.reduce((acc, c) => acc + c.count, 0);
      const lines = [
        `🏪 *香港常用商戶自動分類（共 ${total} 間代表商戶）*`,
        "",
      ];
      for (const c of cats) {
        const sample = searchMerchants({ category: c.key })
          .slice(0, 6)
          .map((m) => m.name.replace(/\s*\(.*?\)\s*/g, "").split(" ")[0])
          .join("、");
        lines.push(`• *${c.label}*（${c.count}）：${sample}…`);
      }
      lines.push(
        "",
        "👉 打 `商戶 超市`、`商戶 餐飲` 或 `商戶 壽司` 睇詳細名單，或直接打店名＋金額（例如 `7仔 $50`）即計！"
      );
      return lines.join("\n");
    }

    const matchedCat = catAliases.find((a) =>
      a.kws.some((kw) => raw.toLowerCase() === kw || raw.toLowerCase().includes(kw))
    );
    const results = matchedCat
      ? searchMerchants({ category: matchedCat.key })
      : searchMerchants({ query: raw });

    if (results.length === 0) {
      return `❓ 暫時搵唔到「${raw}」相關商戶。你可以直接輸入「${raw} $500」試算，或打 \`商戶\` 睇全部分類。`;
    }

    const heading = matchedCat
      ? `🏪 *${CATEGORY_LABELS[matchedCat.key]}*（${results.length} 間）`
      : `🔍 *搜尋商戶「${raw}」*（${results.length} 間）`;

    const lines = [
      heading,
      "",
      ...results.map((m) => {
        const catLabel = CATEGORY_LABELS[m.category] || m.category;
        const ex = `${m.name.split(" ")[0]} $${m.defaultAmount || 500}`;
        return `• *${m.name}*（${catLabel}）— 試算：\`${ex}\``;
      }),
    ];
    return lines.join("\n");
  }

  listBanksMessage() {
    const banks = this.catalogue.listBanks();
    const lines = [
      `🏦 *全港已收錄銀行（共 ${this.catalogue.getAllCards().length} 張卡）*`,
      "",
      ...banks.map((b, i) => `${i + 1}. ${b.zh} (${b.en}) — ${b.count} 張`),
      "",
      "👉 直接回覆銀行名（例如 `滙豐`）即可查看。",
    ];
    return lines.join("\n");
  }

  formatBankCards(query, cards) {
    const lines = [
      `🔍 *「${query}」信用卡（${cards.length} 張）*`,
      "",
      ...cards.map(
        (c, i) =>
          `${i + 1}. *${c.name.zh}*（${c.annual_fee}）\n   ${shortNote(c.highlights, 65)}\n`
      ),
      "👉 回覆 `加卡 卡名` 即可加入銀包。",
    ];
    return lines.join("\n").replace(/\n{3,}/g, "\n\n");
  }

  searchCardsMessage(query) {
    const matches = this.catalogue.searchCards(query);
    if (matches.length === 0) {
      return `搵唔到同「${query}」相關嘅信用卡 😅\n試下輸入 \`銀行\` 睇下已收錄嘅銀行清單。`;
    }
    return this.formatBankCards(query, matches.slice(0, 10));
  }

  myCardsMessage(userId) {
    const cardIds = this.db.getUserCardIds(userId);
    const pmState = this.db.getUserPaymentMethods(userId, ALL_PAYMENT_METHOD_KEYS);
    const pmLine = pmState.configured
      ? `💳 *付款方式：*${formatPaymentMethods(pmState.methods) || "未啟用"}`
      : "💳 *付款方式：*全部啟用";

    if (cardIds.length === 0) {
      return [
        "👛 *我嘅信用卡*",
        "",
        "你仲未加入任何信用卡 💳",
        "撳下面 *「➕ 加／減卡」* 或輸入 `加卡 Red, Smart, EarnMORE`！",
        "",
        pmLine,
      ].join("\n");
    }

    const bonuses = this.db.getUserCardBonuses(userId);
    const carryMap = this.db.getUserCardCarryMap(userId);
    const cards = cardIds
      .map((id) => this.catalogue.getCardById(id))
      .filter(Boolean);

    const cardLines = cards.map((c, i) => {
      const st = carryMap[c.id];
      const tag =
        st?.inPhone && st?.carryPhysical
          ? " `📱+👛`"
          : st?.inPhone
            ? " `📱電話`"
            : st?.carryPhysical
              ? " `👛隨身`"
              : "";
      let extra = "";
      if (c.selectable_bonus) {
        const chosenKey = bonuses[c.id];
        const opt = c.selectable_bonus.options.find((o) => o.key === chosenKey);
        extra = opt
          ? `\n   🎯 ${opt.label}`
          : "\n   ⚠️ 未設定最紅自主獎賞（撳下面掣設定）";
      }
      return `${i + 1}. *${c.name.zh}*${tag}${extra}`;
    });

    return [
      `👛 *我嘅信用卡（${cards.length} 張）*`,
      "",
      ...cardLines,
      "",
      DIVIDER,
      pmLine,
      "💬 直接打字問消費（例如 `壽司郎 $600`）即計最抵！",
    ].join("\n");
  }

  paymentMethodsMessage(userId) {
    const pmState = this.db.getUserPaymentMethods(userId, ALL_PAYMENT_METHOD_KEYS);
    const enabledSet = new Set(pmState.methods);
    const lines = [
      "💳 *你嘅常用付款方式設定*",
      pmState.configured
        ? "以下係你目前啟用嘅付款方式（計回贈時只會計你用得到嘅方式同卡）："
        : "目前預設啟用全部付款方式；你可以剔走唔用嘅方式（例如 Android 用家可以熄咗 Apple Pay）：",
      "",
      ...PAYMENT_METHODS.map(
        (m) => `${enabledSet.has(m.key) ? "✅" : "⬜"} ${m.label}`
      ),
      "",
      "👉 用文字設定範例：`付款方式 感應式, Apple Pay, 八達通, 支付寶` 或 `付款方式 全部`",
    ];
    return lines.join("\n");
  }

  setPaymentMethodsMessage(userId, rawArgs) {
    const lower = String(rawArgs || "").toLowerCase();
    if (["全部", "重設", "reset", "all"].some((kw) => lower === kw)) {
      this.db.resetUserPaymentMethods(userId);
      return "✅ 已重設為啟用全部付款方式！";
    }
    const aliasMap = [
      { key: "contactless", kws: ["感應式", "拍卡", "contactless", "實體卡"] },
      { key: "apple_pay", kws: ["apple pay", "applepay", "apple"] },
      { key: "google_pay", kws: ["google pay", "googlepay", "gpay", "google"] },
      { key: "octopus", kws: ["八達通", "octopus"] },
      { key: "alipay", kws: ["支付寶", "alipayhk", "alipay"] },
      { key: "unionpay_app", kws: ["雲閃付", "unionpay"] },
      { key: "wechat_pay", kws: ["wechat", "微信"] },
    ];
    const picked = aliasMap
      .filter((entry) => entry.kws.some((kw) => lower.includes(kw)))
      .map((entry) => entry.key);
    if (picked.length === 0) {
      return "搵唔到對應嘅付款方式 😅\n可選：感應式、Apple Pay、Google Pay、八達通、支付寶、雲閃付、WeChat Pay（或輸入 `付款方式 全部`）。";
    }
    this.db.setUserPaymentMethods(userId, picked, ALL_PAYMENT_METHOD_KEYS);
    return `✅ 已更新你嘅付款方式：*${formatPaymentMethods(picked)}*\n之後問消費回贈會自動按呢啲方式同各卡支援情況計算！`;
  }

  carryTodayMessage(userId, scenarioKey = "daily", customQuery = null) {
    const ownedIds = this.db.getUserCardIds(userId);
    if (ownedIds.length === 0) {
      return [
        "🎒 *今日帶咩卡*",
        "",
        "你仲未加入任何信用卡 💳",
        "請先撳 *「➕ 加／減卡」* 加入你手上嘅卡！",
      ].join("\n");
    }

    const ownedCards = ownedIds
      .map((id) => this.catalogue.getCardById(id))
      .filter(Boolean);
    const carryMap = this.db.getUserCardCarryMap(userId);
    const userBonuses = this.db.getUserCardBonuses(userId);
    const pmState = this.db.getUserPaymentMethods(userId, ALL_PAYMENT_METHOD_KEYS);

    const inPhoneCards = ownedCards.filter((c) => carryMap[c.id]?.inPhone);
    const physicalCards = ownedCards.filter((c) => carryMap[c.id]?.carryPhysical);

    const scenarioLabels = {
      daily: "日常出街",
      dining: "出街食飯",
      supermarket: "行超市買餸",
      travel: "去旅行／海外",
    };
    const titleScene = customQuery || scenarioLabels[scenarioKey] || scenarioLabels.daily;

    const { shouldCarryPhysical, phoneReady } = recommendCarryToday(
      ownedCards,
      carryMap,
      userBonuses,
      { userPaymentMethods: pmState.methods, scenarioKey, customQuery }
    );

    const lines = [
      `🎒 *今日帶咩卡* · ${titleScene}`,
      "",
      `📱 *已入電話（${inPhoneCards.length} 張）：*${
        inPhoneCards.length > 0
          ? inPhoneCards.map((c) => c.name.zh).join("、")
          : "未設定"
      }`,
      `👛 *隨身拎住（${physicalCards.length} 張）：*${
        physicalCards.length > 0
          ? physicalCards.map((c) => c.name.zh).join("、")
          : "未設定"
      }`,
    ];

    let hasPhoneTip = false;

    if (shouldCarryPhysical.length > 0) {
      lines.push("", DIVIDER, "👛 *建議隨身帶實體卡*");
      for (const item of shouldCarryPhysical) {
        const bagTag = item.carryPhysical ? "✅ 已喺銀包" : "⚠️ 記得帶";
        const physNote = item.needsPhysicalOnly ? "\n   💳 需實體拍卡／八達通" : "";
        if (item.canAddToPhone && !item.inPhone && !item.needsPhysicalOnly) {
          hasPhoneTip = true;
        }
        lines.push(
          "",
          `• *${item.card.name.zh}*（${bagTag}）\n   ${item.reasons.join(" · ")}${physNote}`
        );
      }
    }

    if (phoneReady.length > 0) {
      lines.push("", DIVIDER, "📱 *電話已經夠用（唔使帶實體卡）*");
      for (const item of phoneReady) {
        lines.push(
          "",
          `• *${item.card.name.zh}*\n   ${item.reasons.join(" · ")}`
        );
      }
    }

    if (hasPhoneTip) {
      lines.push(
        "",
        "💡 貼士：支援 Apple/Google Pay 嘅卡入落電話，之後就唔使帶實體卡！"
      );
    }

    if (shouldCarryPhysical.length === 0 && phoneReady.length === 0) {
      lines.push("", "暫時未搵到對應你所選付款方式嘅卡，請檢查「💳 付款方式」。");
    }

    return lines.join("\n").replace(/\n{3,}/g, "\n\n");
  }

  setCardBonusMessage(userId, rawArgs) {
    const lower = rawArgs.toLowerCase();
    const bonusKeywords = [
      { key: "dining", kws: ["賞滋味", "餐飲", "食飯", "dining"] },
      { key: "overseas", kws: ["賞世界", "海外", "外幣", "旅遊", "overseas"] },
      { key: "supermarket", kws: ["賞家居", "超市", "家居", "supermarket"] },
      { key: "local_retail", kws: ["賞購物", "賞品味", "購物", "百貨", "品味", "retail"] },
      { key: "entertainment", kws: ["賞享受", "賞生活", "娛樂", "消閒", "生活", "entertainment"] },
    ];

    const matchedBonus = bonusKeywords.find((b) =>
      b.kws.some((kw) => lower.includes(kw))
    );
    if (!matchedBonus) {
      return "請指定「最紅自主獎賞」類別，例如：\n• `設定 VS 賞滋味`\n• `設定 VS 賞世界`\n• `設定 VS 賞家居`\n• `設定 VS 賞購物`\n• `設定 VS 賞享受`";
    }

    const ownedIds = this.db.getUserCardIds(userId);
    const selectableOwned = ownedIds
      .map((id) => this.catalogue.getCardById(id))
      .filter((c) => c && c.selectable_bonus);

    let targetCard = null;
    if (lower.includes("白金") || lower.includes("platinum")) {
      targetCard = this.catalogue.getCardById("hsbc_platinum");
    } else if (lower.includes("vs") || lower.includes("signature")) {
      targetCard = this.catalogue.getCardById("hsbc_vs");
    } else if (selectableOwned.length > 0) {
      targetCard = selectableOwned[0];
    } else {
      targetCard = this.catalogue.getCardById("hsbc_vs");
    }

    this.db.addUserCard(userId, targetCard.id);
    this.db.setCardBonus(userId, targetCard.id, matchedBonus.key);
    const opt = targetCard.selectable_bonus.options.find(
      (o) => o.key === matchedBonus.key
    );
    return `✅ 已為 *${targetCard.name.zh}* 設定自選 5X 獎賞為：*${opt.label}*（該類別回贈將以 *${(targetCard.selectable_bonus.chosen_rate * 100).toFixed(1)}%* 計算）！`;
  }

  addCardsMessage(userId, rawList) {
    const parts = rawList
      .split(/[,，、\n/+]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const added = [];
    const alreadyHad = [];
    const notFound = [];

    for (const part of parts) {
      const matches = this.catalogue.searchCards(part);
      if (matches.length === 0) {
        notFound.push(part);
        continue;
      }
      const best = matches[0];
      const inserted = this.db.addUserCard(userId, best.id);
      if (inserted) {
        added.push(best.name.zh);
      } else {
        alreadyHad.push(best.name.zh);
      }
    }

    const lines = [];
    if (added.length > 0) {
      lines.push(`✅ 已加入以下信用卡：\n${added.map((n) => `• ${n}`).join("\n")}`);
    }
    if (alreadyHad.length > 0) {
      lines.push(`ℹ️ 已經喺你銀包入面：\n${alreadyHad.map((n) => `• ${n}`).join("\n")}`);
    }
    if (notFound.length > 0) {
      lines.push(
        `❓ 搵唔到：${notFound.join("、")}（可以輸入 \`搵卡 銀行名\` 查準確卡名）`
      );
    }

    const total = this.db.getUserCardIds(userId).length;
    lines.push("", `目前銀包共有 ${total} 張卡。隨時問我買乜嘢最抵！`);
    return lines.join("\n");
  }

  removeCardMessage(userId, query) {
    const matches = this.catalogue.searchCards(query);
    if (matches.length === 0) {
      return `搵唔到同「${query}」相關嘅信用卡。回覆 \`我嘅卡\` 查看你現有卡組。`;
    }
    const ownedIds = new Set(this.db.getUserCardIds(userId));
    const target = matches.find((c) => ownedIds.has(c.id));
    if (!target) {
      return `你嘅銀包入面冇「${matches[0].name.zh}」。回覆 \`我嘅卡\` 查看你現有卡組。`;
    }
    this.db.removeUserCard(userId, target.id);
    return `🗑️ 已從銀包移除：*${target.name.zh}*`;
  }

  getEffectiveReferral(card) {
    const override = this.db.getReferralLink(card.id);
    const customUrl = override?.url?.trim() || "";
    const customCode = override?.referral_code?.trim() || "";
    return {
      url: customUrl || card.referral_url || "",
      referralCode: customCode || card.referral_code || null,
      welcomeOffer: override?.welcome_offer?.trim() || card.welcome_offer || null,
      isCustom: Boolean(customUrl || customCode),
    };
  }

  getTrackedUrl(card, userId, source = "spend") {
    const { url } = this.getEffectiveReferral(card);
    const base = (process.env.PUBLIC_BASE_URL || "").trim().replace(/\/$/, "");
    if (base && url) {
      return `${base}/go/${encodeURIComponent(card.id)}?u=${encodeURIComponent(userId)}&src=${encodeURIComponent(source)}`;
    }
    return url;
  }

  spendAdviceMessage(userId, text) {
    return this.spendAdviceResult(userId, text, { omitInlineUrls: false }).text;
  }

  spendAdviceResult(userId, text, opts = {}) {
    const omitInlineUrls = Boolean(opts.omitInlineUrls);
    const spend = parseSpendQuery(text);
    this.db.logSpend(userId, {
      rawText: text,
      category: spend.primaryCategory,
      amount: spend.amount,
      isOverseas: spend.isOverseas,
    });

    const ownedIds = this.db.getUserCardIds(userId);
    const userBonuses = this.db.getUserCardBonuses(userId);
    const pmState = this.db.getUserPaymentMethods(userId, ALL_PAYMENT_METHOD_KEYS);
    const evalOpts = { userPaymentMethods: pmState.methods };
    const ownedCards = ownedIds
      .map((id) => this.catalogue.getCardById(id))
      .filter(Boolean);

    const catText = spend.categories
      .map((c) => CATEGORY_LABELS[c] || c)
      .join(" / ");
    const amountText = spend.amountEstimated
      ? `約 ${hkd(spend.amount)}`
      : `${hkd(spend.amount)}`;

    let pmHeader = "";
    if (spend.explicitPaymentMethods?.length > 0) {
      pmHeader = `📲 指定付款方式：${formatPaymentMethods(spend.explicitPaymentMethods)}`;
    } else if (pmState.configured) {
      pmHeader = `📲 預設付款方式：${formatPaymentMethods(pmState.methods) || "未啟用"}`;
    }

    const merchantLine =
      spend.matchedMerchants?.length > 0
        ? `🏷️ 自動辨識：${spend.matchedMerchants.map((m) => m.name).join("、")}`
        : "";
    const lines = [
      `🧾 *${catText}* · ${amountText}`,
      merchantLine,
      pmHeader,
      spend.isOverseas ? "🌍 海外／外幣簽賬（已扣外幣手續費）" : "",
    ].filter(Boolean);

    const recommendedCards = [];

    if (ownedCards.length === 0) {
      lines.push(
        "",
        "⚠️ 你仲未加卡，以下係*全港最抵*推介（撳「➕ 加／減卡」儲存你嘅卡）："
      );
      const topAll = rankCardsForSpend(
        this.catalogue.getAllCards(),
        spend,
        {},
        evalOpts
      ).slice(0, 3);
      topAll.forEach((r, idx) => {
        recommendedCards.push(r.card);
        lines.push(
          "",
          this.formatRankedCard(idx + 1, r, !omitInlineUrls, "", userId, "guest_top")
        );
      });
    } else {
      const carryMap = this.db.getUserCardCarryMap(userId);
      const hasCarryConfig = Object.values(carryMap).some(
        (v) => v.inPhone || v.carryPhysical
      );
      const carryBadge = (cardId) => {
        if (!hasCarryConfig) return "";
        const st = carryMap[cardId];
        if (st?.inPhone && st?.carryPhysical) return " `📱+👛`";
        if (st?.inPhone) return " `📱電話`";
        if (st?.carryPhysical) return " `👛隨身`";
        return " `🏠屋企`";
      };

      const { ready, boosted } = rankSplitForSpend(
        ownedCards,
        spend,
        userBonuses,
        evalOpts
      );

      lines.push("", DIVIDER, "✅ *即用最抵（無需登記）*");
      ready.slice(0, 3).forEach((r, idx) => {
        lines.push("", this.formatRankedCard(idx + 1, r, false, carryBadge(r.card.id)));
      });

      if (boosted.length > 0) {
        lines.push("", DIVIDER, "📝 *需登記／額外動作（高至低）*");
        boosted.slice(0, 4).forEach((r, idx) => {
          const pay = shortPayText(r.usablePaymentMethods);
          const payLine = pay ? `\n   💳 ${pay}` : "";
          const detailLine = r.action
            ? `\n   👉 ${shortNote(r.action, 62)}`
            : `\n   ${shortNote(r.note, 62)}`;
          lines.push(
            "",
            `${idx + 1}. *${r.card.name.zh}*${carryBadge(r.card.id)} — *${pct(r.netRate)}*（*${hkd(r.netReward)}*）${payLine}${detailLine}`
          );
        });
      }

      // Contextual recommendation if unowned cards beat their best owned card
      const upgrades = recommendNewCardsForSpend(
        this.catalogue.getAllCards(),
        ownedIds,
        spend,
        2,
        userBonuses,
        evalOpts
      );
      if (upgrades.length > 0) {
        lines.push("", DIVIDER, "💡 *新卡推介（賺更多）*");
        for (const u of upgrades) {
          recommendedCards.push(u.card);
          const ref = this.getEffectiveReferral(u.card);
          const codeLine = ref.referralCode
            ? `\n  🔑 推薦碼（單撳複製）：\`${ref.referralCode}\``
            : "";
          const offerLine = ref.welcomeOffer ? `\n  🎁 ${ref.welcomeOffer}` : "";
          const urlLine = omitInlineUrls
            ? ""
            : `\n  🔗 ${this.getTrackedUrl(u.card, userId, "spend_upgrade")}`;
          lines.push(
            "",
            `• *${u.card.name.zh}* — *${pct(u.netRate)}*（呢單多賺 *${hkd(u.extraReward)}*）\n  ${shortNote(u.note, 58)}${codeLine}${offerLine}${urlLine}`
          );
        }
      }
    }

    return {
      text: lines.join("\n").replace(/\n{3,}/g, "\n\n"),
      recommendedCards,
    };
  }

  formatRankedCard(
    rank,
    r,
    includeReferral,
    statusBadge = "",
    userId = "anon",
    source = "spend"
  ) {
    const medal = rank === 1 ? "🥇" : rank === 2 ? "🥈" : "🥉";
    const milesText = r.milesRate ? ` · $${r.milesRate}/里` : "";
    const pay = r.paymentCompatible ? shortPayText(r.usablePaymentMethods) : "";
    const payLine = pay ? `\n   💳 ${pay}` : "";
    const warnLine = r.warnings.length > 0 ? `\n   ⚠️ ${r.warnings.join("；")}` : "";
    const effRef = includeReferral ? this.getEffectiveReferral(r.card) : null;
    const codeLine =
      includeReferral && effRef?.referralCode
        ? `\n   🔑 推薦碼（單撳複製）：\`${effRef.referralCode}\``
        : "";
    const refLine = includeReferral
      ? `${codeLine}\n   🔗 ${this.getTrackedUrl(r.card, userId, source)}`
      : "";
    if (!r.paymentCompatible) {
      return `⛔ *${r.card.name.zh}*${statusBadge}\n   ${r.note}${warnLine}${refLine}`;
    }
    return `${medal} *${r.card.name.zh}*${statusBadge} — *${pct(r.netRate)}*（*${hkd(r.netReward)}*）${milesText}${payLine}\n   ${shortNote(r.note, 62)}${warnLine}${refLine}`;
  }

  portfolioRecommendMessage(userId) {
    return this.portfolioRecommendResult(userId, { omitInlineUrls: false }).text;
  }

  portfolioRecommendResult(userId, opts = {}) {
    const omitInlineUrls = Boolean(opts.omitInlineUrls);
    const ownedIds = this.db.getUserCardIds(userId);
    const userBonuses = this.db.getUserCardBonuses(userId);
    const pmState = this.db.getUserPaymentMethods(userId, ALL_PAYMENT_METHOD_KEYS);
    const topCats = this.db.getTopSpendCategories(userId, 3);
    const recs = recommendPortfolioGaps(
      this.catalogue.getAllCards(),
      ownedIds,
      topCats,
      3,
      userBonuses,
      { userPaymentMethods: pmState.methods }
    );

    if (recs.length === 0) {
      return {
        text: "👏 你手上嘅信用卡組合已經好全面，主要消費類別都有高回贈卡覆蓋！",
        recommendedCards: [],
      };
    }

    const lines = [
      "🌟 *為你度身訂造嘅信用卡推介*",
      ownedIds.length > 0
        ? `根據你現有 ${ownedIds.length} 張卡嘅缺口分析`
        : "新手高回贈必備組合",
    ];

    const recommendedCards = [];
    recs.forEach((item, idx) => {
      const c = item.recommended.card;
      recommendedCards.push(c);
      const ref = this.getEffectiveReferral(c);
      const codeLine = ref.referralCode
        ? `   🔑 推薦碼（單撳即複製）：\`${ref.referralCode}\``
        : null;
      const offerLine = ref.welcomeOffer ? `   🎁 迎新：${ref.welcomeOffer}` : null;
      const urlLine = omitInlineUrls
        ? null
        : `   🔗 申請／推薦連結：${this.getTrackedUrl(c, userId, "portfolio")}`;
      lines.push(
        "",
        DIVIDER,
        `${idx + 1}. *【${item.scenarioLabel}】${c.name.zh}*`,
        `   現有：${item.currentBestCardName} (${pct(item.currentBestRate)}) → 可升至 *${pct(item.recommended.netRate)}*`,
        `   ${shortNote(c.highlights, 65)}（${c.annual_fee}）`,
        ...(codeLine ? [codeLine] : []),
        ...(offerLine ? [offerLine] : []),
        ...(urlLine ? [urlLine] : [])
      );
    });

    lines.push(
      "",
      omitInlineUrls
        ? "👇 直接撳下面按鈕即刻複製推薦碼／前往申請！"
        : "💬 申請咗新卡後，撳「➕ 加／減卡」更新銀包！"
    );

    return {
      text: lines.join("\n").trim(),
      recommendedCards,
    };
  }

  cardApplyDetailMessage(card) {
    const ref = this.getEffectiveReferral(card);
    const lines = [
      `🎁 *${card.name.zh}*（${card.bank.zh}）`,
      "",
      `• *賣點：*${card.highlights}`,
      `• *年費：*${card.annual_fee}`,
      ...(ref.referralCode
        ? [
            `• *🔑 專屬推薦碼（單撳灰底字即複製）：*\`${ref.referralCode}\``,
            "  *(記得先複製推薦碼，開戶／填表時貼上即可賺推薦迎新！)*",
          ]
        : []),
      ...(ref.welcomeOffer ? [`• *迎新／獎賞：*${ref.welcomeOffer}`] : []),
      "",
      "👇 撳下面按鈕前往申請頁面：",
    ];
    return { text: lines.join("\n"), url: ref.url, referralCode: ref.referralCode };
  }

  _resolveTargetCards(rawTarget) {
    const t = String(rawTarget || "").trim();
    if (!t) return [];
    const bankPrefix = t.match(/^(?:bank|銀行)\s*[:：]\s*(.+)$/i);
    if (bankPrefix) {
      return this.catalogue.getCardsByBank(bankPrefix[1].trim());
    }
    const matches = this.catalogue.searchCards(t);
    return matches.length > 0 ? [matches[0]] : [];
  }

  _parseSingleReferralLine(line, defaultMode = "auto") {
    const raw = String(line || "").trim();
    if (!raw || raw.startsWith("#")) return null;

    // Pipe-delimited format: Target | [code:XXX or https://... or offer] | ...
    if (raw.includes("|") || raw.includes("｜")) {
      const segments = raw
        .split(/[|｜]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (segments.length === 0) return null;

      let first = segments[0];
      let url = "";
      let referralCode = null;
      const offerParts = [];

      // Check if first segment also contains inline URL or inline code ("Red https://..." or "Mox MOX888")
      const inlineUrl = first.match(/(https?:\/\/\S+)/i);
      if (inlineUrl) {
        url = inlineUrl[1];
        first = first.slice(0, inlineUrl.index).trim();
      } else if (defaultMode === "code") {
        const tokMatch = first.match(/^(.+?)\s+([A-Za-z0-9_-]{3,28})$/);
        if (tokMatch) {
          first = tokMatch[1].trim();
          referralCode = tokMatch[2].trim();
        }
      }

      for (const seg of segments.slice(1)) {
        if (/^https?:\/\/\S+$/i.test(seg)) {
          url = seg;
        } else if (/^(?:code|推薦碼|邀請碼)\s*[:：]\s*(.+)$/i.test(seg)) {
          referralCode = seg.replace(/^(?:code|推薦碼|邀請碼)\s*[:：]\s*/i, "").trim();
        } else if (!referralCode && /^[A-Z0-9_-]{4,20}$/.test(seg)) {
          referralCode = seg;
        } else {
          offerParts.push(seg);
        }
      }

      return {
        targetQuery: first,
        url,
        referralCode,
        welcomeOffer: offerParts.join(" · ") || null,
      };
    }

    // Space-delimited URL format: "/setlink Red https://..."
    const urlMatch = raw.match(/(https?:\/\/\S+)/i);
    if (urlMatch) {
      const url = urlMatch[1];
      const before = raw.slice(0, urlMatch.index).trim();
      const after = raw
        .slice(urlMatch.index + url.length)
        .replace(/^[|｜\-–—]\s*/, "")
        .trim();
      return {
        targetQuery: before,
        url,
        referralCode: null,
        welcomeOffer: after || null,
      };
    }

    // Space-delimited Code format: "/setcode Mox MOX8888"
    const codeMatch = raw.match(/^(.+?)\s+([A-Za-z0-9_-]{3,28})(?:\s+(.+))?$/);
    if (codeMatch) {
      return {
        targetQuery: codeMatch[1].trim(),
        url: "",
        referralCode: codeMatch[2].trim(),
        welcomeOffer: codeMatch[3]?.trim() || null,
      };
    }

    return null;
  }

  setReferralLinkMessage(rawArgs, defaultMode = "auto") {
    const cleaned = String(rawArgs || "").trim();
    if (!cleaned) {
      return [
        "🔑 *設定信用卡 MGM 推薦碼／推薦連結（支援單張、全間銀行或多行批量貼上）*",
        "",
        "1️⃣ *設定推薦碼（如 Mox / AEON / 安信 / sim）：*",
        "`/setcode Mox MOX8888 | 開戶簽賬賺高達 $1,000`",
        "",
        "2️⃣ *設定推薦連結（如 Amex / Citi / 渣打 / 滙豐）：*",
        "`/setlink Red https://你嘅連結 | 迎新賺高達 $800`",
        "",
        "3️⃣ *一次過套用全間銀行所有卡（加 `bank:`）：*",
        "`/setref bank:AEON | code:AEON123 | App 填推薦碼額外迎新`",
        "`/setref bank:滙豐 | https://你嘅連結 | Reward+ 推薦親友獎賞`",
        "",
        "4️⃣ *多行批量匯入（直接貼多行一次過搞掂）：*",
        "`/setref`",
        "`Mox | code:MOX888 | 開戶迎新獎賞`",
        "`bank:安信 | code:OMY123 | EarnMORE/WeWa 推薦獎賞`",
        "`bank:渣打 | https://... | 渣打 MGM 推薦迎新`",
      ].join("\n");
    }

    const rawLines = cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));

    const updatedSummaries = [];
    const failedLines = [];

    for (const line of rawLines) {
      const parsed = this._parseSingleReferralLine(line, defaultMode);
      if (!parsed || !parsed.targetQuery || (!parsed.url && !parsed.referralCode)) {
        failedLines.push(line);
        continue;
      }

      const cards = this._resolveTargetCards(parsed.targetQuery);
      if (cards.length === 0) {
        failedLines.push(`${parsed.targetQuery}（搵唔到對應卡或銀行）`);
        continue;
      }

      for (const card of cards) {
        this.db.setReferralLink(
          card.id,
          parsed.url,
          parsed.welcomeOffer,
          parsed.referralCode
        );
      }

      const label =
        cards.length > 1
          ? `*${cards[0].bank.zh}*（共 ${cards.length} 張卡）`
          : `*${cards[0].name.zh}*`;
      const parts = [
        parsed.referralCode ? `🔑 \`${parsed.referralCode}\`` : "",
        parsed.url ? `🔗 ${parsed.url}` : "",
        parsed.welcomeOffer ? `🎁 ${parsed.welcomeOffer}` : "",
      ].filter(Boolean);
      updatedSummaries.push({
        singleCardName: cards.length === 1 ? cards[0].name.zh : null,
        line: `• ${label} → ${parts.join("｜")}`,
      });
    }

    if (updatedSummaries.length === 0) {
      return [
        "未能解析你輸入嘅推薦碼或連結 😅",
        "範例：",
        "• `/setcode Mox MOX8888 | 開戶賺 $1,000`",
        "• `/setlink Red https://your-link.com | 經連結申請迎新賺高達 $800`",
        "• `/setref bank:AEON | code:AEON123 | 填推薦碼額外迎新`",
      ].join("\n");
    }

    const header =
      updatedSummaries.length === 1 && updatedSummaries[0].singleCardName
        ? `✅ 已更新 *${updatedSummaries[0].singleCardName}* 嘅推薦連結／推薦碼！`
        : `✅ *已成功更新 MGM 推薦設定（${updatedSummaries.length} 項）：*`;

    const out = [header, "", ...updatedSummaries.map((u) => u.line)];
    if (failedLines.length > 0) {
      out.push("", `⚠️ 未能識別：${failedLines.join("；")}`);
    }
    out.push(
      "",
      "之後喺 Telegram Bot、Channel 及公開網頁版都會自動顯示你嘅推薦碼／連結並追蹤點擊！"
    );
    return out.join("\n");
  }

  deleteReferralMessage(rawArgs) {
    const target = String(rawArgs || "").trim();
    if (!target) {
      return "請指定要清除自訂推薦設定嘅卡名或銀行，例如：`/delref Red` 或 `/delref bank:AEON`";
    }
    const cards = this._resolveTargetCards(target);
    if (cards.length === 0) {
      return `搵唔到同「${target}」對應嘅卡或銀行。`;
    }
    let removed = 0;
    for (const c of cards) {
      if (this.db.deleteReferralLink(c.id)) removed += 1;
    }
    return `🗑️ 已清除 ${cards.length > 1 ? `${cards[0].bank.zh}（${removed} 張卡）` : `*${cards[0].name.zh}*`} 嘅自訂推薦碼／連結（已回復為銀行官方申請頁）。`;
  }

  listReferralLinksMessage() {
    const rows = this.db.getAllReferralLinks();
    if (rows.length === 0) {
      return [
        "🔑 *已設定嘅自訂 MGM 推薦碼／連結（0 條）*",
        "",
        "目前全部 73 張卡已自動指向各銀行香港官方申請頁（零死 link）。",
        "隨時用以下指令換入你自己嘅 MGM 推薦碼或連結：",
        "• `/setcode Mox 你嘅Code | 開戶迎新獎賞`",
        "• `/setlink Red https://你嘅連結 | 迎新賺高達 $800`",
        "• `/setref bank:AEON | code:你嘅Code | 全線 AEON 卡適用`",
      ].join("\n");
    }

    const lines = [`🔑 *已設定嘅自訂 MGM 推薦碼／連結（${rows.length} 張卡）*`, ""];
    rows.forEach((r, idx) => {
      const card = this.catalogue.getCardById(r.card_id);
      const name = card ? card.name.zh : r.card_id;
      const code = r.referral_code ? `\n   🔑 推薦碼：\`${r.referral_code}\`` : "";
      const url = r.url ? `\n   🔗 ${r.url}` : "";
      const offer = r.welcome_offer ? `\n   🎁 ${r.welcome_offer}` : "";
      lines.push(`${idx + 1}. *${name}*${code}${url}${offer}`);
    });
    return lines.join("\n");
  }

  latestPromosMessage(userId) {
    return this.latestPromosResult(userId).text;
  }

  latestPromosResult(_userId, { todayHkt = getTodayHkt(), limit = 5 } = {}) {
    const promos = this.db.getPublishedPromos(todayHkt, limit);
    if (promos.length === 0) {
      return {
        text: [
          "🔥 *全港最新信用卡優惠精選*",
          "",
          "暫時未有新上架嘅限時優惠（或最新一輪優惠正等待審批發佈）。",
          "💡 你隨時可以直接輸入消費（例如 `壽司郎 $600`、`日本旅行 $5000`）即時計邊張卡回贈最高！",
        ].join("\n"),
        promos: [],
      };
    }

    const badges = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"];
    const lines = [
      "🔥 *全港最新信用卡優惠精選*",
      "自動掃描全港銀行著數 · 精簡必睇重點",
    ];

    promos.forEach((p, idx) => {
      const exp = p.validUntil ? `（至 ${p.validUntil}）` : "";
      lines.push(
        "",
        DIVIDER,
        `${badges[idx] || `${idx + 1}.`} *${p.headline}*`,
        `   💰 著數：${p.rewardSummary}`,
        `   📝 重點：${p.conditionSummary}${exp}`,
        `   🧮 試算：\`${p.sampleQuery}\``
      );
    });

    lines.push("", "👇 撳下面按鈕即刻試算你手頭邊張卡最抵！");
    return {
      text: lines.join("\n"),
      promos,
    };
  }

  promoLandingResult(userId, promoId, opts = {}) {
    const promo = this.db.getPromoById(promoId);
    if (!promo) {
      return {
        found: false,
        text: "呢個限時優惠可能已經完結或下架 😅\n以下係目前最新精選優惠：\n\n" + this.latestPromosMessage(userId),
        recommendedCards: [],
        promo: null,
      };
    }

    this.db.logPromoTrafficClick({
      promoId: promo.id,
      userId,
      source: opts.trafficSource || "deeplink",
    });

    const expText = promo.validUntil ? `至 ${promo.validUntil}` : "額滿即止／以銀行公佈為準";
    const headerLines = [
      `🔥 *${promo.headline}*`,
      `💰 *著數：*${promo.rewardSummary}`,
      `📝 *重點：*${promo.conditionSummary}（${expText}）`,
      "",
      DIVIDER,
      `🧮 *即場幫你試算：「${promo.sampleQuery}」*`,
    ];

    const advice = this.spendAdviceResult(userId, promo.sampleQuery, {
      omitInlineUrls: Boolean(opts.omitInlineUrls),
    });

    const recommendedCards = [...advice.recommendedCards];
    if (promo.cardId) {
      const promoCard = this.catalogue.getCardById(promo.cardId);
      const ownedSet = new Set(this.db.getUserCardIds(userId));
      if (
        promoCard &&
        !ownedSet.has(promoCard.id) &&
        !recommendedCards.some((c) => c.id === promoCard.id)
      ) {
        recommendedCards.unshift(promoCard);
      }
    }

    return {
      found: true,
      promo,
      text: `${headerLines.join("\n")}\n${advice.text}`,
      recommendedCards: recommendedCards.slice(0, 3),
    };
  }

  clickStatsMessage() {
    const stats = this.db.getClickStats(10);
    const lines = [
      "📊 *Bot 流量、優惠吸客與推薦點擊統計*",
      "",
      `👥 總用戶數：*${stats.totalUsers}*`,
      `🧾 總回贈查詢：*${stats.totalQueries}*`,
      `🔥 優惠庫：已發佈 *${stats.publishedPromosCount}* 則｜待審批 *${stats.pendingPromosCount}* 則`,
      `🚀 優惠引流點擊：*${stats.totalPromoTrafficClicks}*（今日 *${stats.promoClicksToday}*）`,
      `🖱️ 推薦連結總點擊：*${stats.totalClicks}*（今日 *${stats.clicksToday}*｜近 7 日 *${stats.clicksLast7d}*）`,
    ];

    if (stats.topPromos && stats.topPromos.length > 0) {
      lines.push("", DIVIDER, "🔥 *最吸流優惠（Top 5）*");
      stats.topPromos.forEach((row, idx) => {
        const title = shortNote(row.headline || row.promo_id, 34);
        lines.push(`${idx + 1}. *${title}* — *${row.clicks}* 次引流`);
      });
    }

    if (stats.topCards.length > 0) {
      lines.push("", DIVIDER, "🏆 *最受歡迎點擊卡種（Top 10）*");
      stats.topCards.forEach((row, idx) => {
        const card = this.catalogue.getCardById(row.card_id);
        const name = card ? card.name.zh : row.card_id;
        lines.push(`${idx + 1}. *${name}* — *${row.clicks}* 次點擊`);
      });
    } else {
      lines.push("", "暫時未有推薦連結點擊記錄。");
    }

    return lines.join("\n");
  }
}
