import fs from "node:fs";
import path from "node:path";

const CARDS_PATH = path.resolve(process.cwd(), "data/hk_cards.json");
const LOG_PATH = path.resolve(process.cwd(), "data/promo_feed_log.json");

const PROMO_FEEDS = [
  { name: "FlyForMiles (小斯)", url: "https://flyformiles.hk/feed/" },
  { name: "MrMiles (里先生)", url: "https://www.mrmiles.hk/feed/" },
];

export function getTodayHkt() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function getNowHktIso() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace("Z", "+08:00");
}

function stripTags(html) {
  return String(html || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRssItems(xml, sourceName, limit = 12) {
  const items = [];
  const itemMatches = xml.matchAll(/<item\b[\s\S]*?<\/item>/gi);
  for (const m of itemMatches) {
    const block = m[0];
    const title = stripTags(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "");
    const link = stripTags(block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "");
    const pubDate = stripTags(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "");
    const desc = stripTags(
      block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || ""
    ).slice(0, 260);
    if (title) {
      items.push({ source: sourceName, title, link, pubDate, summary: desc });
    }
    if (items.length >= limit) break;
  }
  return items;
}

async function fetchPromoFeeds() {
  const collected = [];
  for (const feed of PROMO_FEEDS) {
    try {
      const res = await fetch(feed.url, {
        headers: { "User-Agent": "HK-Card-Bot-Updater/1.0" },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        console.warn(`[feed] ${feed.name} returned HTTP ${res.status}`);
        continue;
      }
      const xml = await res.text();
      const items = parseRssItems(xml, feed.name, 10);
      collected.push(...items);
      console.log(`[feed] ${feed.name}: fetched ${items.length} items`);
    } catch (err) {
      console.warn(`[feed] ${feed.name} skipped: ${err.message}`);
    }
  }
  return collected;
}

export function pruneExpiredRules(data, todayHkt) {
  let removed = 0;
  for (const card of data.cards || []) {
    if (!Array.isArray(card.rules)) continue;
    const before = card.rules.length;
    card.rules = card.rules.filter(
      (r) => !r.valid_until || String(r.valid_until) >= todayHkt
    );
    removed += before - card.rules.length;
  }
  return removed;
}

function buildPromoPrompt(cards, feedItems, todayHkt) {
  const cardIndex = cards.map((c) => `${c.id}: ${c.name.zh} (${c.bank.en})`).join("\n");
  const newsText = feedItems
    .map((it, i) => `${i + 1}. [${it.source}] ${it.title}\n   ${it.summary}`)
    .join("\n");

  return [
    `Today (HKT) is ${todayHkt}.`,
    "You are updating a Hong Kong credit card rebate JSON database.",
    "Given the latest HK credit card promo headlines below, output ONLY a JSON array of high-confidence promotional rule additions or updates for existing cards.",
    "If no headline clearly specifies a concrete rebate rate change or new limited-time rebate rule for an existing card, output [].",
    'Each element MUST follow: {"card_id":"<existing id>","rule":{"categories":["dining"|"online"|"supermarket"|"overseas"|"travel"|"mobile_pay"|"entertainment"|"transport"|"local_retail"],"merchants":[],"rate":0.05,"monthly_cap_spend":10000,"requires_registration":true,"action":"需登記...","valid_until":"YYYY-MM-DD","note":"繁體中文簡短說明"}}',
    "Rules: rate must be a decimal between 0.004 and 0.25. Do NOT invent unverified rates. Return raw JSON array only.",
    "",
    "Existing card IDs:",
    cardIndex,
    "",
    "Latest headlines:",
    newsText,
  ].join("\n");
}

function parseJsonArrayFromText(rawText) {
  const text = String(rawText || "").trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf("[");
  const end = candidate.lastIndexOf("]");
  if (start === -1 || end === -1) return [];
  const parsed = JSON.parse(candidate.slice(start, end + 1));
  return Array.isArray(parsed) ? parsed : [];
}

async function fetchOpenAiCompatPatches({ baseUrl, apiKey, model }, prompt) {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      messages: [
        { role: "system", content: "Return ONLY a valid JSON array." },
        { role: "user", content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(`AI API (${model}) HTTP ${res.status}`);
  }
  const payload = await res.json();
  const content = payload?.choices?.[0]?.message?.content || "[]";
  return parseJsonArrayFromText(content);
}

async function fetchGeminiPatches(apiKey, prompt) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
      },
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(`Gemini API HTTP ${res.status}`);
  }
  const payload = await res.json();
  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
  return parseJsonArrayFromText(rawText);
}

async function fetchAiPromoPatches(cards, feedItems, todayHkt) {
  if (feedItems.length === 0) return { provider: null, patches: [] };

  const prompt = buildPromoPrompt(cards, feedItems, todayHkt);

  // 1. OpenRouter (accessible in HK, has free models)
  if (process.env.OPENROUTER_API_KEY?.trim()) {
    const patches = await fetchOpenAiCompatPatches(
      {
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: process.env.OPENROUTER_API_KEY.trim(),
        model: process.env.AI_MODEL || "meta-llama/llama-3.3-70b-instruct:free",
      },
      prompt
    );
    return { provider: "OpenRouter", patches };
  }

  // 2. Groq (accessible in HK, free tier)
  if (process.env.GROQ_API_KEY?.trim()) {
    const patches = await fetchOpenAiCompatPatches(
      {
        baseUrl: "https://api.groq.com/openai/v1",
        apiKey: process.env.GROQ_API_KEY.trim(),
        model: process.env.AI_MODEL || "llama-3.3-70b-versatile",
      },
      prompt
    );
    return { provider: "Groq", patches };
  }

  // 3. DeepSeek (accessible in HK)
  if (process.env.DEEPSEEK_API_KEY?.trim()) {
    const patches = await fetchOpenAiCompatPatches(
      {
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: process.env.DEEPSEEK_API_KEY.trim(),
        model: process.env.AI_MODEL || "deepseek-chat",
      },
      prompt
    );
    return { provider: "DeepSeek", patches };
  }

  // 4. Generic OpenAI-compatible provider
  if (process.env.AI_API_KEY?.trim() && process.env.AI_BASE_URL?.trim()) {
    const patches = await fetchOpenAiCompatPatches(
      {
        baseUrl: process.env.AI_BASE_URL.trim(),
        apiKey: process.env.AI_API_KEY.trim(),
        model: process.env.AI_MODEL || "gpt-4o-mini",
      },
      prompt
    );
    return { provider: "OpenAI-compatible", patches };
  }

  // 5. Gemini API
  if (process.env.GEMINI_API_KEY?.trim()) {
    const patches = await fetchGeminiPatches(process.env.GEMINI_API_KEY.trim(), prompt);
    return { provider: "Gemini", patches };
  }

  return { provider: null, patches: [] };
}

function applyVerifiedPatches(data, patches, todayHkt) {
  const cardMap = new Map((data.cards || []).map((c) => [c.id, c]));
  let applied = 0;

  for (const patch of patches) {
    const card = cardMap.get(patch?.card_id);
    const r = patch?.rule;
    if (!card || !r) continue;
    if (typeof r.rate !== "number" || r.rate <= 0 || r.rate > 0.25) continue;
    if (r.valid_until && String(r.valid_until) < todayHkt) continue;
    const hasCats = Array.isArray(r.categories) && r.categories.length > 0;
    const hasMerchants = Array.isArray(r.merchants) && r.merchants.length > 0;
    if (!hasCats && !hasMerchants) continue;
    if (!r.note || typeof r.note !== "string") continue;

    // Avoid duplicate rule with identical note/rate
    const exists = (card.rules || []).some(
      (ex) => ex.rate === r.rate && ex.note === r.note
    );
    if (exists) continue;

    card.rules = card.rules || [];
    card.rules.unshift({
      categories: hasCats ? r.categories : [],
      ...(hasMerchants ? { merchants: r.merchants } : {}),
      rate: r.rate,
      ...(r.monthly_cap_spend ? { monthly_cap_spend: Number(r.monthly_cap_spend) } : {}),
      ...(r.min_monthly_spend ? { min_monthly_spend: Number(r.min_monthly_spend) } : {}),
      ...(r.min_single_spend ? { min_single_spend: Number(r.min_single_spend) } : {}),
      requires_registration: Boolean(r.requires_registration),
      ...(r.action ? { action: String(r.action) } : {}),
      ...(r.valid_until ? { valid_until: String(r.valid_until) } : {}),
      note: String(r.note),
    });
    applied += 1;
  }

  return applied;
}

export async function runDailyUpdate() {
  const todayHkt = getTodayHkt();
  const nowHkt = getNowHktIso();
  console.log(`[updatePromos] Running daily promo update for ${todayHkt} (${nowHkt})`);

  const data = JSON.parse(fs.readFileSync(CARDS_PATH, "utf8"));
  const expiredRemoved = pruneExpiredRules(data, todayHkt);
  console.log(`[updatePromos] Expired rules pruned: ${expiredRemoved}`);

  const feedItems = await fetchPromoFeeds();
  let aiPatchesApplied = 0;

  try {
    const { provider, patches } = await fetchAiPromoPatches(data.cards, feedItems, todayHkt);
    if (provider) {
      aiPatchesApplied = applyVerifiedPatches(data, patches, todayHkt);
      console.log(`[updatePromos] AI (${provider}) promo patches applied: ${aiPatchesApplied}`);
    } else {
      console.log("[updatePromos] No AI API key set (OPENROUTER_API_KEY / GROQ_API_KEY / DEEPSEEK_API_KEY / GEMINI_API_KEY); skipped AI extraction.");
    }
  } catch (err) {
    console.warn(`[updatePromos] AI promo parse skipped: ${err.message}`);
  }

  data.meta = data.meta || {};
  data.meta.last_updated = todayHkt;
  data.meta.last_checked_at = nowHkt;

  fs.writeFileSync(CARDS_PATH, JSON.stringify(data, null, 2) + "\n");
  fs.writeFileSync(
    LOG_PATH,
    JSON.stringify(
      {
        checked_at_hkt: nowHkt,
        expired_rules_pruned: expiredRemoved,
        ai_patches_applied: aiPatchesApplied,
        feeds_fetched: feedItems.length,
        latest_headlines: feedItems.slice(0, 10).map((f) => ({
          source: f.source,
          title: f.title,
          link: f.link,
        })),
      },
      null,
      2
    ) + "\n"
  );

  console.log("[updatePromos] Done.");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runDailyUpdate().catch((err) => {
    console.error("[updatePromos] Fatal:", err);
    process.exit(1);
  });
}
