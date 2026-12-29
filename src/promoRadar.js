import crypto from "node:crypto";

export const DEFAULT_BOT_USERNAME = "hk_rebate_2026_bot";
export const DEFAULT_PROMO_CHANNEL = "@hk_rebate_deals";

export const OPENROUTER_FREE_MODELS = [
  "google/gemma-4-26b-a4b-it:free",
  "nvidia/nemotron-3.5-lightning:free",
  "z-ai/glm-5.3:free",
  "openrouter/free",
];

const WP_API_SOURCES = [
  {
    name: "FlyForMiles (小斯)",
    apiUrl:
      "https://flyformiles.hk/wp-json/wp/v2/posts?per_page=10&_fields=id,date,date_gmt,link,title,excerpt,content",
    rssUrl: "https://flyformiles.hk/feed/",
    requireCardKeyword: false,
  },
  {
    name: "HKCashRebate",
    apiUrl:
      "https://hkcashrebate.com/wp-json/wp/v2/posts?per_page=8&_fields=id,date,date_gmt,link,title,excerpt,content",
    rssUrl: "https://hkcashrebate.com/feed/",
    requireCardKeyword: false,
  },
  {
    name: "RunHotel 旅遊餐飲優惠",
    apiUrl:
      "https://www.runhotel.hk/wp-json/wp/v2/posts?per_page=8&_fields=id,date,date_gmt,link,title,excerpt,content",
    rssUrl: "https://www.runhotel.hk/feed",
    requireCardKeyword: true,
  },
];

const GOOGLE_NEWS_HK_CARDS_URL =
  "https://news.google.com/rss/search?q=" +
  encodeURIComponent(
    "(滙豐 OR 恒生 OR 渣打 OR 中銀 OR 星展 OR 東亞 OR 安信 OR AEON OR Citi OR Mox OR 信銀 OR 大新 OR 美國運通) 信用卡 (優惠 OR 回贈 OR 獎賞錢 OR 里數 OR 折扣 OR 迎新) -回饋 -台幣 -私人貸款 -稅貸 when:7d"
  ) +
  "&hl=zh-HK&gl=HK&ceid=HK:zh-Hant";

const EXCLUDE_NOISE_REGEX =
  /私人貸款|稅季貸款|稅貸|易達錢|結餘轉戶|定期存款|定存年利率|樓宇按揭|按揭計劃|月租優惠|穩定幣|RedCoin|寵物友善巴士|台幣|NT\$|新台幣|悠遊卡|經小斯申請|經里先生申請|經MoneyHero申請|經MoneySmart申請|小斯獨家|里先生獨家|小斯優惠|里先生優惠|MoneyHero獨家/i;

const CARD_SIGNAL_REGEX =
  /信用卡|Mastercard|Visa|銀聯|UnionPay|JCB|美國運通|AMEX|獎賞錢|\+FUN\s*Dollars|RC|Red\s*卡|EveryMile|MMPOWER|Travel\+|enJoy\s*卡|Smart\s*卡|Simply\s*Cash|EarnMORE|WeWa|WAKUWAKU|Live\s*Fresh|Eminent|COMPASS\s*VISA|Citi\s*卡|Citi\s*Cash\s*Back|PremierMiles|Mox\s*Credit|Chill\s*卡|Cheers\s*卡|Motion\s*卡/i;

const OFFER_SIGNAL_REGEX =
  /優惠|回贈|獎賞|迎新|折扣|[0-9]+折|減\s*(?:HK)?\$|高達\s*(?:HK)?\$|里數|換購|買一送一|禮券|現金券|[0-9]+X\s*積分|額外\s*[0-9.]+%|推廣碼|優惠碼/i;

const BANK_PRIMARY_CARDS = [
  {
    kws: ["滙豐", "匯豐", "hsbc"],
    bankLabel: "滙豐信用卡",
    byNetwork: {
      mastercard: "hsbc_red",
      visa: "hsbc_vs",
      unionpay: "hsbc_pulse",
    },
    defaultCardId: "hsbc_red",
  },
  {
    kws: ["恒生", "恆生", "hang seng", "hangseng"],
    bankLabel: "恒生信用卡",
    byNetwork: {
      mastercard: "hangseng_mmpower",
      visa: "hangseng_travel_plus",
      unionpay: "hangseng_unionpay",
    },
    defaultCardId: "hangseng_mmpower",
  },
  {
    kws: ["渣打", "standard chartered"],
    bankLabel: "渣打信用卡",
    byNetwork: {
      mastercard: "sc_cathay",
      visa: "sc_smart",
    },
    defaultCardId: "sc_smart",
  },
  {
    kws: ["星展", "dbs"],
    bankLabel: "DBS 信用卡",
    byNetwork: {
      mastercard: "dbs_black_world",
      visa: "dbs_eminent",
    },
    defaultCardId: "dbs_eminent",
  },
  {
    kws: ["花旗", "citi", "citibank"],
    bankLabel: "Citi 信用卡",
    byNetwork: {
      mastercard: "citi_rewards",
      visa: "citi_cash_back",
    },
    defaultCardId: "citi_cash_back",
  },
  {
    kws: ["中銀", "boc"],
    bankLabel: "中銀信用卡",
    byNetwork: {
      mastercard: "boc_chill",
      visa: "boc_cheers_vi",
      unionpay: "boc_go_diamond",
    },
    defaultCardId: "boc_chill",
  },
  {
    kws: ["東亞", "bea"],
    bankLabel: "東亞信用卡",
    byNetwork: {
      mastercard: "bea_world",
      jcb: "bea_jcb_platinum",
    },
    defaultCardId: "bea_goal",
  },
  {
    kws: ["安信", "earnmore", "wewa", "primecredit"],
    bankLabel: "安信信用卡",
    byNetwork: {
      visa: "wewa_vs",
      unionpay: "earnmore",
    },
    defaultCardId: "earnmore",
  },
  {
    kws: ["aeon"],
    bankLabel: "AEON 信用卡",
    byNetwork: {
      jcb: "aeon_wakuwaku",
      visa: "aeon_purple",
      mastercard: "aeon_jal",
    },
    defaultCardId: "aeon_wakuwaku",
  },
  {
    kws: ["美國運通", "amex", "american express"],
    bankLabel: "美國運通信用卡",
    byNetwork: {},
    defaultCardId: "amex_explorer",
  },
  {
    kws: ["mox"],
    bankLabel: "Mox Credit",
    byNetwork: {},
    defaultCardId: "mox_credit",
  },
  {
    kws: ["信銀", "cncbi", "motion"],
    bankLabel: "信銀國際信用卡",
    byNetwork: {},
    defaultCardId: "cncbi_motion",
  },
  {
    kws: ["大新", "dah sing"],
    bankLabel: "大新信用卡",
    byNetwork: {},
    defaultCardId: "dahsing_one_plus",
  },
  {
    kws: ["富邦", "fubon"],
    bankLabel: "富邦信用卡",
    byNetwork: {},
    defaultCardId: "fubon_in",
  },
  {
    kws: ["工銀", "icbc"],
    bankLabel: "ICBC 信用卡",
    byNetwork: {},
    defaultCardId: "icbc_horoscope",
  },
  {
    kws: ["建行", "ccb"],
    bankLabel: "建行(亞洲)信用卡",
    byNetwork: {},
    defaultCardId: "ccb_eye_plus_vi",
  },
  {
    kws: ["交銀", "交通銀行", "bocom"],
    bankLabel: "交通銀行信用卡",
    byNetwork: {},
    defaultCardId: "bocom_credit",
  },
  {
    kws: ["sim credit", "sim world", "sim卡"],
    bankLabel: "sim 信用卡",
    byNetwork: {},
    defaultCardId: "sim_credit",
  },
];

const SPECIFIC_CARD_PATTERNS = [
  { regex: /滙豐\s*Red|匯豐\s*Red|HSBC\s*Red/i, cardId: "hsbc_red" },
  { regex: /EveryMile/i, cardId: "hsbc_everymile" },
  { regex: /滙豐\s*Visa\s*Signature|HSBC\s*VS/i, cardId: "hsbc_vs" },
  { regex: /Pulse|滙豐銀聯/i, cardId: "hsbc_pulse" },
  { regex: /MMPOWER/i, cardId: "hangseng_mmpower" },
  { regex: /Travel\+/i, cardId: "hangseng_travel_plus" },
  { regex: /enJoy\s*卡|恒生\s*enJoy/i, cardId: "hangseng_enjoy" },
  { regex: /渣打\s*Smart|SC\s*Smart/i, cardId: "sc_smart" },
  { regex: /Simply\s*Cash/i, cardId: "sc_simply_cash" },
  { regex: /渣打國泰/i, cardId: "sc_cathay" },
  { regex: /Live\s*Fresh/i, cardId: "dbs_live_fresh" },
  { regex: /DBS\s*Eminent|星展\s*Eminent/i, cardId: "dbs_eminent" },
  { regex: /DBS\s*Black/i, cardId: "dbs_black_world" },
  { regex: /COMPASS\s*VISA/i, cardId: "dbs_compass" },
  { regex: /Citi\s*Cash\s*Back/i, cardId: "citi_cash_back" },
  { regex: /Citi\s*PremierMiles/i, cardId: "citi_premiermiles" },
  { regex: /Citi\s*Rewards/i, cardId: "citi_rewards" },
  { regex: /Citi\s*The\s*Club/i, cardId: "citi_the_club" },
  { regex: /Citi\s*Prestige/i, cardId: "citi_prestige" },
  { regex: /中銀\s*Chill|BOC\s*Chill/i, cardId: "boc_chill" },
  { regex: /中銀\s*Cheers|BOC\s*Cheers/i, cardId: "boc_cheers_vi" },
  { regex: /崇光.*卡|SOGO.*Visa/i, cardId: "boc_sogo_vs" },
  { regex: /中銀\s*Go/i, cardId: "boc_go_diamond" },
  { regex: /WAKUWAKU/i, cardId: "aeon_wakuwaku" },
  { regex: /AEON.*JCB/i, cardId: "aeon_wakuwaku" },
  { regex: /EarnMORE/i, cardId: "earnmore" },
  { regex: /WeWa/i, cardId: "wewa_unionpay" },
  { regex: /Mox\s*Credit/i, cardId: "mox_credit" },
  { regex: /東亞.*GOAL|BEA\s*GOAL/i, cardId: "bea_goal" },
  { regex: /東亞.*JCB/i, cardId: "bea_jcb_platinum" },
  { regex: /東亞.*World/i, cardId: "bea_world" },
  { regex: /Explorer/i, cardId: "amex_explorer" },
  { regex: /Blue\s*Cash/i, cardId: "amex_blue_cash" },
  { regex: /Motion\s*信用卡|信銀.*Motion/i, cardId: "cncbi_motion" },
  { regex: /ONE\+/i, cardId: "dahsing_one_plus" },
  { regex: /ShopBack|富邦\s*iN/i, cardId: "fubon_in" },
];

export function getTodayHkt() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function decodeHtmlEntities(input) {
  return String(input || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&ndash;/gi, "–")
    .replace(/&mdash;/gi, "—")
    .replace(/&hellip;/gi, "…")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#039;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

export function stripHtmlToText(html) {
  const withBreaks = String(html || "").replace(
    /<\/?(?:p|div|li|br|h[1-6]|tr)\b[^>]*>/gi,
    "\n"
  );
  return decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

export function cleanHeadline(rawTitle) {
  let title = stripHtmlToText(rawTitle)
    .replace(/\s+[-|｜]\s*(?:U\s*Travel|U\s*Food|UHK[^|]*|新假期|香港01|HK01|香港經濟日報[^|]*|HKET|香港財經時報[^|]*|HKBT|港生活|unwire(?:\.hk)?|巴士的報|星島頭條|東網|am730|Yahoo[^|]*|經濟一週|FlyForMiles|小斯|里先生|RunHotel).*$/i, "")
    .replace(/\s+-\s+[A-Za-z0-9\u4e00-\u9fa5 .]{2,16}$/, "")
    .replace(/[！!｜|\s]*(?:即睇優惠碼|即睇登記詳情|即睇詳情|附登記教學|附教學|詳情一覽)[！!]*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (title.length > 56) {
    const cut = title.slice(0, 55);
    const punctIdx = Math.max(
      cut.lastIndexOf("！"),
      cut.lastIndexOf("｜"),
      cut.lastIndexOf("，"),
      cut.lastIndexOf(" ")
    );
    title = (punctIdx >= 24 ? cut.slice(0, punctIdx) : cut) + "…";
  }
  return title;
}

export function computePromoId(title, link = "") {
  const normTitle = cleanHeadline(title)
    .toLowerCase()
    .replace(/[【】\[\]()（）「」『』！!？?，,。.:：|\s\-_/]/g, "")
    .slice(0, 48);
  const seed = normTitle || String(link || "").trim();
  const hash = crypto.createHash("sha256").update(seed).digest("hex").slice(0, 10);
  return `p_${hash}`;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function lastDayOfMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function buildValidIsoDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (y < 2025 || y > 2035 || m < 1 || m > 12) return null;
  const maxD = lastDayOfMonth(y, m);
  if (d < 1 || d > maxD) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

export function extractValidUntil(text, todayHkt = getTodayHkt()) {
  const s = String(text || "");
  const refYear = Number(todayHkt.slice(0, 4));
  const refMonth = Number(todayHkt.slice(5, 7));

  // 1. Explicit range with full end year: 至 2027 年 1 月 17 日
  const fullEndMatch = s.match(
    /(?:至|到|截止|有效期至|推廣期至|適用於[^。]{0,18}至)\s*(202[5-9])\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/
  );
  if (fullEndMatch) {
    const iso = buildValidIsoDate(fullEndMatch[1], fullEndMatch[2], fullEndMatch[3]);
    if (iso) return iso;
  }

  // 2. Range sharing year & month: 2027 年 1 月 2 日至 31 日
  const sameMonthRange = s.match(
    /(202[5-9])\s*年\s*(\d{1,2})\s*月\s*\d{1,2}\s*日\s*(?:起)?\s*(?:至|到|-|–)\s*(\d{1,2})\s*日/
  );
  if (sameMonthRange) {
    const iso = buildValidIsoDate(
      sameMonthRange[1],
      sameMonthRange[2],
      sameMonthRange[3]
    );
    if (iso) return iso;
  }

  // 3. Range sharing start year: 2026年11月25日至12月31日
  const sameYearRange = s.match(
    /(202[5-9])\s*年\s*(\d{1,2})\s*月\s*\d{1,2}\s*日\s*(?:起)?\s*(?:至|到|-|–)\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/
  );
  if (sameYearRange) {
    let endYear = Number(sameYearRange[1]);
    const startM = Number(sameYearRange[2]);
    const endM = Number(sameYearRange[3]);
    if (endM < startM) endYear += 1;
    const iso = buildValidIsoDate(endYear, endM, sameYearRange[4]);
    if (iso) return iso;
  }

  // 4. Year + month range: 2027 年 1 至 2 月
  const monthSpanMatch = s.match(
    /(202[5-9])\s*年\s*\d{1,2}\s*(?:月)?\s*(?:至|到|-|–)\s*(\d{1,2})\s*月/
  );
  if (monthSpanMatch) {
    const y = Number(monthSpanMatch[1]);
    const m = Number(monthSpanMatch[2]);
    const iso = buildValidIsoDate(y, m, lastDayOfMonth(y, m));
    if (iso) return iso;
  }

  // 5. Short month/day deadline without year: 即日起至 1 月 17 日 / 至 12 月 31 日
  const noYearEnd = s.match(
    /(?:即日起至|推廣期至|優惠期至|有效期至|截止日期[：:]?)\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/
  );
  if (noYearEnd) {
    const endM = Number(noYearEnd[1]);
    let y = refYear;
    if (refMonth >= 11 && endM <= 4) y += 1;
    const iso = buildValidIsoDate(y, endM, noYearEnd[2]);
    if (iso) return iso;
  }

  return null;
}

export function isRelevantCreditCardPromo(item, todayHkt = getTodayHkt(), maxAgeDays = 16) {
  const combined = `${item.title || ""}\n${(item.body || item.summary || "").slice(0, 800)}`;

  if (EXCLUDE_NOISE_REGEX.test(combined.slice(0, 360))) {
    return false;
  }
  if (!CARD_SIGNAL_REGEX.test(combined)) {
    return false;
  }
  if (!OFFER_SIGNAL_REGEX.test(combined)) {
    return false;
  }

  // Exclude evergreen card review / roundup pages so we only surface real promos
  if (/比較\/推薦組合|邊張好？|全攻略$/.test(String(item.title || "").trim())) {
    return false;
  }

  // Check publication date freshness when available
  if (item.publishedAt) {
    const pubMs = Date.parse(item.publishedAt);
    const refMs = Date.parse(`${todayHkt}T23:59:59+08:00`);
    if (Number.isFinite(pubMs) && Number.isFinite(refMs)) {
      const ageDays = (refMs - pubMs) / (24 * 3600 * 1000);
      if (ageDays > maxAgeDays) return false;
    }
  }

  // Drop already-expired promos
  const validUntil = extractValidUntil(`${item.title}\n${item.body || item.summary || ""}`, todayHkt);
  if (validUntil && validUntil < todayHkt) {
    return false;
  }

  return true;
}

function detectScenarioFromText(text) {
  if (!text) return null;
  // Strip gift-voucher mentions ("超市禮券") before detecting supermarket spend
  const cleaned = String(text).replace(/(?:超市|百佳|惠康)(?:現金)?禮券/g, "");

  if (/7-eleven|7-11|7仔|ok便利店|circle\s*k|便利店/i.test(cleaned)) {
    return { category: "supermarket", sampleQuery: "7-Eleven $100" };
  }
  if (/壽司郎|sushiro/i.test(cleaned)) {
    return { category: "dining", sampleQuery: "壽司郎 $600" };
  }
  if (/譚仔|三哥|tamjai|samgor/i.test(cleaned)) {
    return { category: "dining", sampleQuery: "譚仔 $100" };
  }
  if (/麥當勞|m記|麥記|mcdonald/i.test(cleaned)) {
    return { category: "dining", sampleQuery: "麥當勞 $100" };
  }
  // Check buffet / afternoon tea / dining BEFORE generic "酒店" so hotel buffets map to dining
  if (/自助餐|自助晚餐|自助午餐|下午茶|餐飲|餐廳|食飯|美心|大家樂|大快活|starbucks|星巴克|foodpanda|keeta|外賣/i.test(cleaned)) {
    return { category: "dining", sampleQuery: "出街食飯 $800" };
  }
  if (/機票|航空|國泰|大灣區航空|香港航空|hk\s*express|trip\.com|攜程|永安|booking|agoda|expedia|klook|kkday|高鐵|酒店/i.test(cleaned)) {
    return { category: "travel", sampleQuery: "買機票訂酒店 $3000" };
  }
  if (/olive\s*young|tmoney|t-money|韓國|首爾|釜山/i.test(cleaned)) {
    return { category: "overseas", sampleQuery: "韓國OLIVE YOUNG $500" };
  }
  if (/日本|東京|大阪|福岡|北海道|familymart|suica|日元|日圓/i.test(cleaned)) {
    return { category: "overseas", sampleQuery: "日本旅行 $5000" };
  }
  if (/台灣|台北|泰國|曼谷|新加坡|澳洲|內地|大陸|深圳|澳門|山姆/i.test(cleaned)) {
    return { category: "overseas", sampleQuery: "海外簽賬 $3000" };
  }
  if (/網購|網上簽賬|網上娛樂|hktvmall|淘寶|天貓|amazon|友和|apple\s*store|iphone/i.test(cleaned)) {
    return { category: "online", sampleQuery: "網購 $1500" };
  }
  if (/百佳|惠康|一田|donki|don\s*don\s*donki|超市|超級市場|aeon\s*超市|屈臣氏|萬寧|759|阿信屋|松本清/i.test(cleaned)) {
    return { category: "supermarket", sampleQuery: "百佳買 $500" };
  }
  if (/豐澤|蘇寧|百老匯電器|電器/i.test(cleaned)) {
    return { category: "local_retail", sampleQuery: "豐澤買嘢 $3000" };
  }
  if (/apple\s*pay|google\s*pay|手機簽賬|流動支付/i.test(cleaned)) {
    return { category: "mobile_pay", sampleQuery: "手機付款 $500" };
  }
  if (/利園|商場|海港城|時代廣場|崇光|sogo|k11|又一城|朗豪坊|新城市廣場|太古城|百貨|ikea|宜家|uniqlo|muji/i.test(cleaned)) {
    return { category: "local_retail", sampleQuery: "商場買嘢 $2000" };
  }
  return null;
}

export function matchCardAndScenario(catalogue, title, bodyText = "") {
  const headAndLead = `${title || ""}\n${String(bodyText || "").slice(0, 600)}`;
  const lower = headAndLead.toLowerCase();

  let matchedCard = null;
  let bankTag = "信用卡精選";

  // 1. Check explicit card patterns first (prioritize title, then lead)
  for (const pat of SPECIFIC_CARD_PATTERNS) {
    if (pat.regex.test(title || "")) {
      matchedCard = catalogue.getCardById(pat.cardId);
      if (matchedCard) {
        bankTag = matchedCard.name.zh.replace(/信用卡$/, "").trim();
        break;
      }
    }
  }
  if (!matchedCard) {
    for (const pat of SPECIFIC_CARD_PATTERNS) {
      if (pat.regex.test(headAndLead)) {
        matchedCard = catalogue.getCardById(pat.cardId);
        if (matchedCard) {
          bankTag = matchedCard.name.zh.replace(/信用卡$/, "").trim();
          break;
        }
      }
    }
  }

  // 2. Fallback to bank + network matching
  if (!matchedCard) {
    const isMc = /mastercard|萬事達/i.test(headAndLead);
    const isVisa = /\bvisa\b/i.test(headAndLead);
    const isUp = /銀聯|unionpay/i.test(headAndLead);
    const isJcb = /\bjcb\b/i.test(headAndLead);

    for (const b of BANK_PRIMARY_CARDS) {
      if (b.kws.some((kw) => lower.includes(kw))) {
        let pickId = b.defaultCardId;
        if (isMc && b.byNetwork.mastercard) pickId = b.byNetwork.mastercard;
        else if (isVisa && b.byNetwork.visa) pickId = b.byNetwork.visa;
        else if (isUp && b.byNetwork.unionpay) pickId = b.byNetwork.unionpay;
        else if (isJcb && b.byNetwork.jcb) pickId = b.byNetwork.jcb;

        matchedCard = catalogue.getCardById(pickId);
        const cleanBank = b.bankLabel.replace(/信用卡$/, "").trim();
        bankTag = isMc
          ? `${cleanBank} Mastercard`
          : isVisa
            ? `${cleanBank} Visa`
            : b.bankLabel;
        break;
      }
    }
  }

  // 3. Network-only offer (e.g. Mastercard / JCB / UnionPay)
  if (!matchedCard) {
    if (/\bjcb\b/i.test(headAndLead)) {
      matchedCard = catalogue.getCardById("aeon_wakuwaku");
      bankTag = "JCB 信用卡";
    } else if (/mastercard/i.test(headAndLead)) {
      matchedCard = catalogue.getCardById("hsbc_red");
      bankTag = "Mastercard";
    } else if (/銀聯|unionpay/i.test(headAndLead)) {
      matchedCard = catalogue.getCardById("earnmore");
      bankTag = "銀聯信用卡";
    }
  }

  // 4. Scenario & 1-tap sample query (title priority -> lead fallback)
  const scenario =
    detectScenarioFromText(title) ||
    detectScenarioFromText(String(bodyText || "").slice(0, 450)) || {
      category: "local_retail",
      sampleQuery: "日常簽賬 $1000",
    };

  return {
    card: matchedCard,
    cardId: matchedCard?.id || null,
    bankTag,
    category: scenario.category,
    sampleQuery: scenario.sampleQuery,
  };
}

function smartTrim(text, maxLen = 46) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (s.length <= maxLen) return s;
  let cut = s.slice(0, maxLen - 1);
  // Avoid cutting right inside an English/number token like "HK$" or "$800"
  cut = cut.replace(/(?:HK\$?|\$|[A-Za-z0-9,]+)$/i, "").trim();
  return (cut.length >= 16 ? cut : s.slice(0, maxLen - 1)) + "…";
}

export function extractRewardAndCondition(title, bodyText = "") {
  const cleanTitle = cleanHeadline(title);
  const cleanBody = stripHtmlToText(bodyText)
    .replace(/信用卡推介\s*[（(][\s\S]*$/i, "")
    .replace(/Continue reading[\s\S]*$/i, "")
    .replace(/The post[\s\S]*$/i, "");
  const full = `${cleanTitle}\n${cleanBody}`;

  const clauses = full
    .split(/[！!。？?\n｜|]/)
    .map((c) =>
      c
        .replace(/^【[^】]+】\s*/, "")
        .replace(/^[^：:]{2,22}優惠[：:]\s*/, "")
        .replace(/\s*(?:即睇優惠碼|即睇登記詳情|即睇詳情|附教學)\s*$/i, "")
        .replace(/^(?:今次係|而家|只要|其中)\s*/, "")
        .trim()
    )
    .filter((c) => c.length >= 6 && c.length <= 54 && !/全攻略/.test(c));

  const highValueRegex =
    /(?:\d+(?:\.\d+)?%\s*(?:現金)?回贈|(?:^|[^0-9])(?:[1-9]|[1-9][58])\s*折|(?:HK)?\$[0-9,]+\s*(?:「?獎賞錢」?|RC|\+FUN\s*Dollars|回贈|電子優惠禮券|禮券|現金券|折扣|獎賞)|減(?:高達)?\s*(?:HK)?\$[0-9,]+|\d+X\s*積分|買一送一|\$[0-9,]+\s*換購)/i;

  const matchedClauses = [...new Set(clauses.filter((cl) => highValueRegex.test(cl)))];

  let rewardSummary = "";
  if (matchedClauses.length >= 2) {
    const c0 = matchedClauses[0];
    const c1 = matchedClauses[1];
    const bothBogo = /買一送一/.test(c0) && /買一送一/.test(c1);
    const substringOverlap = c0.includes(c1.slice(0, 8)) || c1.includes(c0.slice(0, 8));
    if (!bothBogo && !substringOverlap && c0.length + c1.length + 3 <= 46) {
      rewardSummary = `${c0} · ${c1}`;
    } else {
      rewardSummary = c0;
    }
  } else if (matchedClauses.length === 1) {
    rewardSummary = matchedClauses[0];
  } else {
    rewardSummary = cleanTitle.replace(/^【[^】]+】\s*/, "");
  }
  rewardSummary = smartTrim(rewardSummary, 48);

  // Extract concise actionable conditions
  const condTags = [];
  if (/特選客戶|特邀客戶/.test(full)) {
    condTags.push("特選客戶");
  }
  if (/無需登記|免登記|毋須登記/.test(full)) {
    condTags.push("免登記");
  } else if (/一經登記|需登記|須登記|成功登記|Reward\+.*登記|Card\+.*登記|App\s*內登記|登記詳情/i.test(full)) {
    condTags.push("需先登記");
  }

  const codeMatch = full.match(
    /(?:優惠碼|推廣碼|推廣代碼|輸入代碼)\s*[「『"']([A-Za-z0-9_-]{2,16})[」』"']/
  );
  if (codeMatch) {
    condTags.push(`優惠碼「${codeMatch[1]}」`);
  } else if (/優惠碼|推廣碼/.test(full)) {
    condTags.push("需輸入優惠碼");
  }

  const minSpendMatch = full.match(
    /(?:單一|累積|合資格)?簽賬滿\s*(?:HK)?\$\s*([0-9,]+)/i
  );
  if (minSpendMatch) {
    condTags.push(`簽滿 $${minSpendMatch[1]}`);
  }

  if (/綁定\s*yuu/i.test(full)) {
    condTags.push("需綁定 yuu");
  } else if (/Apple\s*Pay|Google\s*Pay|手機付款|流動支付/i.test(full)) {
    condTags.push("指定手機支付");
  }

  const conditionSummary =
    condTags.length > 0 ? condTags.slice(0, 3).join(" · ") : "須受發卡銀行推廣條款約束";

  return { rewardSummary, conditionSummary };
}

export function scorePromoCandidate(promo) {
  let score = 10;
  const text = `${promo.headline} ${promo.rewardSummary} ${promo.conditionSummary}`;

  if (promo.cardId) score += 20;
  if (promo.validUntil) score += 12;

  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    score += Math.min(30, Number(pctMatch[1]) * 2);
  }
  const hkdMatch = text.match(/(?:HK)?\$\s*([0-9,]+)/i);
  if (hkdMatch) {
    const val = Number(hkdMatch[1].replace(/,/g, ""));
    if (val >= 500) score += 18;
    else if (val >= 50) score += 10;
  }
  if (/買一送一|[1-8][0-9]?折/.test(text)) score += 14;
  if (/滙豐|恒生|渣打|星展|DBS|Citi|中銀|AEON|EarnMORE/.test(text)) score += 12;
  if (/特選客戶/.test(text)) score -= 4;

  return Math.round(score);
}

function parseRssXmlItems(xml, sourceName, limit = 10) {
  const items = [];
  const matches = String(xml || "").matchAll(/<item\b[\s\S]*?<\/item>/gi);
  for (const m of matches) {
    const block = m[0];
    const title = stripHtmlToText(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "");
    const link = stripHtmlToText(block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "");
    const pubDate = stripHtmlToText(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "");
    const desc = stripHtmlToText(
      block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || ""
    );
    if (title) {
      items.push({
        source: sourceName,
        title,
        link,
        publishedAt: pubDate || null,
        summary: desc.slice(0, 400),
        body: desc,
      });
    }
    if (items.length >= limit) break;
  }
  return items;
}

export async function fetchRawPromoCandidates(fetchImpl = fetch) {
  const collected = [];

  // 1. WordPress JSON APIs (full body text!) with RSS fallback
  for (const src of WP_API_SOURCES) {
    let fetched = false;
    try {
      const res = await fetchImpl(src.apiUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; HKCardPromoRadar/2.0)" },
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const posts = await res.json();
        if (Array.isArray(posts)) {
          for (const p of posts) {
            const title = stripHtmlToText(p.title?.rendered || "");
            const body = stripHtmlToText(p.content?.rendered || p.excerpt?.rendered || "");
            if (!title) continue;
            if (src.requireCardKeyword && !CARD_SIGNAL_REGEX.test(`${title}\n${body.slice(0, 500)}`)) {
              continue;
            }
            collected.push({
              source: src.name,
              title,
              link: p.link || "",
              publishedAt: p.date_gmt ? `${p.date_gmt}Z` : p.date || null,
              summary: stripHtmlToText(p.excerpt?.rendered || "").slice(0, 320),
              body: body.slice(0, 3500),
            });
          }
          fetched = true;
        }
      }
    } catch {
      // Fallback to RSS below
    }

    if (!fetched && src.rssUrl) {
      try {
        const res = await fetchImpl(src.rssUrl, {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; HKCardPromoRadar/2.0)" },
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const xml = await res.text();
          const items = parseRssXmlItems(xml, src.name, 8).filter(
            (it) => !src.requireCardKeyword || CARD_SIGNAL_REGEX.test(`${it.title}\n${it.summary}`)
          );
          collected.push(...items);
        }
      } catch {
        // Ignore unavailable feed
      }
    }
  }

  // 2. Google News HK Credit Cards RSS
  try {
    const res = await fetchImpl(GOOGLE_NEWS_HK_CARDS_URL, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; HKCardPromoRadar/2.0)" },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const xml = await res.text();
      const newsItems = parseRssXmlItems(xml, "香港媒體優惠雷達", 12);
      collected.push(...newsItems);
    }
  } catch {
    // Ignore if offline
  }

  return collected;
}

async function tryEnhanceWithAi(promos, todayHkt, fetchImpl = fetch) {
  if (promos.length === 0) return null;

  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const deepSeekKey = process.env.DEEPSEEK_API_KEY?.trim();
  const customKey = process.env.AI_API_KEY?.trim();
  const customBase = process.env.AI_BASE_URL?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();

  if (!openRouterKey && !groqKey && !deepSeekKey && !(customKey && customBase) && !geminiKey) {
    return null;
  }

  const inputPayload = promos.map((p) => ({
    id: p.id,
    bankTag: p.bankTag,
    rawTitle: p.rawTitle,
    excerpt: p.rawExcerpt,
    draftReward: p.rewardSummary,
    draftCondition: p.conditionSummary,
    validUntil: p.validUntil,
  }));

  const prompt = [
    `今日香港日期：${todayHkt}。`,
    "你係香港最受歡迎嘅信用卡著數頻道編輯。請將以下信用卡優惠精簡成極易讀、零廢話、吸引點擊嘅繁體中文（廣東話口語風格）摘要。",
    "嚴格遵守：唔好作任何原文冇提過嘅數字！只輸出 JSON Array，每個元素格式：",
    '{"id":"p_xxx","headline":"34字內吸睛標題（例：【滙豐Mastercard】聖誕簽賬賺高達$850獎賞錢）","rewardSummary":"38字內核心著數數字","conditionSummary":"26字內門檻/需否登記/優惠碼","hookLine":"Threads/IG第一句吸睛開場白（36字內）"}',
    "",
    JSON.stringify(inputPayload),
  ].join("\n");

  const parseArr = (rawText) => {
    const text = String(rawText || "").trim();
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : text;
    const s = candidate.indexOf("[");
    const e = candidate.lastIndexOf("]");
    if (s === -1 || e === -1) return null;
    const arr = JSON.parse(candidate.slice(s, e + 1));
    return Array.isArray(arr) ? arr : null;
  };

  try {
    let rawContent = null;
    if (openRouterKey || groqKey || deepSeekKey || (customKey && customBase)) {
      const candidateModels = openRouterKey
        ? process.env.AI_MODEL?.trim()
          ? [process.env.AI_MODEL.trim()]
          : OPENROUTER_FREE_MODELS
        : groqKey
          ? [process.env.AI_MODEL?.trim() || "openai/gpt-oss-120b"]
          : deepSeekKey
            ? [process.env.AI_MODEL?.trim() || "deepseek-flash"]
            : [process.env.AI_MODEL?.trim() || "gpt-4o-mini"];

      const endpoint = openRouterKey
        ? { url: "https://openrouter.ai/api/v1/chat/completions", key: openRouterKey }
        : groqKey
          ? { url: "https://api.groq.com/openai/v1/chat/completions", key: groqKey }
          : deepSeekKey
            ? { url: "https://api.deepseek.com/v1/chat/completions", key: deepSeekKey }
            : { url: `${customBase.replace(/\/$/, "")}/chat/completions`, key: customKey };

      for (const modelId of candidateModels) {
        try {
          const res = await fetchImpl(endpoint.url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${endpoint.key}`,
            },
            body: JSON.stringify({
              model: modelId,
              temperature: 0.2,
              messages: [
                { role: "system", content: "Return ONLY a valid JSON array." },
                { role: "user", content: prompt },
              ],
            }),
            signal: AbortSignal.timeout(20000),
          });
          if (res.ok) {
            const json = await res.json();
            const content = json?.choices?.[0]?.message?.content || null;
            if (content) {
              rawContent = content;
              break;
            }
          }
        } catch {
          // Try next fallback model
        }
      }
    } else if (geminiKey) {
      const res = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
          }),
          signal: AbortSignal.timeout(25000),
        }
      );
      if (res.ok) {
        const json = await res.json();
        rawContent = json?.candidates?.[0]?.content?.parts?.[0]?.text || null;
      }
    }

    return rawContent ? parseArr(rawContent) : null;
  } catch {
    return null;
  }
}

export async function scanAndDistillPromos({
  catalogue,
  rawCandidates = null,
  todayHkt = getTodayHkt(),
  maxResults = 8,
  maxAgeDays = 16,
  fetchImpl = fetch,
} = {}) {
  const candidates = rawCandidates || (await fetchRawPromoCandidates(fetchImpl));
  const seenIds = new Set();
  const seenTopicKeys = new Set();
  const distilled = [];

  for (const item of candidates) {
    if (!isRelevantCreditCardPromo(item, todayHkt, maxAgeDays)) continue;

    const id = computePromoId(item.title, item.link);
    if (seenIds.has(id)) continue;

    const match = matchCardAndScenario(catalogue, item.title, item.body || item.summary);
    const { rewardSummary, conditionSummary } = extractRewardAndCondition(
      item.title,
      item.body || item.summary
    );
    const validUntil = extractValidUntil(
      `${item.title}\n${item.body || item.summary || ""}`,
      todayHkt
    );

    // Secondary topic dedup (e.g. duplicate posts on same bank + reward phrase)
    const topicKey = `${match.cardId || match.bankTag}:${rewardSummary.slice(0, 14)}`;
    if (seenTopicKeys.has(topicKey)) continue;

    seenIds.add(id);
    seenTopicKeys.add(topicKey);

    let headline = cleanHeadline(item.title);
    if (!headline.startsWith("【") && !headline.startsWith("[")) {
      headline = `【${match.bankTag}】${headline}`;
    }

    const promo = {
      id,
      source: item.source || "優惠雷達",
      sourceUrl: item.link || "",
      rawTitle: cleanHeadline(item.title),
      rawExcerpt: String(item.body || item.summary || "").slice(0, 380),
      headline,
      bankTag: match.bankTag,
      cardId: match.cardId,
      cardName: match.card?.name?.zh || match.bankTag,
      category: match.category,
      sampleQuery: match.sampleQuery,
      rewardSummary,
      conditionSummary,
      validUntil,
      hookLine: `🔥 ${headline}`,
      score: 0,
    };
    promo.score = scorePromoCandidate(promo);
    distilled.push(promo);
  }

  distilled.sort((a, b) => b.score - a.score);
  const top = distilled.slice(0, maxResults);

  // Optional AI polish if an AI provider is available & valid
  const enhanced = await tryEnhanceWithAi(top, todayHkt, fetchImpl);
  if (Array.isArray(enhanced)) {
    const map = new Map(enhanced.map((e) => [e?.id, e]));
    for (const p of top) {
      const e = map.get(p.id);
      if (!e) continue;
      if (e.headline && typeof e.headline === "string") p.headline = e.headline.trim();
      if (e.rewardSummary && typeof e.rewardSummary === "string") {
        p.rewardSummary = e.rewardSummary.trim();
      }
      if (e.conditionSummary && typeof e.conditionSummary === "string") {
        p.conditionSummary = e.conditionSummary.trim();
      }
      if (e.hookLine && typeof e.hookLine === "string") p.hookLine = e.hookLine.trim();
    }
  }

  return {
    scannedCount: candidates.length,
    matchedCount: distilled.length,
    promos: top,
  };
}

export function buildBotDeepLink(botUsername, startParam) {
  const cleanUser = String(botUsername || DEFAULT_BOT_USERNAME)
    .replace(/^@/, "")
    .trim();
  return `https://t.me/${cleanUser}?start=${encodeURIComponent(startParam)}`;
}

export function formatAdminPromoPreview(promo) {
  const expText = promo.validUntil ? `至 ${promo.validUntil}` : "額滿即止／詳見官網";
  return [
    `🕵️‍♂️ *【新優惠審批預覽】* 來源：${promo.source}`,
    "──────────",
    `🔥 *${promo.headline}*`,
    "",
    `💰 *著數：*${promo.rewardSummary}`,
    `📝 *重點：*${promo.conditionSummary}`,
    `🗓️ *期限：*${expText}`,
    `💳 *關聯卡：*${promo.cardName}｜試算：\`${promo.sampleQuery}\``,
    ...(promo.sourceUrl ? [`🔗 原文：${promo.sourceUrl}`] : []),
  ].join("\n");
}

export function formatChannelPromoPost(promo, referralInfo = null) {
  const expText = promo.validUntil ? `至 ${promo.validUntil}` : "額滿即止／以銀行公佈為準";
  const codeLine = referralInfo?.referralCode
    ? `🔑 *申請推薦碼：*\`${referralInfo.referralCode}\`（單撳複製）`
    : null;
  return [
    `🔥 *${promo.headline}*`,
    "",
    `💰 *著數：*${promo.rewardSummary}`,
    `📝 *重點：*${promo.conditionSummary}`,
    `🗓️ *期限：*${expText}`,
    ...(codeLine ? [codeLine] : []),
    "",
    `💡 埋單唔想計錯數？撳下面掣 1 秒試算 *「${promo.sampleQuery}」* 邊張卡最抵 👇`,
  ].join("\n");
}

export function formatSocialTrafficCopy(
  promo,
  botUsername = DEFAULT_BOT_USERNAME,
  channelId = DEFAULT_PROMO_CHANNEL,
  referralInfo = null
) {
  const deepLink = buildBotDeepLink(botUsername, `deal_${promo.id}`);
  const expSuffix = promo.validUntil ? `（至 ${promo.validUntil}）` : "";
  const cleanHook = (promo.hookLine || `🔥 ${promo.headline}`).replace(/`/g, "");
  const cleanCh = String(channelId || "").trim();
  const channelUrl = cleanCh.startsWith("@")
    ? `https://t.me/${cleanCh.slice(1)}`
    : "";
  const codeLine = referralInfo?.referralCode
    ? `🔑 開卡推薦碼：${referralInfo.referralCode}`
    : "";

  const threadsCopy = [
    cleanHook,
    `💰 著數：${promo.rewardSummary}`,
    `📝 留意：${promo.conditionSummary}${expSuffix}`,
    ...(codeLine ? [codeLine] : []),
    `平時埋單唔知碌邊張卡最高回贈？入呢個免費香港信用卡 Bot 打句「${promo.sampleQuery}」1秒計晒即用最抵：`,
    `👉 ${deepLink}`,
    ...(channelUrl ? [`📢 每日精簡著數 Channel：${channelUrl}`] : []),
  ]
    .join("\n")
    .replace(/`/g, "'");

  const whatsappCopy = [
    `*${promo.headline}*`,
    `💰 著數：${promo.rewardSummary}`,
    `📝 重點：${promo.conditionSummary}${expSuffix}`,
    ...(codeLine ? [codeLine] : []),
    `🧮 一撳入 Bot 即計你手頭邊張卡最抵：${deepLink}`,
    ...(channelUrl ? [`📢 每日最新著數 Channel：${channelUrl}`] : []),
  ]
    .join("\n")
    .replace(/`/g, "'");

  return { threadsCopy, whatsappCopy, deepLink, channelUrl };
}
