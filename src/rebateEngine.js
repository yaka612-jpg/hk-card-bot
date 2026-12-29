import { matchMerchants } from "./merchantCatalogue.js";

export const CATEGORY_LABELS = {
  online: "網上購物",
  dining: "餐飲／食飯",
  supermarket: "超級市場",
  overseas: "海外／外幣簽賬",
  travel: "旅遊／機票酒店",
  mobile_pay: "手機支付 (Apple/Google Pay)",
  entertainment: "娛樂／串流／睇戲",
  octopus_aavs: "八達通自動增值",
  transport: "交通／入油／泊車",
  medical: "醫療／睇醫生",
  fitness: "健身／運動",
  local_retail: "一般本地零售",
};

export const PAYMENT_METHODS = [
  { key: "contactless", label: "💳 感應式拍卡", short: "感應式拍卡" },
  { key: "apple_pay", label: "🍎 Apple Pay", short: "Apple Pay" },
  { key: "google_pay", label: "🤖 Google Pay", short: "Google Pay" },
  { key: "octopus", label: "🐙 八達通", short: "八達通" },
  { key: "alipay", label: "💙 支付寶 (AlipayHK)", short: "AlipayHK" },
  { key: "unionpay_app", label: "🔴 雲閃付 (UnionPay)", short: "雲閃付" },
  { key: "wechat_pay", label: "💚 WeChat Pay HK", short: "WeChat Pay" },
];

export const PAYMENT_METHOD_MAP = Object.fromEntries(
  PAYMENT_METHODS.map((m) => [m.key, m])
);

export const ALL_PAYMENT_METHOD_KEYS = PAYMENT_METHODS.map((m) => m.key);

const STANDARD_CARD_METHODS = ["contactless", "apple_pay", "google_pay"];

const PAYMENT_METHOD_KEYWORDS = [
  { key: "apple_pay", keywords: ["apple pay", "applepay"] },
  { key: "google_pay", keywords: ["google pay", "googlepay", "gpay"] },
  {
    key: "contactless",
    keywords: ["感應式", "感應付款", "拍卡", "contactless", "paywave", "實體卡", "插卡", "刷卡"],
  },
  { key: "octopus", keywords: ["八達通", "octopus", "aavs"] },
  { key: "alipay", keywords: ["alipayhk", "alipay", "支付寶"] },
  { key: "unionpay_app", keywords: ["雲閃付", "unionpay app", "銀聯二維碼"] },
  { key: "wechat_pay", keywords: ["wechat pay", "wechat", "微信支付", "微信"] },
];

export function formatPaymentMethods(keys = []) {
  return keys
    .map((k) => PAYMENT_METHOD_MAP[k]?.short || k)
    .filter(Boolean)
    .join(" / ");
}

const CATEGORY_KEYWORDS = [
  {
    category: "octopus_aavs",
    keywords: ["八達通", "aavs", "自動增值"],
  },
  {
    category: "overseas",
    keywords: [
      "海外",
      "外幣",
      "日本",
      "東京",
      "大阪",
      "京都",
      "沖繩",
      "福岡",
      "北海道",
      "名古屋",
      "廣島",
      "仙台",
      "札幌",
      "韓國",
      "南韓",
      "首爾",
      "釜山",
      "濟州",
      "泰國",
      "曼谷",
      "台灣",
      "台北",
      "台中",
      "高雄",
      "台南",
      "新加坡",
      "澳洲",
      "英國",
      "歐洲",
      "美國",
      "內地",
      "大陸",
      "深圳",
      "廣州",
      "珠海",
      "澳門",
      "山姆",
      "sam's club",
      "costco",
      "開市客",
      "盒馬",
      "美團",
      "olive young",
      "familymart",
      "全家",
      "suica",
      "pasmo",
      "西瓜卡",
      "tmoney",
      "t-money",
      "jpy",
      "usd",
      "eur",
      "gbp",
      "rmb",
      "twd",
      "krw",
      "thb",
      "sgd",
      "aud",
      "yen",
      "美金",
      "日圓",
      "日元",
      "人民幣",
      "台幣",
      "新台幣",
      "韓元",
      "韓圜",
      "泰銖",
      "坡紙",
      "澳元",
      "歐元",
      "英鎊",
    ],
  },
  {
    category: "travel",
    keywords: [
      "機票",
      "酒店",
      "hotel",
      "國泰",
      "cathay",
      "hk express",
      "香港快運",
      "香港航空",
      "hk airlines",
      "大灣區航空",
      "gba",
      "ana",
      "全日空",
      "jal",
      "日航",
      "長榮",
      "eva air",
      "星宇",
      "starlux",
      "樂桃",
      "peach",
      "酷航",
      "scoot",
      "亞航",
      "airasia",
      "捷星",
      "jetstar",
      "新航",
      "emirates",
      "agoda",
      "expedia",
      "trip.com",
      "ctrip",
      "攜程",
      "booking.com",
      "hotels.com",
      "airbnb",
      "klook",
      "kkday",
      "永安旅遊",
      "永安",
      "wing on",
      "東瀛遊",
      "egl",
      "旅行社",
      "航空公司",
      "旅遊",
      "高鐵",
      "12306",
      "機場快綫",
      "airport express",
      "airalo",
      "suica",
      "pasmo",
      "tmoney",
      "t-money",
    ],
  },
  {
    category: "supermarket",
    keywords: [
      "超市",
      "超級市場",
      "百佳",
      "parknshop",
      "fusion",
      "taste",
      "惠康",
      "wellcome",
      "market place",
      "marketplace",
      "donki",
      "don don donki",
      "驚安",
      "759",
      "阿信屋",
      "aeon",
      "吉之島",
      "u購",
      "u select",
      "一田",
      "yata",
      "citysuper",
      "city'super",
      "apita",
      "uny",
      "fresh",
      "佳寶",
      "佳宝",
      "大昌",
      "7-eleven",
      "7-11",
      "7仔",
      "ok便利店",
      "circle k",
      "circle-k",
      "便利店",
      "萬寧",
      "mannings",
      "屈臣氏",
      "watsons",
      "松本清",
      "matsumoto",
      "living plaza",
      "daiso",
      "big c",
      "sasa",
      "莎莎",
      "卓悅",
      "yuu",
      "買餸",
      "零食",
    ],
  },
  {
    category: "online",
    keywords: [
      "網購",
      "網上",
      "online",
      "hktvmall",
      "hktv",
      "淘寶",
      "天貓",
      "taobao",
      "tmall",
      "amazon",
      "拼多多",
      "京東",
      "jd.com",
      "shein",
      "temu",
      "aliexpress",
      "zalora",
      "asos",
      "iherb",
      "rakuten",
      "樂天",
      "ebay",
      "carousell",
      "apple store",
      "apple.com",
      "iphone",
      "ipad",
      "macbook",
      "豐澤",
      "fortress",
      "百老匯電器",
      "蘇寧",
      "suning",
      "友和",
      "yoho",
      "csl",
      "1010",
      "smartone",
      "pccw",
      "3hk",
      "the club",
      "club shopping",
      "百佳網店",
      "惠康網店",
      "屈臣氏網店",
      "萬寧網店",
      "app store",
      "google play",
      "uniqlo",
      "優衣庫",
      "gu",
      "zara",
      "h&m",
      "muji",
      "無印",
      "ikea",
      "宜家",
      "sephora",
      "絲芙蘭",
      "@cosme",
      "cosme",
      "官網",
      "網店",
    ],
  },
  {
    category: "dining",
    keywords: [
      "食飯",
      "餐廳",
      "食肆",
      "餐飲",
      "飲茶",
      "茶樓",
      "酒樓",
      "點心",
      "打邊爐",
      "放題",
      "甜品",
      "麵包",
      "餅店",
      "bakery",
      "bakehouse",
      "壽司",
      "壽司郎",
      "sushiro",
      "濱壽司",
      "hamazushi",
      "藏壽司",
      "爭鮮",
      "元氣",
      "千兩",
      "譚仔",
      "三哥",
      "雲南米線",
      "tamjai",
      "samgor",
      "拉麵",
      "一蘭",
      "居酒屋",
      "茶餐廳",
      "太興",
      "敏華",
      "大家樂",
      "大快活",
      "美心",
      "東海堂",
      "薩莉亞",
      "saizeriya",
      "吉野家",
      "yoshinoya",
      "松屋",
      "matsuya",
      "sukiya",
      "牛角",
      "溫野菜",
      "牛涮鍋",
      "大戶屋",
      "pepper lunch",
      "咖啡",
      "cafe",
      "coffee",
      "starbucks",
      "星巴克",
      "pacific coffee",
      "cova",
      "arabica",
      "luckin",
      "瑞幸",
      "喜茶",
      "heytea",
      "霸王茶姬",
      "chagee",
      "天仁茗茶",
      "蜜雪冰城",
      "麥當勞",
      "m記",
      "麥記",
      "mcdonald",
      "kfc",
      "肯德基",
      "pizza hut",
      "必勝客",
      "shake shack",
      "five guys",
      "jollibee",
      "快樂蜂",
      "subway",
      "outback",
      "nando",
      "外賣",
      "foodpanda",
      "keeta",
      "openrice",
      "食",
    ],
  },
  {
    category: "entertainment",
    keywords: [
      "戲院",
      "睇戲",
      "百老匯",
      "英皇戲院",
      "mcl",
      "cinema city",
      "嘉禾",
      "影藝",
      "城市售票網",
      "urbtix",
      "cityline",
      "快達票",
      "hk ticketing",
      "大麥",
      "damai",
      "kktix",
      "tixcraft",
      "演唱會",
      "concert",
      "netflix",
      "spotify",
      "disney+",
      "youtube",
      "apple music",
      "apple tv",
      "hbo",
      "viu",
      "now tv",
      "mytv",
      "icloud",
      "google one",
      "chatgpt",
      "openai",
      "claude",
      "steam",
      "playstation",
      "psn",
      "ps5",
      "nintendo",
      "switch",
      "xbox",
      "課金",
      "打機",
      "海洋公園",
      "ocean park",
      "迪士尼",
      "disneyland",
      "環球影城",
      "usj",
      "namco",
      "taito",
      "冒險樂園",
      "唱k",
      "卡拉ok",
    ],
  },
  {
    category: "transport",
    keywords: [
      "入油",
      "油站",
      "shell",
      "esso",
      "加德士",
      "caltex",
      "中石化",
      "sinopec",
      "中石油",
      "petrochina",
      "充電",
      "電動車",
      "tesla",
      "supercharger",
      "shell recharge",
      "中電充電",
      "泊車",
      "停車場",
      "威信",
      "wilson parking",
      "隧道",
      "紅隧",
      "西隧",
      "東隧",
      "大欖",
      "易通行",
      "etoll",
      "hketoll",
      "uber",
      "的士",
      "高德打車",
      "didi",
      "滴滴",
      "tada",
      "九巴",
      "kmb",
      "城巴",
      "citybus",
      "港鐵",
      "mtr",
      "輕鐵",
      "小巴",
      "渡輪",
      "天星小輪",
    ],
  },
  {
    category: "medical",
    keywords: [
      "睇醫生",
      "診所",
      "醫院",
      "牙醫",
      "體檢",
      "醫療",
      "物理治療",
      "養和",
      "聖保祿",
      "仁安",
      "浸會",
      "港怡",
      "中大醫院",
      "明德",
      "盈健",
      "卓健",
      "眼科",
      "中醫",
      "脊醫",
      "化驗",
      "疫苗",
    ],
  },
  {
    category: "fitness",
    keywords: [
      "健身",
      "gym",
      "24/7",
      "pure",
      "anytime fitness",
      "fitness first",
      "go24",
      "nike",
      "adidas",
      "decathlon",
      "迪卡儂",
      "lululemon",
      "under armour",
      "asics",
      "new balance",
      "hoka",
      "salomon",
      "馬拉松",
      "marathon",
      "catalog",
      "giga sports",
      "運動",
    ],
  },
  {
    category: "mobile_pay",
    keywords: [
      "apple pay",
      "applepay",
      "google pay",
      "googlepay",
      "samsung pay",
      "手機付款",
      "手機支付",
      "手機俾錢",
      "手機拍卡",
      "拍卡",
      "感應式",
      "感應付款",
      "nfc",
      "雲閃付",
    ],
  },
];

const OVERSEAS_HINTS = [
  "海外",
  "外幣",
  "日本",
  "東京",
  "大阪",
  "京都",
  "沖繩",
  "福岡",
  "北海道",
  "名古屋",
  "廣島",
  "仙台",
  "札幌",
  "韓國",
  "南韓",
  "首爾",
  "釜山",
  "濟州",
  "泰國",
  "曼谷",
  "台灣",
  "台北",
  "台中",
  "高雄",
  "台南",
  "新加坡",
  "澳洲",
  "英國",
  "歐洲",
  "美國",
  "內地",
  "大陸",
  "深圳",
  "廣州",
  "珠海",
  "澳門",
  "山姆",
  "sam's club",
  "costco",
  "開市客",
  "盒馬",
  "美團",
  "olive young",
  "familymart",
  "全家",
  "suica",
  "pasmo",
  "西瓜卡",
  "tmoney",
  "t-money",
  "jpy",
  "usd",
  "eur",
  "gbp",
  "rmb",
  "twd",
  "krw",
  "thb",
  "sgd",
  "aud",
  "yen",
  "美金",
  "日圓",
  "日元",
  "人民幣",
  "台幣",
  "新台幣",
  "韓元",
  "韓圜",
  "泰銖",
  "坡紙",
  "澳元",
  "歐元",
  "英鎊",
];

export function parseSpendQuery(rawText) {
  const lower = String(rawText || "").toLowerCase();

  // Extract amount: supports "$500", "500蚊", "1,500元", "HKD 2000", or standalone numbers >= 10
  let amount = null;
  let amountEstimated = false;
  const amountPatterns = [
    /(?:hk\$|hkd|\$)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i,
    /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:蚊|元|港幣|港元|hkd|塊)/i,
    /(?:買|簽|食|使|俾|花|比)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i,
    /\b([0-9]{2,7}(?:\.[0-9]+)?)\b/,
  ];
  for (const re of amountPatterns) {
    const m = lower.match(re);
    if (m) {
      const parsed = Number(m[1].replace(/,/g, ""));
      if (!Number.isNaN(parsed) && parsed > 0) {
        amount = parsed;
        break;
      }
    }
  }
  if (amount === null) {
    amount = 500;
    amountEstimated = true;
  }

  // Auto-recognize HK merchants from data/hk_merchants.json (longest alias first)
  const matchedMerchants = matchMerchants(lower);

  // Detect overseas / foreign currency (either from hints or overseas-flagged merchants)
  const isOverseas =
    OVERSEAS_HINTS.some((kw) => lower.includes(kw)) ||
    matchedMerchants.some((m) => m.isOverseas);

  // Detect explicitly mentioned payment methods
  const explicitPaymentMethods = [];
  for (const entry of PAYMENT_METHOD_KEYWORDS) {
    if (entry.keywords.some((kw) => lower.includes(kw))) {
      explicitPaymentMethods.push(entry.key);
    }
  }

  // Mask matched merchant aliases before running generic CATEGORY_KEYWORDS
  // so e.g. "百老匯電器" stays "online" and doesn't collide with "百老匯" (entertainment).
  let maskedLower = lower;
  for (const m of matchedMerchants) {
    if (m.matchedAlias) {
      maskedLower = maskedLower.replaceAll(m.matchedAlias, " ".repeat(m.matchedAlias.length));
    }
  }

  // Detect categories (matched merchant categories first, then additional generic keywords)
  const matchedCategories = [];
  for (const m of matchedMerchants) {
    if (m.category && !matchedCategories.includes(m.category)) {
      matchedCategories.push(m.category);
    }
  }
  for (const entry of CATEGORY_KEYWORDS) {
    if (
      !matchedCategories.includes(entry.category) &&
      entry.keywords.some((kw) => maskedLower.includes(kw))
    ) {
      matchedCategories.push(entry.category);
    }
  }

  if (matchedCategories.length === 0) {
    matchedCategories.push("local_retail");
  }

  return {
    rawText,
    lowerText: lower,
    amount,
    amountEstimated,
    isOverseas,
    explicitPaymentMethods,
    matchedMerchants,
    categories: matchedCategories,
    primaryCategory: matchedCategories[0],
  };
}

export function evaluateCardForSpend(card, spend, userCardBonuses = {}, opts = {}) {
  const noReg = Boolean(opts.noRegistration);
  const userPaymentMethods = Array.isArray(opts.userPaymentMethods)
    ? opts.userPaymentMethods
    : ALL_PAYMENT_METHOD_KEYS;
  const activeUserMethods =
    spend.explicitPaymentMethods?.length > 0
      ? spend.explicitPaymentMethods
      : userPaymentMethods;
  const cardSupported =
    Array.isArray(card.supported_payments) && card.supported_payments.length > 0
      ? card.supported_payments
      : ALL_PAYMENT_METHOD_KEYS;
  const cardUsableMethods = cardSupported.filter((m) =>
    activeUserMethods.includes(m)
  );
  const isOnlineOnly =
    spend.categories.length === 1 &&
    spend.categories[0] === "online" &&
    (!spend.explicitPaymentMethods || spend.explicitPaymentMethods.length === 0);

  // If the card doesn't support any of the user's selected/requested payment methods (and not pure online checkout)
  if (!isOnlineOnly && cardUsableMethods.length === 0) {
    const reqLabel = formatPaymentMethods(activeUserMethods) || "未啟用任何付款方式";
    const supLabel = formatPaymentMethods(cardSupported);
    return {
      card,
      grossRate: 0,
      grossReward: 0,
      fxFeeRate: 0,
      fxFeeAmount: 0,
      netRate: 0,
      netReward: 0,
      paymentCompatible: false,
      usablePaymentMethods: [],
      requiresRegistration: false,
      action: null,
      milesRate: null,
      note: `不支援所選付款方式（${reqLabel}）`,
      warnings: [`此卡只支援：${supLabel}`],
    };
  }

  let bestRule = null;
  let bestGrossRate = card.base_rate || 0;
  let bestPaymentMethods = [...cardUsableMethods];
  let extraWarning = null;

  // Standard card methods available for this card & user (excludes e-wallets like AlipayHK/WeChat Pay)
  const standardUsable = cardUsableMethods.filter((m) =>
    STANDARD_CARD_METHODS.includes(m)
  );

  // Handle cards with user-selectable bonus categories (e.g. HSBC VS 最紅自主獎賞)
  if (
    card.selectable_bonus &&
    !(noReg && card.selectable_bonus.requires_registration) &&
    (isOnlineOnly || standardUsable.length > 0)
  ) {
    const sb = card.selectable_bonus;
    const chosenKey = userCardBonuses[card.id];
    const chosenOpt = sb.options.find((o) => o.key === chosenKey);
    const anyEligibleMatched = sb.options.some((opt) =>
      opt.categories.some((cat) => spend.categories.includes(cat))
    );

    if (chosenOpt) {
      const chosenMatched = chosenOpt.categories.some((cat) =>
        spend.categories.includes(cat)
      );
      if (chosenMatched) {
        bestGrossRate = sb.chosen_rate;
        bestPaymentMethods = isOnlineOnly ? [] : standardUsable;
        bestRule = {
          rate: sb.chosen_rate,
          monthly_cap_spend: sb.monthly_cap_spend,
          requires_registration: Boolean(sb.requires_registration),
          action: sb.action,
          note: `已設定「最紅自主獎賞」全投 ${chosenOpt.label}，享 ${(sb.chosen_rate * 100).toFixed(1)}% 回贈`,
        };
      } else if (anyEligibleMatched && sb.other_eligible_rate > bestGrossRate) {
        bestGrossRate = sb.other_eligible_rate;
        bestPaymentMethods = isOnlineOnly ? [] : standardUsable;
        bestRule = {
          rate: sb.other_eligible_rate,
          requires_registration: Boolean(sb.requires_registration),
          action: sb.action,
          note: `非自選 5X 類別（你揀咗 ${chosenOpt.label}），享五大類別基本 ${(sb.other_eligible_rate * 100).toFixed(1)}%`,
        };
      }
    } else if (anyEligibleMatched) {
      extraWarning = "尚未設定「最紅自主獎賞」5X 類別（請喺「我嘅卡」設定以計準 3.6%）";
    }
  }

  for (const rule of card.rules || []) {
    const merchantMatched =
      Array.isArray(rule.merchants) &&
      rule.merchants.some((m) => spend.lowerText.includes(m.toLowerCase()));

    const categoryMatched =
      Array.isArray(rule.categories) &&
      rule.categories.some((cat) => spend.categories.includes(cat));

    // Determine which payment methods satisfy this rule
    let ruleMatchedMethods = [];
    let isRuleOnlineCheckout = false;
    if (Array.isArray(rule.payment_methods) && rule.payment_methods.length > 0) {
      ruleMatchedMethods = rule.payment_methods.filter((m) =>
        cardUsableMethods.includes(m)
      );
    } else if (
      rule.categories?.includes("online") &&
      spend.categories.includes("online") &&
      (!spend.explicitPaymentMethods || spend.explicitPaymentMethods.length === 0)
    ) {
      isRuleOnlineCheckout = true;
    } else if (rule.rate > (card.base_rate || 0)) {
      ruleMatchedMethods = isOnlineOnly ? [] : [...standardUsable];
      if (isOnlineOnly) isRuleOnlineCheckout = true;
    } else {
      ruleMatchedMethods = [...cardUsableMethods];
      if (isOnlineOnly) isRuleOnlineCheckout = true;
    }

    if (Array.isArray(rule.exclude_payment_methods)) {
      ruleMatchedMethods = ruleMatchedMethods.filter(
        (m) => !rule.exclude_payment_methods.includes(m)
      );
    }

    // If a rule specifies merchants, require a merchant match;
    // for mobile_pay rules with payment_methods, also match physical/non-online spend when user has enabled a matching method
    const isMobileRule =
      Array.isArray(rule.categories) && rule.categories.includes("mobile_pay");
    const applies =
      Array.isArray(rule.merchants) && rule.merchants.length > 0
        ? merchantMatched
        : isMobileRule
          ? categoryMatched ||
            (!isOnlineOnly &&
              Array.isArray(rule.payment_methods) &&
              ruleMatchedMethods.length > 0)
          : categoryMatched;

    if (applies) {
      if (noReg && rule.requires_registration) continue;
      if (rule.valid_until) {
        const todayHkt =
          opts.todayHkt ||
          new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
        if (rule.valid_until < todayHkt) continue;
      }
      if (!isRuleOnlineCheckout && ruleMatchedMethods.length === 0) continue;
      // Respect excluded categories (e.g. BEA GOAL mobile pay excludes supermarket)
      if (
        Array.isArray(rule.exclude_categories) &&
        rule.exclude_categories.some((ex) => spend.categories.includes(ex))
      ) {
        continue;
      }
      // Check min_single_spend constraint
      if (rule.min_single_spend && spend.amount < rule.min_single_spend) {
        continue;
      }
      if (rule.rate > bestGrossRate || (rule.rate === bestGrossRate && !bestRule)) {
        bestGrossRate = rule.rate;
        bestRule = rule;
        bestPaymentMethods = isRuleOnlineCheckout ? [] : ruleMatchedMethods;
      }
    }
  }

  // Calculate gross reward respecting monthly_cap_spend (if single purchase exceeds cap)
  let grossReward = 0;
  let capExceeded = false;
  if (bestRule?.monthly_cap_spend && spend.amount > bestRule.monthly_cap_spend) {
    capExceeded = true;
    const cappedPart = bestRule.monthly_cap_spend * bestGrossRate;
    const overflowPart =
      (spend.amount - bestRule.monthly_cap_spend) * (card.base_rate || 0);
    grossReward = cappedPart + overflowPart;
  } else {
    grossReward = spend.amount * bestGrossRate;
  }

  const effectiveGrossRate = spend.amount > 0 ? grossReward / spend.amount : bestGrossRate;
  const fxFeeRate = spend.isOverseas ? card.fx_fee ?? 0.0195 : 0;
  const fxFeeAmount = spend.amount * fxFeeRate;
  const netReward = grossReward - fxFeeAmount;
  const netRate = effectiveGrossRate - fxFeeRate;

  const warnings = [];
  if (extraWarning) {
    warnings.push(extraWarning);
  }
  if (bestRule?.min_monthly_spend) {
    warnings.push(`需每月累積簽滿 $${bestRule.min_monthly_spend.toLocaleString()}`);
  }
  if (capExceeded) {
    warnings.push(
      `超過每月上限 $${bestRule.monthly_cap_spend.toLocaleString()}，超出部分按基本回贈計`
    );
  }
  if (spend.isOverseas && fxFeeRate > 0) {
    warnings.push(`已扣 ${(fxFeeRate * 100).toFixed(2)}% 外幣手續費`);
  } else if (spend.isOverseas && fxFeeRate === 0) {
    warnings.push("免外幣手續費");
  }

  return {
    card,
    grossRate: effectiveGrossRate,
    grossReward,
    fxFeeRate,
    fxFeeAmount,
    netRate,
    netReward,
    paymentCompatible: true,
    usablePaymentMethods: bestPaymentMethods,
    requiresRegistration: Boolean(bestRule?.requires_registration),
    action: bestRule?.action || null,
    milesRate: bestRule?.miles_rate || null,
    note: bestRule?.note || `基本簽賬 ${(card.base_rate * 100).toFixed(2)}%`,
    warnings,
  };
}

function compareEval(a, b) {
  if (a.paymentCompatible !== b.paymentCompatible) {
    return a.paymentCompatible ? -1 : 1;
  }
  return b.netReward - a.netReward || b.netRate - a.netRate;
}

export function rankCardsForSpend(cards, spend, userCardBonuses = {}, opts = {}) {
  const results = cards.map((card) =>
    evaluateCardForSpend(card, spend, userCardBonuses, opts)
  );
  results.sort(compareEval);
  return results;
}

/**
 * Split ranking: `ready` = best rate achievable with NO registration/extra action;
 * `boosted` = cards whose registration-required rule beats the ready rate, highest first.
 */
export function rankSplitForSpend(cards, spend, userCardBonuses = {}, opts = {}) {
  const ready = cards
    .map((c) =>
      evaluateCardForSpend(c, spend, userCardBonuses, { ...opts, noRegistration: true })
    )
    .sort(compareEval);
  const readyById = new Map(ready.map((r) => [r.card.id, r]));
  const boosted = cards
    .map((c) => evaluateCardForSpend(c, spend, userCardBonuses, opts))
    .filter(
      (r) =>
        r.paymentCompatible &&
        r.requiresRegistration &&
        r.netReward > readyById.get(r.card.id).netReward + 1e-9
    )
    .sort((a, b) => b.netRate - a.netRate || b.netReward - a.netReward);
  return { ready, boosted };
}

export function recommendNewCardsForSpend(
  allCards,
  ownedCardIds,
  spend,
  limit = 2,
  userCardBonuses = {},
  opts = {}
) {
  const ownedSet = new Set(ownedCardIds);
  const ownedCards = allCards.filter((c) => ownedSet.has(c.id));
  const unownedCards = allCards.filter((c) => !ownedSet.has(c.id));

  const bestOwned =
    ownedCards.length > 0
      ? rankCardsForSpend(ownedCards, spend, userCardBonuses, opts)[0]
      : null;
  const bestOwnedRate = bestOwned && bestOwned.paymentCompatible ? bestOwned.netRate : 0;

  const rankedUnowned = rankCardsForSpend(unownedCards, spend, {}, opts);

  // Only recommend cards that genuinely beat the user's best owned card by >= 0.5%
  return rankedUnowned
    .filter(
      (r) =>
        r.paymentCompatible &&
        r.netRate >= bestOwnedRate + 0.005 &&
        r.netRate > 0.015
    )
    .slice(0, limit)
    .map((r) => ({
      ...r,
      extraReward:
        bestOwned && bestOwned.paymentCompatible
          ? r.netReward - bestOwned.netReward
          : r.netReward,
      extraRate: r.netRate - bestOwnedRate,
    }));
}

export function recommendPortfolioGaps(
  allCards,
  ownedCardIds,
  topSpendCategories = [],
  limit = 3,
  userCardBonuses = {},
  opts = {}
) {
  const ownedSet = new Set(ownedCardIds);
  const ownedCards = allCards.filter((c) => ownedSet.has(c.id));
  const unownedCards = allCards.filter((c) => !ownedSet.has(c.id));

  // Core daily spending scenarios to evaluate portfolio gaps
  const coreScenarios = [
    { category: "online", label: "網上購物", sampleQuery: "網購 $1000" },
    { category: "dining", label: "出街食飯", sampleQuery: "食飯 $500" },
    { category: "supermarket", label: "超市買餸", sampleQuery: "百佳超市 $500" },
    { category: "overseas", label: "海外／旅行簽賬", sampleQuery: "日本旅行外幣 $3000" },
    { category: "local_retail", label: "日常百搭簽賬", sampleQuery: "本地購物 $1000" },
  ];

  // Prioritize categories the user actually spends on
  const userFreqCats = new Set(topSpendCategories.map((c) => c.category));
  coreScenarios.sort(
    (a, b) => (userFreqCats.has(b.category) ? 1 : 0) - (userFreqCats.has(a.category) ? 1 : 0)
  );

  const recommendations = [];
  const usedCardIds = new Set();

  for (const scenario of coreScenarios) {
    if (recommendations.length >= limit) break;
    const spend = parseSpendQuery(scenario.sampleQuery);
    const bestOwned =
      ownedCards.length > 0
        ? rankCardsForSpend(ownedCards, spend, userCardBonuses, opts)[0]
        : null;
    const bestOwnedRate = bestOwned && bestOwned.paymentCompatible ? bestOwned.netRate : 0;

    const candidates = rankCardsForSpend(
      unownedCards.filter((c) => !usedCardIds.has(c.id)),
      spend,
      {},
      opts
    ).filter((r) => r.paymentCompatible);
    const topCandidate = candidates[0];

    if (topCandidate && topCandidate.netRate >= bestOwnedRate + 0.01) {
      usedCardIds.add(topCandidate.card.id);
      recommendations.push({
        scenarioLabel: scenario.label,
        currentBestRate: bestOwnedRate,
        currentBestCardName: bestOwned ? bestOwned.card.name.zh : "未有相關高回贈卡",
        recommended: topCandidate,
      });
    }
  }

  return recommendations;
}

const CARRY_SCENARIOS = {
  daily: [
    { label: "出街食飯", query: "食飯 $500" },
    { label: "超市買餸", query: "百佳超市 $500" },
    { label: "日常購物", query: "本地購物 $500" },
    { label: "交通／八達通", query: "交通 $300" },
  ],
  dining: [
    { label: "出街食飯", query: "食飯 $600" },
    { label: "壽司郎／指定商戶", query: "壽司郎 $600" },
    { label: "手機／拍卡付款", query: "手機付款 $500" },
  ],
  supermarket: [
    { label: "百佳／惠康超市", query: "百佳超市 $500" },
    { label: "日常購物", query: "本地購物 $500" },
  ],
  travel: [
    { label: "海外／外幣簽賬", query: "日本旅行外幣 $3000" },
    { label: "海外食飯", query: "日本食飯 $1000" },
    { label: "機票／酒店", query: "機票酒店 $3000" },
  ],
};

export function recommendCarryToday(
  ownedCards,
  carryMap = {},
  userCardBonuses = {},
  opts = {}
) {
  const userPaymentMethods = Array.isArray(opts.userPaymentMethods)
    ? opts.userPaymentMethods
    : ALL_PAYMENT_METHOD_KEYS;
  const scenarioKey = opts.scenarioKey || "daily";
  const customQuery = opts.customQuery || null;

  const scenarios = customQuery
    ? [{ label: customQuery, query: customQuery }]
    : CARRY_SCENARIOS[scenarioKey] || CARRY_SCENARIOS.daily;

  const winnersByCardId = new Map();

  for (const sc of scenarios) {
    const spend = parseSpendQuery(sc.query);
    const { ready, boosted } = rankSplitForSpend(ownedCards, spend, userCardBonuses, {
      userPaymentMethods,
    });
    const topReady = ready.find((r) => r.paymentCompatible);
    const topBoosted = boosted[0];
    const picks = [];
    if (topReady) picks.push({ res: topReady, regTag: "" });
    if (
      topBoosted &&
      (!topReady ||
        (topBoosted.card.id !== topReady.card.id &&
          topBoosted.netRate > topReady.netRate + 1e-9))
    ) {
      picks.push({ res: topBoosted, regTag: "需登記" });
    }

    for (const { res: top, regTag } of picks) {
      if (!winnersByCardId.has(top.card.id)) {
        winnersByCardId.set(top.card.id, {
          card: top.card,
          reasons: [],
          bestNetRate: top.netRate,
          usableMethods: new Set(),
          needsPhysicalOnly: false,
        });
      }
      const entry = winnersByCardId.get(top.card.id);
      const rateStr = `${(top.netRate * 100).toFixed(top.netRate * 100 % 1 === 0 ? 0 : 1)}%`;
      entry.reasons.push(
        regTag ? `${sc.label} (${rateStr}｜${regTag})` : `${sc.label} (${rateStr})`
      );
      if (top.netRate > entry.bestNetRate) entry.bestNetRate = top.netRate;
      for (const m of top.usablePaymentMethods || []) {
        entry.usableMethods.add(m);
      }
      const methods = top.usablePaymentMethods || [];
      if (
        methods.length > 0 &&
        methods.every((m) => m === "contactless" || m === "octopus")
      ) {
        entry.needsPhysicalOnly = true;
      }
    }
  }

  const phoneReady = [];
  const shouldCarryPhysical = [];

  for (const entry of winnersByCardId.values()) {
    const status = carryMap[entry.card.id] || { inPhone: false, carryPhysical: false };
    const cardSupported = entry.card.supported_payments || ALL_PAYMENT_METHOD_KEYS;
    const phoneCapableMethods = ["apple_pay", "google_pay", "unionpay_app"].filter(
      (m) => cardSupported.includes(m) && userPaymentMethods.includes(m)
    );

    const item = {
      card: entry.card,
      reasons: entry.reasons,
      bestNetRate: entry.bestNetRate,
      usableMethods: [...entry.usableMethods],
      inPhone: status.inPhone,
      carryPhysical: status.carryPhysical,
      needsPhysicalOnly: entry.needsPhysicalOnly,
      canAddToPhone: phoneCapableMethods.length > 0,
      phoneCapableMethods,
    };

    if (status.inPhone && !entry.needsPhysicalOnly) {
      phoneReady.push(item);
    } else {
      shouldCarryPhysical.push(item);
    }
  }

  shouldCarryPhysical.sort((a, b) => b.bestNetRate - a.bestNetRate);
  phoneReady.sort((a, b) => b.bestNetRate - a.bestNetRate);

  return { shouldCarryPhysical, phoneReady };
}
