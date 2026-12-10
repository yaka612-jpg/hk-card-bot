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

async function fetchAiPromoPatches(apiKey, cards, feedItems, todayHkt) {
  if (!apiKey || feedItems.length === 0) return [];

  const cardIndex = cards.map((c) => `${c.id}: ${c.name.zh} (${c.bank.en})`).join("\n");
  const newsText = feedItems
    .map((it, i) => `${i + 1}. [${it.source}] ${it.title}\n   ${it.summary}`)
    .join("\n");

  const prompt = [
    `Today (HKT) is ${todayHkt}.`,
    "You are updating a Hong Kong credit card rebate JSON database.",
    "Given the latest HK credit card promo headlines below, output ONLY a JSON array of high-confidence promotional rule additions or updates for existing cards.",
    "If no headline clearly specifies a concrete rebate rate change or new limited-time rebate rule for an existing card, output [].",
    'Each element MUST follow: {"card_id":"<existing id>","rule":{"categories":["dining"|"online"|"supermarket"|"overseas"|"travel"|"mobile_pay"|"entertainment"|"transport"|"local_retail"],"merchants":[],"rate":0.05,"monthly_cap_spend":10000,"requires_registration":true,"action":"需登記...","valid_until":"YYYY-MM-DD","note":"繁體中文簡短說明"}}',
    "Rules: rate must be a decimal between 0.004 and 0.25. Do NOT invent unverified rates.",
    "",
    "Existing card IDs:",
    cardIndex,
    "",
    "Latest headlines:",
    newsText,
  ].join("\n");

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
  const parsed = JSON.parse(rawText);
  return Array.isArray(parsed) ? parsed : [];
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

  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (geminiKey && feedItems.length > 0) {
    try {
      const patches = await fetchAiPromoPatches(geminiKey, data.cards, feedItems, todayHkt);
      aiPatchesApplied = applyVerifiedPatches(data, patches, todayHkt);
      console.log(`[updatePromos] AI promo patches applied: ${aiPatchesApplied}`);
    } catch (err) {
      console.warn(`[updatePromos] AI promo parse skipped: ${err.message}`);
    }
  } else {
    console.log("[updatePromos] GEMINI_API_KEY not set; skipped AI promo extraction.");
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
