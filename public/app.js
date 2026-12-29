const STORAGE_KEY = "hk_card_bot_owned_ids_v1";

const state = {
  query: "壽司郎 $600",
  pay: "all",
  ownedIds: loadOwnedIds(),
  allCards: [],
  walletFilter: "",
  merchantCategories: [],
  allMerchants: [],
  merchantCat: "dining",
  merchantFilter: "",
};

function loadOwnedIds() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOwnedIds(ids) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function updateWalletButtonLabel() {
  const btn = document.getElementById("wallet-toggle-btn");
  if (!btn) return;
  if (state.ownedIds.length === 0) {
    btn.textContent = `自選我嘅卡組（全部 ${state.allCards.length || 73} 張）`;
  } else {
    btn.textContent = `我嘅卡組（已揀 ${state.ownedIds.length} 張）`;
  }
}

function renderWalletPicker() {
  const grid = document.getElementById("wallet-cards-grid");
  if (!grid) return;
  const q = state.walletFilter.trim().toLowerCase();
  const ownedSet = new Set(state.ownedIds);

  const filtered = state.allCards.filter((c) => {
    if (!q) return true;
    return (
      c.nameZh.toLowerCase().includes(q) ||
      c.bankZh.toLowerCase().includes(q) ||
      c.bankEn.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q)
    );
  });

  grid.innerHTML = filtered
    .map((c) => {
      const checked = ownedSet.has(c.id);
      return `<button type="button" class="wallet-card-check ${checked ? "checked" : ""}" data-card-id="${escapeHtml(c.id)}">
        <span>${checked ? "✓" : "+"}</span>
        <span>${escapeHtml(c.nameZh)}</span>
      </button>`;
    })
    .join("");

  grid.querySelectorAll("[data-card-id]").forEach((el) => {
    el.addEventListener("click", () => {
      const id = el.getAttribute("data-card-id");
      const set = new Set(state.ownedIds);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      state.ownedIds = [...set];
      saveOwnedIds(state.ownedIds);
      updateWalletButtonLabel();
      renderWalletPicker();
      runCalculation();
    });
  });
}

function renderCodeCopyButton(code, cardId = "") {
  if (!code) return "";
  return `<button type="button" class="ref-code-btn" data-copy-code="${escapeHtml(code)}" data-copy-card="${escapeHtml(cardId)}" title="撳一下複製推薦碼">
    <span>推薦碼：<strong>${escapeHtml(code)}</strong></span>
    <span class="copy-hint">複製</span>
  </button>`;
}

function bindCopyCodeButtons(root = document) {
  root.querySelectorAll("[data-copy-code]").forEach((btn) => {
    if (btn.dataset.boundCopy) return;
    btn.dataset.boundCopy = "1";
    btn.addEventListener("click", async () => {
      const code = btn.getAttribute("data-copy-code") || "";
      const cardId = btn.getAttribute("data-copy-card") || "";
      try {
        await navigator.clipboard.writeText(code);
      } catch {
        // Fallback for older mobile webviews
        const ta = document.createElement("textarea");
        ta.value = code;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      const hint = btn.querySelector(".copy-hint");
      if (hint) {
        hint.textContent = "已複製 ✓";
        setTimeout(() => {
          hint.textContent = "複製";
        }, 2200);
      }
      if (cardId) {
        fetch(`/api/refcopy?card=${encodeURIComponent(cardId)}`).catch(() => {});
      }
    });
  });
}

function renderResultCard(item, rankIdx, badgePrefix = "RANK") {
  const pct = `${(item.netRate * 100).toFixed(2).replace(/\.00$/, "")}%`;
  const hkd = `HK$${item.netReward.toFixed(2).replace(/\.00$/, "")}`;
  const miles = item.milesRate ? ` · $${item.milesRate}/里` : "";
  const extra =
    typeof item.extraReward === "number" && item.extraReward > 0
      ? `（呢單多賺 HK$${item.extraReward.toFixed(1)}）`
      : "";
  const actionLine = item.action ? `👉 ${item.action}` : item.note || "";
  const offerLine = item.welcomeOffer
    ? `<p class="plate-welcome">🎁 ${escapeHtml(item.welcomeOffer)}</p>`
    : "";
  const payLine = item.paymentText ? `支援：${item.paymentText}` : item.annualFee || "";
  const codeBadge = renderCodeCopyButton(item.referralCode, item.id);

  return `<article class="result-plate ${rankIdx === 0 ? "top-rank" : ""}">
    <div class="plate-top">
      <div>
        <span class="card-rank-label">${escapeHtml(badgePrefix)} 0${rankIdx + 1} · ${escapeHtml(item.bankZh)}</span>
        <h4 class="card-title-zh">${escapeHtml(item.nameZh)}</h4>
      </div>
      <div class="rebate-figures">
        <span class="rate-pct">${escapeHtml(pct)}</span>
        <span class="reward-hkd">${escapeHtml(hkd)}${escapeHtml(miles)}</span>
      </div>
    </div>
    <p class="plate-note">${escapeHtml(actionLine)} ${escapeHtml(extra)}</p>
    ${offerLine}
    <div class="plate-footer">
      <span>${escapeHtml(payLine)}</span>
      <div class="plate-cta-group">
        ${codeBadge}
        <a href="/go/${encodeURIComponent(item.id)}?u=web&amp;src=web_calc" target="_blank" rel="noopener" class="apply-link">迎新及申請詳情 →</a>
      </div>
    </div>
  </article>`;
}

async function runCalculation() {
  const metaTag = document.getElementById("results-meta-tag");
  const readyList = document.getElementById("ready-results-list");
  const boostedList = document.getElementById("boosted-results-list");
  const secTitle = document.getElementById("secondary-column-title");

  if (metaTag) metaTag.textContent = "計算中…";

  const params = new URLSearchParams({
    q: state.query,
    pay: state.pay,
  });
  if (state.ownedIds.length > 0) {
    params.set("cards", state.ownedIds.join(","));
  }

  try {
    const res = await fetch(`/api/calculate?${params.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const scopeText =
      state.ownedIds.length > 0
        ? `按你已選 ${state.ownedIds.length} 張卡`
        : `全港 ${data.totalCards || 73} 張卡比拼`;
    const fxText = data.isOverseas ? " · 已扣外幣手續費" : "";
    const merchantText =
      data.matchedMerchants && data.matchedMerchants.length > 0
        ? `已辨識：${data.matchedMerchants.map((m) => m.name).join("、")} · `
        : "";
    if (metaTag) {
      metaTag.textContent = `${merchantText}${data.categoryLabel} · HK$${data.amount}${fxText} · ${scopeText}`;
    }

    readyList.innerHTML =
      data.ready && data.ready.length > 0
        ? data.ready.map((it, i) => renderResultCard(it, i, "INSTANT")).join("")
        : `<div class="result-plate"><p class="plate-note">未搵到支援所選付款方式嘅免登記卡，請嘗試切換付款方式或重設卡組。</p></div>`;

    const secItems = [];
    if (data.boosted && data.boosted.length > 0) {
      secTitle.textContent = "需登記／額外獎賞條件";
      secItems.push(
        ...data.boosted.map((it, i) => renderResultCard(it, i, "REGISTER"))
      );
    }
    if (data.upgrades && data.upgrades.length > 0) {
      if (secItems.length === 0) {
        secTitle.textContent = "高回贈新卡升級推介";
      }
      secItems.push(
        ...data.upgrades.map((it, i) => renderResultCard(it, i, "UPGRADE"))
      );
    }

    boostedList.innerHTML =
      secItems.length > 0
        ? secItems.slice(0, 4).join("")
        : `<div class="result-plate"><p class="plate-note">左列免登記卡已經係呢個消費場景嘅最高回贈選擇。</p></div>`;
    bindCopyCodeButtons(readyList);
    bindCopyCodeButtons(boostedList);
  } catch (err) {
    if (metaTag) metaTag.textContent = `暫時無法連線試算 (${err.message})`;
  }
}

async function loadDealsAndCards() {
  try {
    const [cardsRes, promosRes] = await Promise.all([
      fetch("/api/cards"),
      fetch("/api/promos"),
    ]);

    if (cardsRes.ok) {
      const cData = await cardsRes.json();
      state.allCards = cData.cards || [];
      const statCards = document.getElementById("hero-stat-cards");
      const statBanks = document.getElementById("hero-stat-banks");
      if (statCards && cData.totalCards) statCards.textContent = String(cData.totalCards);
      if (statBanks && cData.totalBanks) statBanks.textContent = String(cData.totalBanks);
      updateWalletButtonLabel();
      renderWalletPicker();
    }

    if (promosRes.ok) {
      const pData = await promosRes.json();
      const grid = document.getElementById("deals-grid");
      const botUser = pData.botUsername || "hk_rebate_2026_bot";
      const promos = pData.promos || [];

      if (grid) {
        grid.innerHTML = promos
          .map((p) => {
            const exp = p.validUntil ? `至 ${p.validUntil}` : "限時推廣";
            const tgLink = `https://t.me/${encodeURIComponent(botUser)}?start=deal_${encodeURIComponent(p.id)}`;
            const codeBtn = renderCodeCopyButton(p.referralCode, p.cardId || "");
            return `<article class="deal-plate">
              <div>
                <div class="deal-meta-top">
                  <span class="deal-bank-tag">${escapeHtml(p.bankTag)}</span>
                  <span class="deal-expiry">${escapeHtml(exp)}</span>
                </div>
                <h3 class="deal-headline">${escapeHtml(p.headline)}</h3>
                <p class="deal-reward">${escapeHtml(p.rewardSummary)}</p>
                <p class="deal-condition">${escapeHtml(p.conditionSummary)}</p>
                ${codeBtn ? `<div style="margin-bottom: 12px;">${codeBtn}</div>` : ""}
              </div>
              <div class="deal-actions">
                <button type="button" class="btn-ghost deal-try-btn" data-try-query="${escapeHtml(p.sampleQuery)}">
                  試算「${escapeHtml(p.sampleQuery)}」
                </button>
                <a href="${tgLink}" target="_blank" rel="noopener" class="btn-titanium deal-try-btn">
                  Telegram 詳情
                </a>
              </div>
            </article>`;
          })
          .join("");

        bindCopyCodeButtons(grid);
        grid.querySelectorAll("[data-try-query]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const q = btn.getAttribute("data-try-query");
            const input = document.getElementById("spend-query-input");
            if (input && q) {
              input.value = q;
              state.query = q;
              document
                .querySelectorAll("#preset-strip .chip-btn")
                .forEach((b) => b.classList.toggle("active", b.dataset.query === q));
              document
                .getElementById("calculator")
                ?.scrollIntoView({ behavior: "smooth" });
              runCalculation();
            }
          });
        });
      }
    }
  } catch {
    // Non-fatal initial load
  }
}

function initInteractions() {
  const form = document.getElementById("calc-form");
  const input = document.getElementById("spend-query-input");

  form?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (input?.value.trim()) {
      state.query = input.value.trim();
      runCalculation();
    }
  });

  document.querySelectorAll("#preset-strip .chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = btn.getAttribute("data-query");
      if (!q) return;
      state.query = q;
      if (input) input.value = q;
      document
        .querySelectorAll("#preset-strip .chip-btn")
        .forEach((b) => b.classList.toggle("active", b === btn));
      runCalculation();
    });
  });

  document.querySelectorAll("#pay-filter-group .chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pay = btn.getAttribute("data-pay") || "all";
      state.pay = pay;
      document
        .querySelectorAll("#pay-filter-group .chip-btn")
        .forEach((b) => b.classList.toggle("active", b === btn));
      runCalculation();
    });
  });

  const walletToggle = document.getElementById("wallet-toggle-btn");
  const walletDrawer = document.getElementById("wallet-drawer");
  walletToggle?.addEventListener("click", () => {
    const isHidden = walletDrawer.hasAttribute("hidden");
    if (isHidden) {
      walletDrawer.removeAttribute("hidden");
      walletToggle.setAttribute("aria-expanded", "true");
    } else {
      walletDrawer.setAttribute("hidden", "");
      walletToggle.setAttribute("aria-expanded", "false");
    }
  });

  document
    .getElementById("wallet-search-input")
    ?.addEventListener("input", (e) => {
      state.walletFilter = e.target.value || "";
      renderWalletPicker();
    });

  document.getElementById("wallet-clear-btn")?.addEventListener("click", () => {
    state.ownedIds = [];
    saveOwnedIds([]);
    updateWalletButtonLabel();
    renderWalletPicker();
    runCalculation();
  });

  document
    .getElementById("merchant-search-input")
    ?.addEventListener("input", (e) => {
      state.merchantFilter = e.target.value || "";
      renderMerchantsGrid();
    });
}

function renderMerchantTabs() {
  const wrap = document.getElementById("merchant-cat-tabs");
  if (!wrap) return;
  const tabs = [
    { key: "all", label: "全部", count: state.allMerchants.length },
    ...state.merchantCategories,
  ];
  wrap.innerHTML = tabs
    .map(
      (t) => `<button type="button" class="chip-btn ${state.merchantCat === t.key ? "active" : ""}" data-mcat="${escapeHtml(t.key)}">
        ${escapeHtml(t.label)} (${t.count})
      </button>`
    )
    .join("");

  wrap.querySelectorAll("[data-mcat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.merchantCat = btn.getAttribute("data-mcat") || "all";
      renderMerchantTabs();
      renderMerchantsGrid();
    });
  });
}

function renderMerchantsGrid() {
  const grid = document.getElementById("merchants-grid");
  if (!grid) return;
  const q = state.merchantFilter.trim().toLowerCase();
  const filtered = state.allMerchants.filter((m) => {
    if (!q && state.merchantCat !== "all" && m.category !== state.merchantCat) {
      return false;
    }
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      m.categoryLabel.toLowerCase().includes(q) ||
      m.sampleQuery.toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="result-plate"><p class="plate-note">搵唔到相關店舖，可以直接喺上方輸入店名＋金額試算。</p></div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((m) => {
      const fxTag = m.isOverseas ? " · 外幣" : "";
      return `<button type="button" class="merchant-chip-card" data-merchant-query="${escapeHtml(m.sampleQuery)}">
        <span class="merchant-chip-name">${escapeHtml(m.name)}</span>
        <span class="merchant-chip-meta">${escapeHtml(m.categoryLabel)}${fxTag} · $${m.defaultAmount}</span>
      </button>`;
    })
    .join("");

  grid.querySelectorAll("[data-merchant-query]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const qVal = btn.getAttribute("data-merchant-query");
      const input = document.getElementById("spend-query-input");
      if (qVal && input) {
        input.value = qVal;
        state.query = qVal;
        document
          .querySelectorAll("#preset-strip .chip-btn")
          .forEach((b) => b.classList.toggle("active", b.dataset.query === qVal));
        document
          .getElementById("calculator")
          ?.scrollIntoView({ behavior: "smooth" });
        runCalculation();
      }
    });
  });
}

async function loadMerchants() {
  try {
    const res = await fetch("/api/merchants");
    if (!res.ok) return;
    const data = await res.json();
    state.merchantCategories = data.categories || [];
    state.allMerchants = data.merchants || [];
    const tag = document.getElementById("merchants-count-tag");
    if (tag) {
      tag.textContent = `${data.totalMerchants || state.allMerchants.length} 間常用商戶 · ${state.merchantCategories.length} 大分類 · 單撳即計`;
    }
    renderMerchantTabs();
    renderMerchantsGrid();
  } catch {
    // Non-fatal merchant list load
  }
}

initInteractions();
loadDealsAndCards();
loadMerchants();
runCalculation();

