import fs from "node:fs";
import path from "node:path";

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/滙/g, "匯")
    .replace(/[\s\-_'"()（）]/g, "");
}

export class CardCatalogue {
  constructor(dataPath = path.resolve(process.cwd(), "data/hk_cards.json")) {
    this.dataPath = dataPath;
    this.meta = {};
    this.cards = [];
    this.cardMap = new Map();
    this.reloadFromDisk();
  }

  loadParsed(parsed) {
    if (!parsed || !Array.isArray(parsed.cards) || parsed.cards.length === 0) {
      throw new Error("Invalid card catalogue payload");
    }
    this.meta = parsed.meta || {};
    this.cards = parsed.cards;
    this.cardMap = new Map(this.cards.map((c) => [c.id, c]));
    return this.cards.length;
  }

  reloadFromDisk() {
    const raw = fs.readFileSync(this.dataPath, "utf8");
    return this.loadParsed(JSON.parse(raw));
  }

  async reloadFromUrl(url) {
    const res = await fetch(url, {
      headers: { "Cache-Control": "no-cache" },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch cards JSON (${res.status})`);
    }
    const parsed = await res.json();
    const count = this.loadParsed(parsed);
    try {
      fs.writeFileSync(this.dataPath, JSON.stringify(parsed, null, 2));
    } catch {
      // Read-only filesystem fallback: in-memory reload still succeeds
    }
    return count;
  }

  getAllCards() {
    return this.cards;
  }

  getCardById(id) {
    return this.cardMap.get(id) || null;
  }

  listBanks() {
    const map = new Map();
    for (const card of this.cards) {
      const key = card.bank.en;
      if (!map.has(key)) {
        map.set(key, { zh: card.bank.zh, en: card.bank.en, count: 0 });
      }
      map.get(key).count += 1;
    }
    return Array.from(map.values());
  }

  getCardsByBank(bankQuery) {
    const q = normalize(bankQuery);
    if (!q) return [];
    return this.cards.filter(
      (c) =>
        normalize(c.bank.zh).includes(q) ||
        normalize(c.bank.en).includes(q) ||
        q.includes(normalize(c.bank.zh)) ||
        q.includes(normalize(c.bank.en))
    );
  }

  searchCards(query) {
    const q = normalize(query);
    if (!q) return [];

    const scored = [];
    for (const card of this.cards) {
      let score = 0;
      const fields = [
        { val: card.id, weight: 100 },
        { val: card.name.zh, weight: 90 },
        { val: card.name.en, weight: 90 },
        ...(card.aliases || []).map((a) => ({ val: a, weight: 95 })),
        { val: card.bank.zh, weight: 40 },
        { val: card.bank.en, weight: 40 },
      ];

      for (const f of fields) {
        const nf = normalize(f.val);
        if (!nf) continue;
        if (nf === q) {
          score = Math.max(score, f.weight + 50);
        } else if (nf.includes(q)) {
          score = Math.max(score, f.weight);
        } else if (q.includes(nf) && nf.length >= 2) {
          score = Math.max(score, f.weight - 15);
        }
      }

      if (score > 0) {
        scored.push({ card, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.card);
  }
}
