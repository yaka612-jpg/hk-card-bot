import fs from "node:fs";
import path from "node:path";
import {
  CATEGORY_LABELS,
  ALL_PAYMENT_METHOD_KEYS,
  formatPaymentMethods,
  parseSpendQuery,
  rankSplitForSpend,
  recommendNewCardsForSpend,
} from "./rebateEngine.js";
import {
  DEFAULT_BOT_USERNAME,
  DEFAULT_PROMO_CHANNEL,
  getTodayHkt,
} from "./promoRadar.js";
import {
  getAllMerchants,
  searchMerchants,
  listMerchantCategories,
} from "./merchantCatalogue.js";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function serializeRankedItem(r, botHandler) {
  const payText =
    r.usablePaymentMethods && r.usablePaymentMethods.length <= 4
      ? formatPaymentMethods(r.usablePaymentMethods)
      : "";
  const ref = botHandler ? botHandler.getEffectiveReferral(r.card) : {};
  return {
    id: r.card.id,
    nameZh: r.card.name.zh,
    bankZh: r.card.bank.zh,
    annualFee: r.card.annual_fee,
    netRate: r.netRate,
    netReward: r.netReward,
    milesRate: r.milesRate || null,
    note: r.note || "",
    action: r.action || "",
    extraReward: typeof r.extraReward === "number" ? r.extraReward : null,
    paymentText: payText,
    referralCode: ref.referralCode || null,
    welcomeOffer: ref.welcomeOffer || null,
  };
}

export function createWebPortalHandler({
  db,
  catalogue,
  botHandler,
  publicDir = path.resolve(process.cwd(), "public"),
  getBotUsername = () => DEFAULT_BOT_USERNAME,
  getChannelId = () => DEFAULT_PROMO_CHANNEL,
}) {
  return async function handleWebRequest(req, res, reqUrl) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return false;
    }

    const pathname = reqUrl.pathname;

    // 0. Referral code copy tracking endpoint (/api/refcopy?card=...)
    if (pathname === "/api/refcopy") {
      const cardId = (reqUrl.searchParams.get("card") || "").trim();
      const card = catalogue.getCardById(cardId);
      if (card) {
        db.logReferralClick({
          userId: "web_visitor",
          cardId: card.id,
          source: "web_code_copy",
        });
      }
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ ok: true }));
      return true;
    }

    // 1. Live published promos API
    if (pathname === "/api/promos") {
      const promos = db.getPublishedPromos(getTodayHkt(), 8).map((p) => {
        const card = p.cardId ? catalogue.getCardById(p.cardId) : null;
        const ref = card && botHandler ? botHandler.getEffectiveReferral(card) : null;
        return {
          ...p,
          referralCode: ref?.referralCode || null,
          welcomeOffer: ref?.welcomeOffer || null,
        };
      });
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60",
      });
      res.end(
        JSON.stringify({
          botUsername: getBotUsername(),
          channelId: getChannelId(),
          promos,
        })
      );
      return true;
    }

    // 2. Compact card catalogue index API
    if (pathname === "/api/cards") {
      const allCards = catalogue.getAllCards();
      const banks = catalogue.listBanks();
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      });
      res.end(
        JSON.stringify({
          totalCards: allCards.length,
          totalBanks: banks.length,
          lastUpdated: catalogue.meta?.last_updated || null,
          cards: allCards.map((c) => ({
            id: c.id,
            nameZh: c.name.zh,
            bankZh: c.bank.zh,
            bankEn: c.bank.en,
          })),
        })
      );
      return true;
    }

    // 2b. Categorized Hong Kong merchant directory API
    if (pathname === "/api/merchants") {
      const cat = (reqUrl.searchParams.get("cat") || "").trim();
      const q = (reqUrl.searchParams.get("q") || "").trim();
      const items = searchMerchants({ category: cat, query: q }).map((m) => ({
        id: m.id,
        name: m.name,
        category: m.category,
        categoryLabel: CATEGORY_LABELS[m.category] || m.category,
        defaultAmount: m.defaultAmount || 500,
        isOverseas: Boolean(m.isOverseas),
        sampleQuery: `${m.aliases?.[0] || m.name} $${m.defaultAmount || 500}`,
      }));
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      });
      res.end(
        JSON.stringify({
          totalMerchants: getAllMerchants().length,
          categories: listMerchantCategories(CATEGORY_LABELS),
          merchants: items,
        })
      );
      return true;
    }

    // 3. Instant spend rebate calculator API
    if (pathname === "/api/calculate") {
      const rawQ = (reqUrl.searchParams.get("q") || "壽司郎 $600").slice(0, 120);
      const payParam = (reqUrl.searchParams.get("pay") || "all").trim();
      const cardsParam = (reqUrl.searchParams.get("cards") || "").trim();

      const spend = parseSpendQuery(rawQ);
      db.logSpend("web_visitor", {
        rawText: rawQ,
        category: spend.primaryCategory,
        amount: spend.amount,
        isOverseas: spend.isOverseas,
      });

      const userPaymentMethods =
        payParam && payParam !== "all" && ALL_PAYMENT_METHOD_KEYS.includes(payParam)
          ? [payParam]
          : ALL_PAYMENT_METHOD_KEYS;
      const evalOpts = { userPaymentMethods };

      const allCards = catalogue.getAllCards();
      const selectedIds = cardsParam
        ? cardsParam
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      const ownedCards =
        selectedIds.length > 0
          ? selectedIds.map((id) => catalogue.getCardById(id)).filter(Boolean)
          : allCards;

      const { ready, boosted } = rankSplitForSpend(ownedCards, spend, {}, evalOpts);
      const upgrades =
        selectedIds.length > 0
          ? recommendNewCardsForSpend(allCards, selectedIds, spend, 2, {}, evalOpts)
          : [];

      const categoryLabel = spend.categories
        .map((c) => CATEGORY_LABELS[c] || c)
        .join(" / ");

      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        JSON.stringify({
          query: rawQ,
          amount: spend.amount,
          isOverseas: spend.isOverseas,
          categoryLabel,
          matchedMerchants: (spend.matchedMerchants || []).map((m) => ({
            id: m.id,
            name: m.name,
            category: m.category,
            categoryLabel: CATEGORY_LABELS[m.category] || m.category,
            isOverseas: Boolean(m.isOverseas),
          })),
          totalCards: allCards.length,
          ready: ready
            .filter((r) => r.paymentCompatible)
            .slice(0, 4)
            .map((r) => serializeRankedItem(r, botHandler)),
          boosted: boosted
            .filter((r) => r.paymentCompatible)
            .slice(0, 3)
            .map((r) => serializeRankedItem(r, botHandler)),
          upgrades: upgrades.map((r) => serializeRankedItem(r, botHandler)),
        })
      );
      return true;
    }

    // 4. Dedicated JSON health endpoints (/health & /api/health) stay untouched
    if (pathname === "/health" || pathname === "/api/health") {
      return false;
    }

    // 5. Serve static Web Portal files (/ , /deals, /index.css, /app.js, /assets/*)
    let relPath = pathname;
    if (pathname === "/" || pathname === "/deals" || pathname === "/deals/") {
      const accept = String(req.headers.accept || "");
      if (accept.includes("application/json") && !accept.includes("text/html")) {
        return false;
      }
      relPath = "/index.html";
    }

    const normalized = path.posix.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
    const absFile = path.resolve(publicDir, `.${normalized}`);
    if (!absFile.startsWith(publicDir)) {
      return false;
    }

    if (fs.existsSync(absFile) && fs.statSync(absFile).isFile()) {
      const ext = path.extname(absFile).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      const cacheHeader =
        ext === ".html" ? "public, max-age=60" : "public, max-age=86400";
      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": cacheHeader,
      });
      if (req.method === "HEAD") {
        res.end();
      } else {
        fs.createReadStream(absFile).pipe(res);
      }
      return true;
    }

    return false;
  };
}
