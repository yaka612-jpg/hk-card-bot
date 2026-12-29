import fs from "node:fs";
import path from "node:path";
import { CardCatalogue } from "./cardCatalogue.js";
import {
  fetchRawPromoCandidates,
  scanAndDistillPromos,
  formatSocialTrafficCopy,
  OPENROUTER_FREE_MODELS,
} from "./promoRadar.js";

const CARDS_PATH = path.resolve(process.cwd(), "data/hk_cards.json");
const LOG_PATH = path.resolve(process.cwd(), "data/promo_feed_log.json");

export function getTodayHkt() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function getNowHktIso() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace("Z", "+08:00");
}

async function fetchPromoFeeds() {
  const items = await fetchRawPromoCandidates();
  console.log(`[feed] PromoRadar fetched ${items.length} raw items across HK sources`);
  return items.map((it) => ({
    ...it,
    summary: it.summary || String(it.body || "").slice(0, 280),
  }));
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
    "You are auditing Hong Kong credit card promo headlines to spot NEW limited-time rebate rules for existing cards.",
    "Output ONLY a JSON array of high-confidence NEW limited-time promotional rules.",
    "If no headline explicitly states a concrete rebate rate, eligible category/merchant, AND an explicit future end date after today, output [].",
    'Each element MUST follow: {"card_id":"<existing id>","rule":{"categories":["dining"|"online"|"supermarket"|"overseas"|"travel"|"mobile_pay"|"entertainment"|"transport"|"local_retail"],"merchants":[],"rate":0.05,"monthly_cap_spend":10000,"requires_registration":true,"action":"需登記...","valid_until":"YYYY-MM-DD","note":"繁體中文簡短說明"}}',
    "Strict rules:",
    "- rate must be a decimal between 0.004 and 0.25. Do NOT invent unverified rates, caps, or categories.",
    "- valid_until MUST be strictly AFTER today (" + todayHkt + ") and stated in the headline/summary.",
    "- Skip evergreen card features (e.g. DBS Live Fresh 5%/5.4% online, HSBC Red 4%/8%) that cards already offer.",
    "- Return raw JSON array only.",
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

async function fetchOpenAiCompatPatches({ baseUrl, apiKey, model, timeoutMs = 25000 }, prompt) {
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
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`AI API (${model}) HTTP ${res.status}`);
  }
  const payload = await res.json();
  const content = payload?.choices?.[0]?.message?.content || "[]";
  return {
    modelUsed: payload?.model || model,
    patches: parseJsonArrayFromText(content),
  };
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
  return {
    modelUsed: "gemini-2.5-flash",
    patches: parseJsonArrayFromText(rawText),
  };
}

async function fetchAiPromoPatches(cards, feedItems, todayHkt) {
  if (feedItems.length === 0) return { provider: null, patches: [] };

  const prompt = buildPromoPrompt(cards, feedItems, todayHkt);

  // 1. OpenRouter (accessible in HK, ordered fast free models with fallback)
  if (process.env.OPENROUTER_API_KEY?.trim()) {
    const models = process.env.AI_MODEL?.trim()
      ? [process.env.AI_MODEL.trim()]
      : OPENROUTER_FREE_MODELS;
    let lastErr = null;
    for (const model of models) {
      try {
        const res = await fetchOpenAiCompatPatches(
          {
            baseUrl: "https://openrouter.ai/api/v1",
            apiKey: process.env.OPENROUTER_API_KEY.trim(),
            model,
            timeoutMs: 25000,
          },
          prompt
        );
        return { provider: `OpenRouter (${res.modelUsed})`, patches: res.patches };
      } catch (err) {
        lastErr = err;
        console.warn(`[updatePromos] OpenRouter ${model} failed: ${err.message}`);
      }
    }
    throw lastErr || new Error("All OpenRouter free models failed");
  }

  // 2. Groq (accessible in HK, free tier)
  if (process.env.GROQ_API_KEY?.trim()) {
    const res = await fetchOpenAiCompatPatches(
      {
        baseUrl: "https://api.groq.com/openai/v1",
        apiKey: process.env.GROQ_API_KEY.trim(),
        model: process.env.AI_MODEL || "openai/gpt-oss-120b",
      },
      prompt
    );
    return { provider: `Groq (${res.modelUsed})`, patches: res.patches };
  }

  // 3. DeepSeek (accessible in HK)
  if (process.env.DEEPSEEK_API_KEY?.trim()) {
    const res = await fetchOpenAiCompatPatches(
      {
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: process.env.DEEPSEEK_API_KEY.trim(),
        model: process.env.AI_MODEL || "deepseek-flash",
      },
      prompt
    );
    return { provider: `DeepSeek (${res.modelUsed})`, patches: res.patches };
  }

  // 4. Generic OpenAI-compatible provider
  if (process.env.AI_API_KEY?.trim() && process.env.AI_BASE_URL?.trim()) {
    const res = await fetchOpenAiCompatPatches(
      {
        baseUrl: process.env.AI_BASE_URL.trim(),
        apiKey: process.env.AI_API_KEY.trim(),
        model: process.env.AI_MODEL || "gpt-4o-mini",
      },
      prompt
    );
    return { provider: `OpenAI-compatible (${res.modelUsed})`, patches: res.patches };
  }

  // 5. Gemini API
  if (process.env.GEMINI_API_KEY?.trim()) {
    const res = await fetchGeminiPatches(process.env.GEMINI_API_KEY.trim(), prompt);
    return { provider: `Gemini (${res.modelUsed})`, patches: res.patches };
  }

  return { provider: null, patches: [] };
}

const VALID_CATEGORIES = new Set([
  "dining",
  "online",
  "supermarket",
  "overseas",
  "travel",
  "mobile_pay",
  "entertainment",
  "transport",
  "medical",
  "fitness",
  "local_retail",
]);

export function filterVerifiedPatches(data, patches, todayHkt) {
  const cardMap = new Map((data.cards || []).map((c) => [c.id, c]));
  const accepted = [];
  const rejected = [];

  for (const patch of Array.isArray(patches) ? patches : []) {
    const card = cardMap.get(patch?.card_id);
    const r = patch?.rule;
    const reject = (reason) => rejected.push({ card_id: patch?.card_id || null, reason, patch });

    if (!card || !r) {
      reject("missing_card_or_rule");
      continue;
    }
    if (typeof r.rate !== "number" || Number.isNaN(r.rate) || r.rate <= 0.004 || r.rate > 0.25) {
      reject("invalid_rate");
      continue;
    }
    // Require an explicit strictly-future valid_until (blocks AI defaulting to today's date)
    if (!r.valid_until || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.valid_until)) || String(r.valid_until) <= todayHkt) {
      reject("missing_or_non_future_valid_until");
      continue;
    }
    const cleanCats = Array.isArray(r.categories)
      ? r.categories.filter((c) => VALID_CATEGORIES.has(c))
      : [];
    const cleanMerchants = Array.isArray(r.merchants)
      ? r.merchants.map((m) => String(m || "").trim()).filter(Boolean)
      : [];
    const hasCats = cleanCats.length > 0;
    const hasMerchants = cleanMerchants.length > 0;
    if (!hasCats && !hasMerchants) {
      reject("missing_categories_and_merchants");
      continue;
    }
    if (!r.note || typeof r.note !== "string" || !r.note.trim()) {
      reject("missing_note");
      continue;
    }
    // Reject overly broad category rules (>2 categories) when not narrowed by merchants or a monthly cap
    const hasCap = Number(r.monthly_cap_spend) > 0;
    if (!hasMerchants && cleanCats.length > 2 && !hasCap) {
      reject("overly_broad_uncapped_rule");
      continue;
    }
    // Reject duplicate notes or overlapping category-only rules dominated by an existing card rule
    const existingRules = Array.isArray(card.rules) ? card.rules : [];
    const isDuplicate = existingRules.some(
      (ex) => ex.rate === r.rate && ex.note === r.note.trim()
    );
    if (isDuplicate) {
      reject("duplicate_rule");
      continue;
    }
    const isDominatedOverlap =
      !hasMerchants &&
      hasCats &&
      existingRules.some(
        (ex) =>
          (!Array.isArray(ex.merchants) || ex.merchants.length === 0) &&
          Array.isArray(ex.categories) &&
          ex.categories.some((c) => cleanCats.includes(c)) &&
          Number(ex.rate) >= r.rate
      );
    if (isDominatedOverlap) {
      reject("overlaps_existing_equal_or_higher_rule");
      continue;
    }

    accepted.push({
      card_id: card.id,
      card_name: card.name?.zh || card.id,
      rule: {
        categories: cleanCats,
        ...(hasMerchants ? { merchants: cleanMerchants } : {}),
        rate: r.rate,
        ...(hasCap ? { monthly_cap_spend: Number(r.monthly_cap_spend) } : {}),
        ...(Number(r.min_monthly_spend) > 0
          ? { min_monthly_spend: Number(r.min_monthly_spend) }
          : {}),
        ...(Number(r.min_single_spend) > 0
          ? { min_single_spend: Number(r.min_single_spend) }
          : {}),
        requires_registration: Boolean(r.requires_registration),
        ...(r.action ? { action: String(r.action).trim() } : {}),
        valid_until: String(r.valid_until),
        note: r.note.trim(),
      },
    });
  }

  return { accepted, rejected };
}

export function applyVerifiedPatches(data, patches, todayHkt) {
  const cardMap = new Map((data.cards || []).map((c) => [c.id, c]));
  const { accepted } = filterVerifiedPatches(data, patches, todayHkt);
  let applied = 0;

  for (const item of accepted) {
    const card = cardMap.get(item.card_id);
    if (!card) continue;
    card.rules = card.rules || [];
    card.rules.unshift(item.rule);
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
  const catalogue = new CardCatalogue(CARDS_PATH);
  const distilledRes = await scanAndDistillPromos({
    catalogue,
    rawCandidates: feedItems,
    todayHkt,
    maxResults: 8,
  });
  console.log(
    `[updatePromos] Distilled ${distilledRes.promos.length} concise traffic promos (from ${distilledRes.matchedCount} matched)`
  );

  let aiPatchesApplied = 0;
  let suggestedCardPatches = [];
  let aiPatchesRejected = 0;
  const autoApply = process.env.AUTO_APPLY_AI_PATCHES === "true";

  try {
    const aiFeedItems =
      distilledRes.promos.length > 0
        ? distilledRes.promos.map((p) => ({
            source: p.source,
            title: p.headline,
            summary: `${p.rewardSummary} | ${p.conditionSummary}${p.validUntil ? ` (valid_until: ${p.validUntil})` : ""}`,
          }))
        : feedItems.slice(0, 10);
    const { provider, patches } = await fetchAiPromoPatches(data.cards, aiFeedItems, todayHkt);
    if (provider) {
      const { accepted, rejected } = filterVerifiedPatches(data, patches, todayHkt);
      aiPatchesRejected = rejected.length;
      suggestedCardPatches = accepted;
      if (autoApply) {
        aiPatchesApplied = applyVerifiedPatches(data, patches, todayHkt);
      }
      console.log(
        `[updatePromos] AI (${provider}) returned ${patches.length} patch(es), passed guardrails: ${accepted.length}, rejected: ${rejected.length}, applied: ${aiPatchesApplied} (mode: ${autoApply ? "auto-apply" : "review-only"})`
      );
      if (rejected.length > 0) {
        console.log(
          `[updatePromos] Guardrail rejections: ${rejected.map((x) => `${x.card_id}:${x.reason}`).join(", ")}`
        );
      }
    } else {
      console.log("[updatePromos] No AI API key set; deterministic promo distillation completed.");
    }
  } catch (err) {
    console.warn(`[updatePromos] AI promo rule patch skipped: ${err.message}`);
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
        ai_mode: autoApply ? "auto-apply" : "review-only",
        ai_patches_applied: aiPatchesApplied,
        ai_patches_rejected: aiPatchesRejected,
        suggested_card_patches: suggestedCardPatches,
        feeds_fetched: feedItems.length,
        distilled_promos: distilledRes.promos.map((p) => {
          const social = formatSocialTrafficCopy(p);
          return {
            id: p.id,
            headline: p.headline,
            reward_summary: p.rewardSummary,
            condition_summary: p.conditionSummary,
            valid_until: p.validUntil,
            card_id: p.cardId,
            sample_query: p.sampleQuery,
            source: p.source,
            source_url: p.sourceUrl,
            threads_copy: social.threadsCopy,
            whatsapp_copy: social.whatsappCopy,
          };
        }),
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
