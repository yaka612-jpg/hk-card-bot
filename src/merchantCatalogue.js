import fs from "node:fs";
import path from "node:path";

const DEFAULT_MERCHANTS_PATH = path.resolve(process.cwd(), "data/hk_merchants.json");

let cachedPath = null;
let cachedMerchants = null;
let cachedAliasIndex = null;

function loadMerchants(filePath = DEFAULT_MERCHANTS_PATH) {
  if (cachedMerchants && cachedPath === filePath) {
    return { merchants: cachedMerchants, aliasIndex: cachedAliasIndex };
  }
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const merchants = Array.isArray(raw.merchants) ? raw.merchants : [];

  // Build longest-alias-first index so specific merchants (e.g. "百老匯電器", "百佳網店")
  // match before shorter overlapping names ("百老匯", "百佳").
  const aliasIndex = [];
  for (const m of merchants) {
    for (const alias of m.aliases || []) {
      const normalized = String(alias || "").trim().toLowerCase();
      if (!normalized) continue;
      aliasIndex.push({ alias: normalized, merchant: m });
    }
  }
  aliasIndex.sort((a, b) => b.alias.length - a.alias.length);

  cachedPath = filePath;
  cachedMerchants = merchants;
  cachedAliasIndex = aliasIndex;
  return { merchants, aliasIndex };
}

export function getAllMerchants() {
  return loadMerchants().merchants;
}

export function matchMerchants(rawText) {
  const lower = String(rawText || "").toLowerCase();
  if (!lower) return [];

  const { aliasIndex } = loadMerchants();
  const matched = [];
  const seenIds = new Set();
  // Track occupied character spans so "百老匯電器" doesn't also trigger "百老匯"
  const usedSpans = [];

  for (const { alias, merchant } of aliasIndex) {
    const idx = lower.indexOf(alias);
    if (idx === -1) continue;
    const end = idx + alias.length;
    const overlaps = usedSpans.some(([s, e]) => idx < e && end > s);
    if (overlaps) continue;

    usedSpans.push([idx, end]);
    if (!seenIds.has(merchant.id)) {
      seenIds.add(merchant.id);
      matched.push({
        id: merchant.id,
        name: merchant.name,
        category: merchant.category,
        isOverseas: Boolean(merchant.isOverseas),
        defaultAmount: merchant.defaultAmount || 500,
        matchedAlias: alias,
      });
    }
  }

  return matched;
}

export function searchMerchants({ category = "", query = "" } = {}) {
  const cat = String(category || "").trim().toLowerCase();
  const q = String(query || "").trim().toLowerCase();
  return getAllMerchants().filter((m) => {
    if (cat && cat !== "all" && m.category !== cat) return false;
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      m.id.toLowerCase().includes(q) ||
      (m.aliases || []).some((a) => String(a).toLowerCase().includes(q))
    );
  });
}

export function listMerchantCategories(categoryLabels = {}) {
  const counts = new Map();
  for (const m of getAllMerchants()) {
    counts.set(m.category, (counts.get(m.category) || 0) + 1);
  }
  const preferredOrder = [
    "dining",
    "supermarket",
    "online",
    "travel",
    "entertainment",
    "transport",
    "medical",
    "fitness",
    "overseas",
    "local_retail",
  ];
  return preferredOrder
    .filter((k) => counts.has(k))
    .map((key) => ({
      key,
      label: categoryLabels[key] || key,
      count: counts.get(key) || 0,
    }));
}
