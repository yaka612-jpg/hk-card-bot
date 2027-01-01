import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { BotDatabase } from "../src/db.js";
import { CardCatalogue } from "../src/cardCatalogue.js";
import { CardBotHandler } from "../src/botLogic.js";

function createTestBot() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hk-card-bot-"));
  const db = new BotDatabase(path.join(tmpDir, "test.sqlite"));
  const catalogue = new CardCatalogue(
    path.resolve(process.cwd(), "data/hk_cards.json")
  );
  const bot = new CardBotHandler({ db, catalogue });
  return { bot, db, catalogue, tmpDir };
}

test("catalogue loads HK banks and cards with fuzzy alias search", () => {
  const { catalogue, db } = createTestBot();
  assert.ok(catalogue.getAllCards().length >= 30);
  assert.ok(catalogue.listBanks().length >= 12);

  const redMatches = catalogue.searchCards("匯豐紅卡");
  assert.equal(redMatches[0].id, "hsbc_red");

  const wakuMatches = catalogue.searchCards("wakuwaku");
  assert.equal(wakuMatches[0].id, "aeon_wakuwaku");

  db.close();
});

test("user can add cards, query best card for spending, and receive upgrade recommendation", () => {
  const { bot, db } = createTestBot();
  const userId = "85291234567";

  const addReply = bot.handleMessage(userId, "加卡 滙豐紅卡, 渣打smart, earnmore");
  assert.match(addReply, /滙豐 Red 信用卡/);
  assert.match(addReply, /渣打 Smart 信用卡/);
  assert.match(addReply, /安信 EarnMORE 銀聯卡/);

  // Online shopping $2000 -> HSBC Red (4%) beats EarnMORE (2%) and Smart (0.56%)
  // And should recommend unowned higher-rate online cards like WAKUWAKU (6%) or sim (8%)
  const onlineReply = bot.handleMessage(userId, "網購 $2000");
  assert.match(onlineReply, /🥇 \*滙豐 Red 信用卡\*/);
  assert.match(onlineReply, /新卡推介/);

  // ParknShop $400 -> SC Smart (5%) beats HSBC Red (2%) and EarnMORE (2%)
  const parknshopReply = bot.handleMessage(userId, "百佳買 $400");
  assert.match(parknshopReply, /🥇 \*渣打 Smart 信用卡\*/);

  // Japan trip $5000 -> EarnMORE (2%, 0% FX fee) beats HSBC Red (1% - 1.95% FX fee)
  const japanReply = bot.handleMessage(userId, "去日本旅行碌 $5000");
  assert.match(japanReply, /🥇 \*安信 EarnMORE 銀聯卡\*/);
  assert.match(japanReply, /免外幣手續費/);

  // Portfolio recommendation should suggest high-rebate cards for gaps (e.g. dining/overseas)
  const recReply = bot.handleMessage(userId, "推介");
  assert.match(recReply, /為你度身訂造嘅信用卡推介/);
  assert.match(recReply, /申請／推薦連結/);

  db.close();
});

test("Telegram bot HTML formatter and interactive bank/card toggle keyboards work", async () => {
  const { TelegramCardBot, toTelegramHtml } = await import("../src/telegramBot.js");
  const { bot, db, catalogue } = createTestBot();
  const tgBot = new TelegramCardBot({
    token: "dummy",
    db,
    catalogue,
    botHandler: bot,
  });

  const html = toTelegramHtml("*滙豐 Red* (`加卡`) https://example.com/apply/hsbc_red <test>");
  assert.equal(
    html,
    "<b>滙豐 Red</b> (<code>加卡</code>) https://example.com/apply/hsbc_red &lt;test&gt;"
  );

  const userId = "tg_12345";
  const banksKb = tgBot.buildBanksInlineKeyboard(userId);
  assert.ok(banksKb.inline_keyboard.length >= 5);

  // Bank 0 is HSBC; toggle hsbc_red on and verify checkmark appears
  db.addUserCard(userId, "hsbc_red");
  const { markup } = tgBot.buildBankCardsInlineKeyboard(userId, 0);
  const redButton = markup.inline_keyboard.flat().find((b) => b.text.includes("滙豐 Red"));
  assert.ok(redButton.text.startsWith("✅"));

  db.close();
});

test("BEA GOAL mobile payment 4.4% (with supermarket exclusion), HSBC VS 最紅自主獎賞, and SC Cathay 3 tiers", () => {
  const { bot, db, catalogue } = createTestBot();
  const userId = "85299998888";

  // 1. BEA GOAL mobile payment ("手機付款") -> 4.4%
  bot.handleMessage(userId, "加卡 東亞goal");
  const mobileReply = bot.handleMessage(userId, "手機付款 $500");
  assert.match(mobileReply, /東亞銀行 GOAL 信用卡.*4\.40?%/);

  // BEA GOAL mobile payment at supermarket -> excluded (0.4%)
  const superMobileReply = bot.handleMessage(userId, "百佳用手機付款 $500");
  assert.match(superMobileReply, /東亞銀行 GOAL 信用卡.*0\.40?%/);

  // 2. HSBC VS selectable bonus ("設定 VS 賞滋味") -> dining 3.6%, overseas 1.6%
  bot.handleMessage(userId, "設定 VS 賞滋味");
  const diningReply = bot.handleMessage(userId, "食飯 $500");
  assert.match(diningReply, /滙豐 Visa Signature 卡.*3\.60?%/);

  // 3. SC Cathay 3 tiers exist and Priority Private earns $2/里 on dining
  assert.ok(catalogue.getCardById("sc_cathay"));
  assert.ok(catalogue.getCardById("sc_cathay_priority"));
  assert.ok(catalogue.getCardById("sc_cathay_private"));

  bot.handleMessage(userId, "清空卡");
  bot.handleMessage(userId, "加卡 渣打國泰綠卡, 渣打國泰黑卡");
  const cathayDining = bot.handleMessage(userId, "食飯 $1000");
  assert.match(cathayDining, /🥇 \*渣打國泰 Mastercard – 優先私人理財（黑卡）\*.*\$2\/里/);

  db.close();
});

import { rankSplitForSpend as _split, parseSpendQuery as _parse } from "../src/rebateEngine.js";
test("壽司郎 HSBC Red 8% 屬需登記外？不，無需登記即用；VS 自主獎賞屬需登記", () => {
  const cards = JSON.parse(fs.readFileSync(new URL("../data/hk_cards.json", import.meta.url))).cards;
  const pick = (ids) => cards.filter((c) => ids.includes(c.id));
  const spend = _parse("壽司郎 $600");
  const { ready, boosted } = _split(pick(["hsbc_red", "hsbc_vs"]), spend, { hsbc_vs: "dining" });
  assert.equal(ready[0].card.id, "hsbc_red");
  assert.equal(ready[0].grossRate, 0.08);
  assert.ok(boosted.some((r) => r.card.id === "hsbc_vs"));
});

test("pre-selected payment methods filter card compatibility and bonus rules accurately", async () => {
  const { TelegramCardBot } = await import("../src/telegramBot.js");
  const { bot, db, catalogue } = createTestBot();
  const userId = "tg_paytest";

  // Add HSBC Red (MC), BoCom Credit (Visa, Apple Pay 5%), BEA GOAL (MC, Apple/Google Pay 4.4%), AMEX Explorer (AMEX)
  bot.handleMessage(userId, "加卡 hsbc red, 交通銀行信用卡, 東亞goal, amex explorer");

  // 1. User pre-selects Android methods (Google Pay + contactless, NO Apple Pay)
  const setReply = bot.handleMessage(userId, "付款方式 感應式, Google Pay");
  assert.match(setReply, /感應式拍卡/);
  assert.match(setReply, /Google Pay/);

  // Ask "手機付款 $500": BEA GOAL (4.4% Google Pay) should work, BoCom (Apple Pay only 5%) should NOT trigger 5%
  const androidReply = bot.handleMessage(userId, "手機付款 $500");
  assert.match(androidReply, /東亞銀行 GOAL 信用卡.*4\.40?%/);
  assert.doesNotMatch(androidReply, /交通銀行信用卡.*5%/);

  // 2. Explicit AlipayHK at Sushiro: HSBC Red 8% excludes AlipayHK; AMEX doesn't support AlipayHK
  const alipaySushiro = bot.handleMessage(userId, "用支付寶食壽司郎 $600");
  assert.doesNotMatch(alipaySushiro, /滙豐 Red 信用卡.*8%/);
  assert.match(alipaySushiro, /指定付款方式：AlipayHK/);

  // 3. Telegram inline keyboard for payment methods renders all 7 toggles
  const tgBot = new TelegramCardBot({ token: "dummy", db, catalogue, botHandler: bot });
  const pmKb = tgBot.buildPaymentMethodsInlineKeyboard(userId);
  const allButtons = pmKb.inline_keyboard.flat();
  const appleBtn = allButtons.find((b) => b.callback_data === "paytoggle:apple_pay");
  const googleBtn = allButtons.find((b) => b.callback_data === "paytoggle:google_pay");
  assert.ok(appleBtn.text.startsWith("⬜"));
  assert.ok(googleBtn.text.startsWith("✅"));

  db.close();
});

test("今日帶咩卡 tracks in-phone and physical cards and recommends what to carry", async () => {
  const { TelegramCardBot } = await import("../src/telegramBot.js");
  const { bot, db, catalogue } = createTestBot();
  const userId = "tg_carrytest";

  // Add SC Smart (supermarket 5%), HSBC Red (Sushiro 8%), BEA JCB Platinum (contactless 10% physical only)
  bot.handleMessage(userId, "加卡 渣打smart, hsbc red, 東亞jcb");

  // Put SC Smart in phone, leave BEA JCB and HSBC Red not in phone
  db.setUserCardCarry(userId, "sc_smart", { inPhone: true, carryPhysical: false });
  db.setUserCardCarry(userId, "hsbc_red", { inPhone: false, carryPhysical: true });

  // Ask "今日帶咩卡" -> SC Smart should appear under phoneReady; BEA JCB should be recommended to carry physically
  const carryReply = bot.handleMessage(userId, "今日帶咩卡");
  assert.match(carryReply, /已入電話（1 張）：\*渣打 Smart 信用卡/);
  assert.match(carryReply, /隨身拎住（1 張）：\*滙豐 Red 信用卡/);
  assert.match(carryReply, /建議隨身帶實體卡/);
  assert.match(carryReply, /東亞銀行 JCB 白金卡.*記得帶/);
  assert.match(carryReply, /電話已經夠用/);
  assert.match(carryReply, /渣打 Smart 信用卡/);

  // Spend query should show carry status badges
  const sushiroReply = bot.handleMessage(userId, "壽司郎 $600");
  assert.match(sushiroReply, /滙豐 Red 信用卡\* `👛隨身`/);

  // Telegram carry toggle keyboard marks JCB as physical-only when editing in_phone
  const tgBot = new TelegramCardBot({ token: "dummy", db, catalogue, botHandler: bot });
  const phoneKb = tgBot.buildCarryToggleInlineKeyboard(userId, "in_phone");
  const buttons = phoneKb.inline_keyboard.flat();
  const smartBtn = buttons.find((b) => b.callback_data === "carrytoggle:in_phone:sc_smart");
  const jcbBtn = buttons.find((b) => b.callback_data === "carrytoggle:in_phone:bea_jcb_platinum");
  assert.ok(smartBtn.text.startsWith("✅"));
  assert.match(jcbBtn.text, /只限實體/);

  db.close();
});

test("custom referral links, click tracking stats, and inline apply buttons work", async () => {
  const { TelegramCardBot } = await import("../src/telegramBot.js");
  const { bot, db, catalogue } = createTestBot();
  const userId = "tg_monetize";

  // 1. Set custom referral link + welcome offer
  const setRes = bot.setReferralLinkMessage(
    "Red https://my-mgm.hk/red | 經連結申請迎新賺高達 $800"
  );
  assert.match(setRes, /已更新 \*滙豐 Red 信用卡\* 嘅推薦連結/);
  assert.match(setRes, /迎新賺高達 \$800/);

  const redCard = catalogue.getCardById("hsbc_red");
  const eff = bot.getEffectiveReferral(redCard);
  assert.equal(eff.url, "https://my-mgm.hk/red");
  assert.equal(eff.welcomeOffer, "經連結申請迎新賺高達 $800");

  // 2. Log clicks and verify stats dashboard
  db.logReferralClick({ userId, cardId: "hsbc_red", source: "spend" });
  db.logReferralClick({ userId, cardId: "hsbc_red", source: "portfolio" });
  db.logReferralClick({ userId, cardId: "sc_smart", source: "spend" });

  const statsText = bot.clickStatsMessage();
  assert.match(statsText, /推薦連結總點擊：\*3\*/);
  assert.match(statsText, /滙豐 Red 信用卡\* — \*2\* 次點擊/);

  // 3. Inline action keyboard includes tracked apply button and share button
  const tgBot = new TelegramCardBot({ token: "dummy", db, catalogue, botHandler: bot });
  const kb = tgBot.buildActionInlineKeyboard([redCard], userId, "spend");
  const flat = kb.inline_keyboard.flat();
  assert.ok(flat.some((b) => b.callback_data === "refclick:spend:hsbc_red"));
  assert.ok(flat.some((b) => b.text.includes("分享") && b.url?.includes("t.me/share")));

  db.close();
});

test("WhatsApp interactive bank and card +/- lists stay within Meta 10-row limit", async () => {
  const { buildWhatsAppBankListRows, buildWhatsAppBankCardRows } = await import(
    "../src/whatsappWebhook.js"
  );
  const { db, catalogue } = createTestBot();
  const userId = "wa_85291234567";

  const p0 = buildWhatsAppBankListRows(catalogue, db, userId, 0);
  assert.ok(p0.rows.length <= 10);
  assert.ok(p0.totalPages >= 2);
  assert.ok(p0.rows.some((r) => r.id === "wa:banks:1"));

  db.addUserCard(userId, "hsbc_red");
  const bankCards = buildWhatsAppBankCardRows(catalogue, db, userId, 0, 0);
  assert.ok(bankCards.rows.length <= 10);
  const redRow = bankCards.rows.find((r) => r.id.endsWith(":hsbc_red"));
  assert.ok(redRow.title.startsWith("✅"));

  db.close();
});

test("promoRadar filters noise/loans, parses HK Chinese dates, and distills concise traffic copy", async () => {
  const {
    extractValidUntil,
    scanAndDistillPromos,
    formatSocialTrafficCopy,
  } = await import("../src/promoRadar.js");
  const { catalogue, db } = createTestBot();

  assert.equal(extractValidUntil("推廣期：即日起至2027年1月17日", "2026-12-28"), "2027-01-17");
  assert.equal(extractValidUntil("由2026年11月25日至12月31日", "2026-12-28"), "2026-12-31");
  assert.equal(extractValidUntil("適用於 2027 年 1 月 2 日至 31 日", "2026-12-28"), "2027-01-31");

  const sampleCandidates = [
    {
      source: "FlyForMiles (小斯)",
      title: "【中銀分期「易達錢」- 稅季貸款優惠】實際年利率低至1.38%",
      link: "https://example.com/loan",
      publishedAt: "2026-12-27T10:00:00Z",
      body: "稅季貸款現金回贈高達HK$25,000",
    },
    {
      source: "FlyForMiles (小斯)",
      title: "【DBS Black 額外迎新】經小斯申請指定DBS信用卡送高達HK$850",
      link: "https://example.com/competitor",
      publishedAt: "2026-12-27T10:00:00Z",
      body: "經小斯申請送超市禮券",
    },
    {
      source: "FlyForMiles (小斯)",
      title: "【恒生信用卡7-Eleven換購優惠】$71換購恒生特別版匹克球球拍！enJoy卡綁定yuu享3X積分！",
      link: "https://flyformiles.hk/88888",
      publishedAt: "2026-12-26T10:00:00Z",
      body: "由即日起至2027年1月17日，憑合資格恒生信用卡於香港7-Eleven店舖簽賬滿HK$200，即可$71換購特別版球拍，enJoy卡綁定yuu享3X積分！",
    },
    {
      source: "香港媒體優惠雷達",
      title: "大灣區航空x Citi卡85折機票優惠！東京大阪航點適用 - U Travel",
      link: "https://utravel.com.hk/99999",
      publishedAt: "2026-12-27T08:00:00Z",
      body: "憑Citi信用卡預訂大灣區航空機票並輸入優惠碼「CITI85」即享85折優惠，有效期至2027年2月28日。",
    },
  ];

  // Disable external AI calls in unit test
  const res = await scanAndDistillPromos({
    catalogue,
    rawCandidates: sampleCandidates,
    todayHkt: "2026-12-28",
    fetchImpl: async () => ({ ok: false, status: 500 }),
  });

  assert.equal(res.matchedCount, 2);
  const citiDeal = res.promos.find((p) => p.headline.includes("大灣區航空"));
  const hsDeal = res.promos.find((p) => p.headline.includes("7-Eleven"));

  assert.ok(citiDeal);
  assert.ok(!citiDeal.headline.includes("U Travel"));
  assert.equal(citiDeal.validUntil, "2027-02-28");
  assert.equal(citiDeal.sampleQuery, "買機票訂酒店 $3000");
  assert.match(citiDeal.conditionSummary, /CITI85/);

  assert.ok(hsDeal);
  assert.equal(hsDeal.cardId, "hangseng_enjoy");
  assert.equal(hsDeal.validUntil, "2027-01-17");
  assert.equal(hsDeal.sampleQuery, "7-Eleven $100");

  const social = formatSocialTrafficCopy(hsDeal, "hk_rebate_2026_bot");
  assert.match(social.threadsCopy, /t\.me\/hk_rebate_2026_bot\?start=deal_p_/);
  assert.match(social.whatsappCopy, /7-Eleven/);

  db.close();
});

test("Admin Telegram preview -> 1-click publish -> Channel post + social copy + deep-link traffic tracking", async () => {
  const { TelegramCardBot } = await import("../src/telegramBot.js");
  const { bot, db, catalogue } = createTestBot();

  const apiCalls = [];
  const tgBot = new TelegramCardBot({
    token: "dummy",
    db,
    catalogue,
    botHandler: bot,
    botUsername: "hk_rebate_2026_bot",
    fetchImpl: async () => ({ ok: false, status: 500 }),
  });
  tgBot.callApi = async (method, payload) => {
    apiCalls.push({ method, payload });
    return { message_id: 700 + apiCalls.length, ok: true };
  };

  const adminChatId = 90001;
  const visitorChatId = 90002;

  // 1. Admin binds public broadcast channel
  await tgBot.handleTextMessage(adminChatId, "/setchannel @hk_card_deals");
  assert.equal(tgBot.getPromoChannelId(), "@hk_card_deals");

  // 2. Run scan with 2 candidate deals -> pushes previews to Admin, NOT yet public in Bot
  const scanRes = await tgBot.runScanAndNotifyAdmin({
    triggerChatId: adminChatId,
    rawCandidates: [
      {
        source: "FlyForMiles (小斯)",
        title: "【滙豐Mastercard優惠】專有簽賬獎賞高達$850「獎賞錢」！",
        link: "https://flyformiles.hk/hsbc850",
        publishedAt: "2026-12-27T04:00:00Z",
        body: "於Reward+登記並累積合資格餐飲簽賬滿HK$8,000，享高達$850「獎賞錢」！推廣期至2027年1月31日。",
      },
      {
        source: "FlyForMiles (小斯)",
        title: "【恒生信用卡利園區優惠】簽賬享高達HK$2,000電子禮券！",
        link: "https://flyformiles.hk/leegardens",
        publishedAt: "2026-12-27T05:00:00Z",
        body: "即日起至2027年1月15日，於利園區手機簽賬滿HK$3,800享電子禮券。",
      },
    ],
  });
  assert.equal(scanRes.newlyInserted, 2);
  assert.equal(scanRes.sentPreviews, 2);

  // Before approval, regular user sees 0 published promos
  assert.equal(bot.latestPromosResult("tg_90002", { todayHkt: "2026-12-28" }).promos.length, 0);

  const pending = db.getPendingPromos("2026-12-28", 5);
  assert.equal(pending.length, 2);
  const targetPromo = pending[0];
  const secondPromo = pending[1];

  // 3. Non-admin cannot publish
  apiCalls.length = 0;
  await tgBot.handleCallbackQuery({
    id: "cb_unauth",
    message: { chat: { id: visitorChatId }, message_id: 10 },
    data: `pubpromo:${targetPromo.id}`,
  });
  assert.equal(db.getPromoById(targetPromo.id).status, "pending");

  // 4. Admin taps "✅ 一鍵發佈" -> broadcasts to @hk_card_deals + publishes to Bot + sends 1-tap social copy
  apiCalls.length = 0;
  await tgBot.handleCallbackQuery({
    id: "cb_pub",
    message: { chat: { id: adminChatId }, message_id: 11 },
    data: `pubpromo:${targetPromo.id}`,
  });

  assert.equal(db.getPromoById(targetPromo.id).status, "published");

  const channelPost = apiCalls.find(
    (c) => c.method === "sendMessage" && c.payload.chat_id === "@hk_card_deals"
  );
  assert.ok(channelPost, "Should post approved promo to @hk_card_deals");
  const channelButtons = channelPost.payload.reply_markup.inline_keyboard.flat();
  assert.ok(
    channelButtons.some((b) =>
      b.url?.includes(`https://t.me/hk_rebate_2026_bot?start=deal_${targetPromo.id}`)
    ),
    "Channel post should include deep-link back into Bot calculator"
  );

  const socialMsg = apiCalls.find(
    (c) =>
      c.method === "sendMessage" &&
      c.payload.chat_id === adminChatId &&
      c.payload.text.includes("Threads / IG")
  );
  assert.ok(socialMsg, "Should send 1-tap copyable Threads/IG and WhatsApp short copy to Admin");

  // 5. Admin skips second promo
  await tgBot.handleCallbackQuery({
    id: "cb_skip",
    message: { chat: { id: adminChatId }, message_id: 12 },
    data: `skippromo:${secondPromo.id}`,
  });
  assert.equal(db.getPromoById(secondPromo.id).status, "skipped");

  // 6. Regular user now sees the published promo under "🔥 最新優惠"
  const liveDeals = bot.latestPromosResult("tg_90002", { todayHkt: "2026-12-28" });
  assert.equal(liveDeals.promos.length, 1);
  assert.equal(liveDeals.promos[0].id, targetPromo.id);

  // 7. New visitor enters Bot via Channel/Threads deep-link (/start deal_<id>)
  apiCalls.length = 0;
  await tgBot.handleTextMessage(visitorChatId, `/start deal_${targetPromo.id}`);
  const landingMsg = apiCalls.find(
    (c) => c.method === "sendMessage" && c.payload.chat_id === visitorChatId
  );
  assert.ok(landingMsg);
  assert.match(landingMsg.payload.text, /即場幫你試算/);

  // 8. Traffic attribution appears in /stats
  const statsText = bot.clickStatsMessage();
  assert.match(statsText, /已發佈 \*1\* 則/);
  assert.match(statsText, /優惠引流點擊：\*1\*/);

  db.close();
});

test("published_promos.json seeds Bot 🔥 最新優惠 section and promotes pending items", () => {
  const { bot, db } = createTestBot();
  const snap = JSON.parse(
    fs.readFileSync(new URL("../data/published_promos.json", import.meta.url), "utf8")
  );
  assert.ok(Array.isArray(snap.promos) && snap.promos.length >= 5);

  // Pre-insert first promo as pending to simulate Railway DB after boot scan
  db.insertScannedPromo(snap.promos[0], "pending");
  assert.equal(db.getPromoById(snap.promos[0].id).status, "pending");

  const seeded = db.seedPublishedPromos(snap.promos, "2026-12-28");
  assert.ok(seeded >= 5);
  assert.equal(db.getPromoById(snap.promos[0].id).status, "published");

  const res = bot.latestPromosResult("tg_user", { todayHkt: "2026-12-28" });
  assert.equal(res.promos.length, 5);
  assert.match(res.text, /全港最新信用卡優惠精選/);
  assert.match(res.text, /850「獎賞錢」/);

  db.close();
});

test("Adding Bot as Channel Admin (my_chat_member) auto-binds channel, pins welcome post, and seeds 5 deals", async () => {
  const { TelegramCardBot } = await import("../src/telegramBot.js");
  const { bot, db, catalogue } = createTestBot();
  const snap = JSON.parse(
    fs.readFileSync(new URL("../data/published_promos.json", import.meta.url), "utf8")
  );
  const futurePromos = snap.promos.map((p) => ({ ...p, validUntil: "2099-12-31" }));
  db.seedPublishedPromos(futurePromos, "2026-12-28");

  const apiCalls = [];
  const tgBot = new TelegramCardBot({
    token: "dummy",
    db,
    catalogue,
    botHandler: bot,
    botUsername: "hk_rebate_2026_bot",
  });
  tgBot.callApi = async (method, payload) => {
    apiCalls.push({ method, payload });
    return { message_id: 500 + apiCalls.length, ok: true };
  };

  const ownerId = 777001;
  await tgBot.processUpdate({
    my_chat_member: {
      chat: {
        id: -1009876543210,
        title: "香港信用卡回贈・著數雷達",
        username: "hk_card_radar",
        type: "channel",
      },
      from: { id: ownerId },
      new_chat_member: { status: "administrator" },
    },
  });

  // 1. Channel auto-bound
  assert.equal(tgBot.getPromoChannelId(), "@hk_card_radar");

  // 2. Bio set, welcome post sent & pinned, 5 promos posted to channel, and owner DM sent
  assert.ok(apiCalls.some((c) => c.method === "setChatDescription" && c.payload.chat_id === "@hk_card_radar"));
  assert.ok(apiCalls.some((c) => c.method === "pinChatMessage" && c.payload.chat_id === "@hk_card_radar"));
  const channelMsgs = apiCalls.filter(
    (c) => c.method === "sendMessage" && c.payload.chat_id === "@hk_card_radar"
  );
  assert.equal(channelMsgs.length, 6); // 1 pinned welcome post + 5 verified HK deals

  const ownerDm = apiCalls.find(
    (c) => c.method === "sendMessage" && c.payload.chat_id === ownerId
  );
  assert.ok(ownerDm);
  assert.match(ownerDm.payload.text, /成功偵測並自動開好 Channel/);

  db.close();
});

test("Web Portal serves Matte-Titanium HTML, /api/promos, /api/cards, /api/calculate, and preserves /health", async () => {
  const http = await import("node:http");
  const { createWebPortalHandler } = await import("../src/webPortal.js");
  const { bot, db, catalogue } = createTestBot();
  const snap = JSON.parse(
    fs.readFileSync(new URL("../data/published_promos.json", import.meta.url), "utf8")
  );
  const futurePromos = snap.promos.map((p) => ({ ...p, validUntil: "2099-12-31" }));
  db.seedPublishedPromos(futurePromos, "2026-12-28");

  const webPortal = createWebPortalHandler({ db, catalogue, botHandler: bot });
  const srv = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    if (await webPortal(req, res, reqUrl)) return;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
  });

  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Browser HTML landing page
    const htmlRes = await fetch(`${base}/`, { headers: { Accept: "text/html" } });
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /埋單一秒，計出最高回贈/);
    assert.match(html, /og-titanium\.jpg/);

    // 2. Live calculate API (Sushiro $600 -> HSBC Red 8%)
    const calcRes = await fetch(
      `${base}/api/calculate?q=${encodeURIComponent("壽司郎 $600")}`
    );
    const calc = await calcRes.json();
    assert.equal(calc.ready[0].id, "hsbc_red");
    assert.equal(calc.ready[0].netRate, 0.08);
    assert.equal(calc.ready[0].netReward, 48);

    // 3. Wallet-filtered calculate API suggests higher-rate unowned upgrade
    const filteredRes = await fetch(
      `${base}/api/calculate?q=${encodeURIComponent("壽司郎 $600")}&cards=sc_smart`
    );
    const filtered = await filteredRes.json();
    assert.equal(filtered.ready[0].id, "sc_smart");
    assert.ok(filtered.upgrades.length >= 1);

    // 4. Promos & Cards APIs + /health JSON preservation
    const promos = await (await fetch(`${base}/api/promos`)).json();
    assert.equal(promos.promos.length, 5);
    const cards = await (await fetch(`${base}/api/cards`)).json();
    assert.ok(cards.totalCards >= 73);
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.status, "ok");
  } finally {
    srv.close();
    db.close();
  }
});

test("all 73 cards use real official HK bank URLs, and MGM referral codes + bank-wide bulk import work across Bot, Channel & Web", async () => {
  const http = await import("node:http");
  const { createWebPortalHandler } = await import("../src/webPortal.js");
  const { formatChannelPromoPost } = await import("../src/promoRadar.js");
  const { bot, db, catalogue } = createTestBot();

  // 1. Zero example.com dead URLs remain
  for (const c of catalogue.getAllCards()) {
    assert.ok(
      c.referral_url && !c.referral_url.includes("example.com"),
      `Card ${c.id} should have a real official bank URL`
    );
  }

  // 2. Code-only MGM override (/setcode) preserves official bank URL & adds 1-tap code
  const codeReply = bot.setReferralLinkMessage(
    "Mox MOX8888 | 開戶簽賬賺高達 $1,000",
    "code"
  );
  assert.match(codeReply, /Mox Credit/);
  assert.match(codeReply, /MOX8888/);

  const moxCard = catalogue.getCardById("mox_credit");
  const moxRef = bot.getEffectiveReferral(moxCard);
  assert.equal(moxRef.referralCode, "MOX8888");
  assert.match(moxRef.url, /^https:\/\/mox\.com\//);
  const moxDetail = bot.cardApplyDetailMessage(moxCard);
  assert.match(moxDetail.text, /`MOX8888`/);

  // 3. Multi-line bank-wide bulk import (/setref) updates all AEON & PrimeCredit cards in 1 shot
  const bulkInput = [
    "bank:AEON | code:AEON777 | App 填推薦碼享額外迎新",
    "bank:安信 | code:OMY999 | https://my-mgm.hk/omy | EarnMORE/WeWa 推薦獎賞",
  ].join("\n");
  const bulkReply = bot.setReferralLinkMessage(bulkInput, "auto");
  assert.match(bulkReply, /AEON\*（共 3 張卡）/);
  assert.match(bulkReply, /安信\*（共 3 張卡）/);

  assert.equal(bot.getEffectiveReferral(catalogue.getCardById("aeon_wakuwaku")).referralCode, "AEON777");
  assert.equal(bot.getEffectiveReferral(catalogue.getCardById("aeon_purple")).referralCode, "AEON777");
  assert.equal(bot.getEffectiveReferral(catalogue.getCardById("earnmore")).referralCode, "OMY999");
  assert.equal(bot.getEffectiveReferral(catalogue.getCardById("wewa_vs")).url, "https://my-mgm.hk/omy");

  // 4. Channel post embeds referralCode when present
  const chPost = formatChannelPromoPost(
    {
      id: "p_test",
      headline: "【AEON WAKUWAKU】日本簽賬高達 6% 回贈",
      rewardSummary: "網購 6% 現金回贈",
      conditionSummary: "免登記",
      validUntil: "2027-03-31",
      sampleQuery: "網購 $1500",
    },
    bot.getEffectiveReferral(catalogue.getCardById("aeon_wakuwaku"))
  );
  assert.match(chPost, /`AEON777`/);

  // 5. Web Portal /api/calculate exposes referralCode & /api/refcopy logs click stats
  const webPortal = createWebPortalHandler({ db, catalogue, botHandler: bot });
  const srv = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    if (await webPortal(req, res, reqUrl)) return;
    res.writeHead(404).end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;

  try {
    const calc = await (
      await fetch(`${base}/api/calculate?q=${encodeURIComponent("網購 $1500")}&cards=aeon_wakuwaku`)
    ).json();
    assert.equal(calc.ready[0].referralCode, "AEON777");

    await fetch(`${base}/api/refcopy?card=mox_credit`);
    const stats = db.getClickStats();
    assert.equal(stats.totalClicks, 1);
  } finally {
    srv.close();
    db.close();
  }
});

test("updated HK merchant aliases, HSBC Red overseas 8% rule, and Deliveroo removal work", () => {
  const { catalogue, db } = createTestBot();
  const pick = (ids) => ids.map((id) => catalogue.getCardById(id)).filter(Boolean);

  // Category detection for common HK stores
  assert.ok(_parse("7仔買嘢 $50").categories.includes("supermarket"));
  assert.ok(_parse("ParknShop $300").categories.includes("supermarket"));
  assert.ok(_parse("萬寧買口罩 $200").categories.includes("supermarket"));
  assert.ok(_parse("M記食早餐 $45").categories.includes("dining"));
  assert.ok(_parse("Keeta叫外賣 $120").categories.includes("dining"));
  assert.ok(_parse("搭Citybus $20").categories.includes("transport"));
  assert.ok(_parse("Caltex入油 $500").categories.includes("transport"));
  assert.ok(_parse("OLIVE YOUNG $500").isOverseas);

  // Card merchant alias matching
  const { ready: redOy } = _split(pick(["hsbc_red"]), _parse("OLIVE YOUNG $500"));
  assert.equal(redOy[0].grossRate, 0.08);
  assert.equal(redOy[0].fxFeeRate, 0.0195);

  const { ready: scM } = _split(pick(["sc_smart"]), _parse("M記 $100"));
  assert.equal(scM[0].grossRate, 0.05);

  const { ready: enjoy7 } = _split(pick(["hangseng_enjoy"]), _parse("7仔 $50"));
  assert.equal(enjoy7[0].grossRate, 0.015);

  // Deliveroo exited HK in April 2025 so should not remain in SC Smart merchant list
  const scSmart = catalogue.getCardById("sc_smart");
  assert.ok(
    !scSmart.rules.some((r) => (r.merchants || []).some((m) => /deliveroo/i.test(m)))
  );

  db.close();
});

test("AI promo patch guardrails reject same-day, overly broad, and dominated overlapping rules", async () => {
  const { filterVerifiedPatches, applyVerifiedPatches } = await import(
    "../src/updatePromos.js"
  );
  const mockData = {
    cards: [
      {
        id: "dbs_live_fresh",
        name: { zh: "DBS Live Fresh 信用卡" },
        rules: [{ categories: ["online"], rate: 0.054, monthly_cap_spend: 3000 }],
      },
    ],
  };
  const today = "2026-12-29";
  const patches = [
    // 1. Rejected: valid_until equals today
    {
      card_id: "dbs_live_fresh",
      rule: { categories: ["dining"], rate: 0.05, valid_until: today, note: "today expiry" },
    },
    // 2. Rejected: overly broad (>2 categories) without merchants or cap
    {
      card_id: "dbs_live_fresh",
      rule: {
        categories: ["online", "dining", "travel"],
        rate: 0.06,
        valid_until: "2027-02-28",
        note: "too broad",
      },
    },
    // 3. Rejected: overlaps existing online 5.4% with lower 5% rate
    {
      card_id: "dbs_live_fresh",
      rule: {
        categories: ["online"],
        rate: 0.05,
        monthly_cap_spend: 3000,
        valid_until: "2027-02-28",
        note: "duplicate lower rate",
      },
    },
    // 4. Accepted: future expiry, specific merchant, valid rate
    {
      card_id: "dbs_live_fresh",
      rule: {
        categories: ["travel"],
        merchants: ["國泰"],
        rate: 0.08,
        monthly_cap_spend: 5000,
        requires_registration: true,
        valid_until: "2027-01-31",
        note: "限時國泰機票 8%",
      },
    },
  ];

  const { accepted, rejected } = filterVerifiedPatches(mockData, patches, today);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].rule.note, "限時國泰機票 8%");
  assert.equal(rejected.length, 3);
  assert.deepEqual(
    rejected.map((r) => r.reason),
    [
      "missing_or_non_future_valid_until",
      "overly_broad_uncapped_rule",
      "overlaps_existing_equal_or_higher_rule",
    ]
  );

  const applied = applyVerifiedPatches(mockData, patches, today);
  assert.equal(applied, 1);
  assert.equal(mockData.cards[0].rules.length, 2);
});

test("HK merchant directory JSON auto-classifies stores without collision across Engine, Bot, and Web API", async () => {
  const http = await import("node:http");
  const { createWebPortalHandler } = await import("../src/webPortal.js");
  const { getAllMerchants, matchMerchants } = await import("../src/merchantCatalogue.js");

  const merchants = getAllMerchants();
  assert.ok(merchants.length >= 80, `Expected >= 80 HK merchants, got ${merchants.length}`);

  // Specific store names must NOT collide with shorter overlapping aliases
  const elec = matchMerchants("百老匯電器買電視 $3000");
  assert.equal(elec.length, 1);
  assert.equal(elec[0].category, "online");

  const cinema = matchMerchants("百老匯戲院睇戲 $240");
  assert.equal(cinema.length, 1);
  assert.equal(cinema[0].category, "entertainment");

  const pnsOnline = _parse("百佳網店 $500");
  assert.equal(pnsOnline.primaryCategory, "online");
  assert.equal(pnsOnline.matchedMerchants[0].id, "parknshop_online");

  // Overseas-flagged store sets isOverseas even without country prefix
  const oy = _parse("OLIVE YOUNG $500");
  assert.equal(oy.isOverseas, true);
  assert.equal(oy.matchedMerchants[0].id, "olive_young");

  // Bot commands & spend badge
  const { bot, db, catalogue } = createTestBot();
  const dirReply = bot.handleMessage("u_dir", "商戶");
  assert.match(dirReply, /香港常用商戶自動分類/);
  assert.match(dirReply, /餐飲／食飯/);

  const superReply = bot.handleMessage("u_dir", "店舖 超市");
  assert.match(superReply, /百佳 ParknShop/);
  assert.match(superReply, /7-Eleven/);

  const spendReply = bot.handleMessage("u_dir", "7仔 $50");
  assert.match(spendReply, /自動辨識：7-Eleven/);

  // Web Portal /api/merchants & /api/calculate
  const webPortal = createWebPortalHandler({ db, catalogue, botHandler: bot });
  const srv = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    if (await webPortal(req, res, reqUrl)) return;
    res.writeHead(404).end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const mRes = await (await fetch(`${base}/api/merchants?cat=supermarket`)).json();
    assert.ok(mRes.totalMerchants >= 80);
    assert.ok(mRes.merchants.some((m) => m.id === "parknshop"));

    const calcRes = await (
      await fetch(`${base}/api/calculate?q=${encodeURIComponent("譚仔 $100")}`)
    ).json();
    assert.equal(calcRes.matchedMerchants[0].id, "tamjai");
    assert.equal(calcRes.matchedMerchants[0].category, "dining");
  } finally {
    srv.close();
    db.close();
  }
});

test("simplified Bot and Web menus remove 今日帶咩卡 and 加／減卡 clutter", async () => {
  const { MAIN_REPLY_KEYBOARD, TelegramCardBot } = await import("../src/telegramBot.js");
  const { bot, db, catalogue } = createTestBot();
  const tgBot = new TelegramCardBot({ token: "dummy", db, catalogue, botHandler: bot });

  // Reply keyboard has only 2 compact rows (4 buttons): 最新優惠/商戶分類, 付款方式/新卡推介
  const labels = MAIN_REPLY_KEYBOARD.keyboard.flat().map((b) => b.text);
  assert.deepEqual(labels, ["🔥 最新優惠", "🏪 商戶分類", "💳 付款方式", "🌟 新卡推介"]);

  const help = bot.helpMessage("u_simple");
  assert.doesNotMatch(help, /今日帶咩卡|加／減卡/);
  assert.match(help, /商戶分類/);

  const actionKb = tgBot.buildActionInlineKeyboard([catalogue.getCardById("hsbc_red")], "u_simple", "spend");
  const actionLabels = actionKb.inline_keyboard.flat().map((b) => b.text);
  assert.ok(!actionLabels.some((t) => t.includes("今日帶咩卡")));

  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), "public/index.html"), "utf8");
  assert.doesNotMatch(indexHtml, /wallet-toggle-btn|wallet-drawer|今日帶咩卡/);

  db.close();
});



