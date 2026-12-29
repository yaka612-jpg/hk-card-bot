import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export class BotDatabase {
  constructor(dbPath = path.resolve(process.cwd(), "data/bot.sqlite")) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.init();
  }

  init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        user_id TEXT PRIMARY KEY,
        preference TEXT DEFAULT 'cashback',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS user_cards (
        user_id TEXT NOT NULL,
        card_id TEXT NOT NULL,
        added_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, card_id)
      );

      CREATE TABLE IF NOT EXISTS user_card_settings (
        user_id TEXT NOT NULL,
        card_id TEXT NOT NULL,
        bonus_key TEXT NOT NULL,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, card_id)
      );

      CREATE TABLE IF NOT EXISTS user_payment_methods (
        user_id TEXT NOT NULL,
        method_key TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, method_key)
      );

      CREATE TABLE IF NOT EXISTS user_card_carry (
        user_id TEXT NOT NULL,
        card_id TEXT NOT NULL,
        in_phone INTEGER NOT NULL DEFAULT 0,
        carry_physical INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, card_id)
      );

      CREATE TABLE IF NOT EXISTS spend_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        raw_text TEXT NOT NULL,
        category TEXT NOT NULL,
        amount REAL NOT NULL,
        is_overseas INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS referral_links (
        card_id TEXT PRIMARY KEY,
        url TEXT NOT NULL DEFAULT '',
        referral_code TEXT,
        welcome_offer TEXT,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS referral_clicks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        card_id TEXT NOT NULL,
        source TEXT DEFAULT 'unknown',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS bot_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS promo_items (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'pending',
        source TEXT,
        source_url TEXT,
        headline TEXT NOT NULL,
        bank_tag TEXT,
        card_id TEXT,
        card_name TEXT,
        category TEXT,
        sample_query TEXT,
        reward_summary TEXT NOT NULL,
        condition_summary TEXT NOT NULL,
        valid_until TEXT,
        hook_line TEXT,
        score INTEGER DEFAULT 0,
        notified_admin INTEGER DEFAULT 0,
        channel_message_id TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        published_at TEXT
      );

      CREATE TABLE IF NOT EXISTS promo_traffic_clicks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        promo_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        source TEXT DEFAULT 'deeplink',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const refCols = this.db.prepare(`PRAGMA table_info(referral_links)`).all();
    if (!refCols.some((c) => c.name === "referral_code")) {
      this.db.exec(`ALTER TABLE referral_links ADD COLUMN referral_code TEXT;`);
    }
  }

  ensureUser(userId) {
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO users (user_id) VALUES (?)`
    );
    stmt.run(userId);
  }

  getUserCardIds(userId) {
    this.ensureUser(userId);
    const stmt = this.db.prepare(
      `SELECT card_id FROM user_cards WHERE user_id = ? ORDER BY added_at ASC`
    );
    return stmt.all(userId).map((row) => row.card_id);
  }

  addUserCard(userId, cardId) {
    this.ensureUser(userId);
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO user_cards (user_id, card_id) VALUES (?, ?)`
    );
    const result = stmt.run(userId, cardId);
    return result.changes > 0;
  }

  removeUserCard(userId, cardId) {
    const stmt = this.db.prepare(
      `DELETE FROM user_cards WHERE user_id = ? AND card_id = ?`
    );
    const result = stmt.run(userId, cardId);
    this.db
      .prepare(`DELETE FROM user_card_settings WHERE user_id = ? AND card_id = ?`)
      .run(userId, cardId);
    this.db
      .prepare(`DELETE FROM user_card_carry WHERE user_id = ? AND card_id = ?`)
      .run(userId, cardId);
    return result.changes > 0;
  }

  clearUserCards(userId) {
    this.db.prepare(`DELETE FROM user_cards WHERE user_id = ?`).run(userId);
    this.db
      .prepare(`DELETE FROM user_card_settings WHERE user_id = ?`)
      .run(userId);
    this.db
      .prepare(`DELETE FROM user_card_carry WHERE user_id = ?`)
      .run(userId);
  }

  getUserCardCarryMap(userId) {
    this.ensureUser(userId);
    const rows = this.db
      .prepare(`SELECT card_id, in_phone, carry_physical FROM user_card_carry WHERE user_id = ?`)
      .all(userId);
    const map = {};
    for (const r of rows) {
      map[r.card_id] = {
        inPhone: r.in_phone === 1,
        carryPhysical: r.carry_physical === 1,
      };
    }
    return map;
  }

  setUserCardCarry(userId, cardId, { inPhone, carryPhysical }) {
    this.ensureUser(userId);
    const current = this.getUserCardCarryMap(userId)[cardId] || {
      inPhone: false,
      carryPhysical: false,
    };
    const nextInPhone = inPhone !== undefined ? Boolean(inPhone) : current.inPhone;
    const nextCarry =
      carryPhysical !== undefined ? Boolean(carryPhysical) : current.carryPhysical;
    this.db
      .prepare(`
        INSERT INTO user_card_carry (user_id, card_id, in_phone, carry_physical, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id, card_id)
        DO UPDATE SET in_phone = excluded.in_phone, carry_physical = excluded.carry_physical, updated_at = CURRENT_TIMESTAMP
      `)
      .run(userId, cardId, nextInPhone ? 1 : 0, nextCarry ? 1 : 0);
    return { inPhone: nextInPhone, carryPhysical: nextCarry };
  }

  toggleUserCardCarry(userId, cardId, field) {
    const current = this.getUserCardCarryMap(userId)[cardId] || {
      inPhone: false,
      carryPhysical: false,
    };
    if (field === "in_phone") {
      return this.setUserCardCarry(userId, cardId, { inPhone: !current.inPhone });
    }
    return this.setUserCardCarry(userId, cardId, {
      carryPhysical: !current.carryPhysical,
    });
  }

  setCardBonus(userId, cardId, bonusKey) {
    this.ensureUser(userId);
    const stmt = this.db.prepare(`
      INSERT INTO user_card_settings (user_id, card_id, bonus_key, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, card_id)
      DO UPDATE SET bonus_key = excluded.bonus_key, updated_at = CURRENT_TIMESTAMP
    `);
    stmt.run(userId, cardId, bonusKey);
  }

  getUserCardBonuses(userId) {
    const stmt = this.db.prepare(
      `SELECT card_id, bonus_key FROM user_card_settings WHERE user_id = ?`
    );
    const rows = stmt.all(userId);
    const map = {};
    for (const r of rows) {
      map[r.card_id] = r.bonus_key;
    }
    return map;
  }

  getUserPaymentMethods(userId, allKeys = []) {
    this.ensureUser(userId);
    const rows = this.db
      .prepare(`SELECT method_key, enabled FROM user_payment_methods WHERE user_id = ?`)
      .all(userId);
    if (rows.length === 0) {
      return { configured: false, methods: [...allKeys] };
    }
    const methods = rows.filter((r) => r.enabled === 1).map((r) => r.method_key);
    return { configured: true, methods };
  }

  setUserPaymentMethods(userId, enabledKeys, allKeys = []) {
    this.ensureUser(userId);
    const enabledSet = new Set(enabledKeys);
    const keysToWrite = allKeys.length > 0 ? allKeys : [...enabledSet];
    const stmt = this.db.prepare(`
      INSERT INTO user_payment_methods (user_id, method_key, enabled, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, method_key)
      DO UPDATE SET enabled = excluded.enabled, updated_at = CURRENT_TIMESTAMP
    `);
    for (const key of keysToWrite) {
      stmt.run(userId, key, enabledSet.has(key) ? 1 : 0);
    }
    return { configured: true, methods: keysToWrite.filter((k) => enabledSet.has(k)) };
  }

  toggleUserPaymentMethod(userId, methodKey, allKeys = []) {
    const current = this.getUserPaymentMethods(userId, allKeys);
    const nextSet = new Set(current.methods);
    let enabled;
    if (nextSet.has(methodKey)) {
      nextSet.delete(methodKey);
      enabled = false;
    } else {
      nextSet.add(methodKey);
      enabled = true;
    }
    const updated = this.setUserPaymentMethods(userId, [...nextSet], allKeys);
    return { enabled, ...updated };
  }

  resetUserPaymentMethods(userId) {
    this.db.prepare(`DELETE FROM user_payment_methods WHERE user_id = ?`).run(userId);
  }

  logSpend(userId, { rawText, category, amount, isOverseas }) {
    this.ensureUser(userId);
    const stmt = this.db.prepare(
      `INSERT INTO spend_logs (user_id, raw_text, category, amount, is_overseas) VALUES (?, ?, ?, ?, ?)`
    );
    stmt.run(userId, rawText, category, amount, isOverseas ? 1 : 0);
  }

  getTopSpendCategories(userId, limit = 3) {
    const stmt = this.db.prepare(`
      SELECT category, COUNT(*) as cnt, SUM(amount) as total_amount
      FROM spend_logs
      WHERE user_id = ?
      GROUP BY category
      ORDER BY total_amount DESC, cnt DESC
      LIMIT ?
    `);
    return stmt.all(userId, limit);
  }

  setReferralLink(cardId, url = "", welcomeOffer = null, referralCode = null) {
    const cleanUrl = String(url || "").trim();
    const cleanCode = referralCode ? String(referralCode).trim() : null;
    const cleanOffer = welcomeOffer ? String(welcomeOffer).trim() : null;
    this.db
      .prepare(`
        INSERT INTO referral_links (card_id, url, referral_code, welcome_offer, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(card_id)
        DO UPDATE SET
          url = CASE WHEN excluded.url != '' THEN excluded.url ELSE referral_links.url END,
          referral_code = COALESCE(excluded.referral_code, referral_links.referral_code),
          welcome_offer = COALESCE(excluded.welcome_offer, referral_links.welcome_offer),
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(cardId, cleanUrl, cleanCode, cleanOffer);
  }

  deleteReferralLink(cardId) {
    const res = this.db
      .prepare(`DELETE FROM referral_links WHERE card_id = ?`)
      .run(cardId);
    return res.changes > 0;
  }

  getReferralLink(cardId) {
    return (
      this.db
        .prepare(
          `SELECT card_id, url, referral_code, welcome_offer, updated_at FROM referral_links WHERE card_id = ?`
        )
        .get(cardId) || null
    );
  }

  getAllReferralLinks() {
    return this.db
      .prepare(
        `SELECT card_id, url, referral_code, welcome_offer, updated_at FROM referral_links ORDER BY updated_at DESC`
      )
      .all();
  }

  logReferralClick({ userId, cardId, source = "unknown" }) {
    this.db
      .prepare(`INSERT INTO referral_clicks (user_id, card_id, source) VALUES (?, ?, ?)`)
      .run(String(userId || "anon"), cardId, source);
  }

  getSetting(key) {
    const row = this.db
      .prepare(`SELECT value FROM bot_settings WHERE key = ?`)
      .get(key);
    return row ? row.value : null;
  }

  setSetting(key, value) {
    this.db
      .prepare(`
        INSERT INTO bot_settings (key, value, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key)
        DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
      `)
      .run(key, String(value ?? ""));
  }

  _mapPromoRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      status: r.status,
      source: r.source || "優惠雷達",
      sourceUrl: r.source_url || "",
      headline: r.headline,
      bankTag: r.bank_tag || "信用卡精選",
      cardId: r.card_id || null,
      cardName: r.card_name || r.bank_tag || "信用卡精選",
      category: r.category || "local_retail",
      sampleQuery: r.sample_query || "日常簽賬 $1000",
      rewardSummary: r.reward_summary,
      conditionSummary: r.condition_summary,
      validUntil: r.valid_until || null,
      hookLine: r.hook_line || `🔥 ${r.headline}`,
      score: Number(r.score || 0),
      notifiedAdmin: r.notified_admin === 1,
      channelMessageId: r.channel_message_id || null,
      createdAt: r.created_at,
      publishedAt: r.published_at || null,
    };
  }

  insertScannedPromo(promo, initialStatus = "pending") {
    const publishedAt =
      initialStatus === "published"
        ? promo.publishedAt || new Date().toISOString()
        : null;
    const res = this.db
      .prepare(`
        INSERT OR IGNORE INTO promo_items (
          id, status, source, source_url, headline, bank_tag, card_id, card_name,
          category, sample_query, reward_summary, condition_summary, valid_until,
          hook_line, score, notified_admin, published_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        promo.id,
        initialStatus,
        promo.source || "優惠雷達",
        promo.sourceUrl || "",
        promo.headline,
        promo.bankTag || "信用卡精選",
        promo.cardId || null,
        promo.cardName || promo.bankTag || "信用卡精選",
        promo.category || "local_retail",
        promo.sampleQuery || "日常簽賬 $1000",
        promo.rewardSummary,
        promo.conditionSummary,
        promo.validUntil || null,
        promo.hookLine || `🔥 ${promo.headline}`,
        Number(promo.score || 0),
        initialStatus === "published" ? 1 : 0,
        publishedAt
      );
    return res.changes > 0;
  }

  getPromoById(id) {
    const row = this.db
      .prepare(`SELECT * FROM promo_items WHERE id = ?`)
      .get(id);
    return this._mapPromoRow(row);
  }

  getUnnotifiedPendingPromos(todayHkt, limit = 5) {
    const rows = this.db
      .prepare(`
        SELECT * FROM promo_items
        WHERE status = 'pending'
          AND notified_admin = 0
          AND (valid_until IS NULL OR valid_until >= ?)
        ORDER BY score DESC, created_at DESC
        LIMIT ?
      `)
      .all(todayHkt, limit);
    return rows.map((r) => this._mapPromoRow(r));
  }

  getPendingPromos(todayHkt, limit = 5) {
    const rows = this.db
      .prepare(`
        SELECT * FROM promo_items
        WHERE status = 'pending'
          AND (valid_until IS NULL OR valid_until >= ?)
        ORDER BY score DESC, created_at DESC
        LIMIT ?
      `)
      .all(todayHkt, limit);
    return rows.map((r) => this._mapPromoRow(r));
  }

  markPromoNotified(id) {
    this.db
      .prepare(`UPDATE promo_items SET notified_admin = 1 WHERE id = ?`)
      .run(id);
  }

  updatePromoStatus(id, status, channelMessageId = null) {
    if (status === "published") {
      this.db
        .prepare(`
          UPDATE promo_items
          SET status = 'published',
              notified_admin = 1,
              published_at = COALESCE(published_at, CURRENT_TIMESTAMP),
              channel_message_id = COALESCE(?, channel_message_id)
          WHERE id = ?
        `)
        .run(channelMessageId ? String(channelMessageId) : null, id);
    } else {
      this.db
        .prepare(`
          UPDATE promo_items
          SET status = ?, notified_admin = 1
          WHERE id = ?
        `)
        .run(status, id);
    }
    return this.getPromoById(id);
  }

  getPublishedPromos(todayHkt, limit = 5) {
    const rows = this.db
      .prepare(`
        SELECT * FROM promo_items
        WHERE status = 'published'
          AND (valid_until IS NULL OR valid_until >= ?)
        ORDER BY published_at DESC, score DESC
        LIMIT ?
      `)
      .all(todayHkt, limit);
    return rows.map((r) => this._mapPromoRow(r));
  }

  seedPublishedPromos(promos = [], todayHkt = "2000-01-01") {
    let seeded = 0;
    const upsertStmt = this.db.prepare(`
      INSERT INTO promo_items (
        id, status, source, source_url, headline, bank_tag, card_id, card_name,
        category, sample_query, reward_summary, condition_summary, valid_until,
        hook_line, score, notified_admin, published_at
      ) VALUES (?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = CASE WHEN promo_items.status = 'skipped' THEN 'skipped' ELSE 'published' END,
        headline = excluded.headline,
        bank_tag = excluded.bank_tag,
        card_id = excluded.card_id,
        card_name = excluded.card_name,
        category = excluded.category,
        sample_query = excluded.sample_query,
        reward_summary = excluded.reward_summary,
        condition_summary = excluded.condition_summary,
        valid_until = excluded.valid_until,
        hook_line = excluded.hook_line,
        score = excluded.score,
        notified_admin = 1,
        published_at = COALESCE(promo_items.published_at, excluded.published_at)
    `);

    for (const p of promos) {
      if (!p?.id || !p?.headline) continue;
      if (p.validUntil && p.validUntil < todayHkt) continue;
      const pubAt = p.publishedAt || new Date().toISOString();
      const res = upsertStmt.run(
        p.id,
        p.source || "優惠雷達",
        p.sourceUrl || "",
        p.headline,
        p.bankTag || "信用卡精選",
        p.cardId || null,
        p.cardName || p.bankTag || "信用卡精選",
        p.category || "local_retail",
        p.sampleQuery || "日常簽賬 $1000",
        p.rewardSummary,
        p.conditionSummary,
        p.validUntil || null,
        p.hookLine || `🔥 ${p.headline}`,
        Number(p.score || 0),
        pubAt
      );
      if (res.changes > 0) seeded += 1;
    }
    return seeded;
  }

  logPromoTrafficClick({ promoId, userId, source = "deeplink" }) {
    this.ensureUser(String(userId || "anon"));
    this.db
      .prepare(`
        INSERT INTO promo_traffic_clicks (promo_id, user_id, source)
        VALUES (?, ?, ?)
      `)
      .run(promoId, String(userId || "anon"), source);
  }

  getClickStats(limit = 10) {
    const totalUsers = this.db.prepare(`SELECT COUNT(*) as c FROM users`).get().c;
    const totalQueries = this.db.prepare(`SELECT COUNT(*) as c FROM spend_logs`).get().c;
    const totalClicks = this.db.prepare(`SELECT COUNT(*) as c FROM referral_clicks`).get().c;
    const clicksToday = this.db
      .prepare(
        `SELECT COUNT(*) as c FROM referral_clicks WHERE date(created_at, '+8 hours') = date('now', '+8 hours')`
      )
      .get().c;
    const clicksLast7d = this.db
      .prepare(
        `SELECT COUNT(*) as c FROM referral_clicks WHERE datetime(created_at) >= datetime('now', '-7 days')`
      )
      .get().c;
    const topCards = this.db
      .prepare(`
        SELECT card_id, COUNT(*) as clicks
        FROM referral_clicks
        GROUP BY card_id
        ORDER BY clicks DESC
        LIMIT ?
      `)
      .all(limit);

    const publishedPromosCount = this.db
      .prepare(`SELECT COUNT(*) as c FROM promo_items WHERE status = 'published'`)
      .get().c;
    const pendingPromosCount = this.db
      .prepare(`SELECT COUNT(*) as c FROM promo_items WHERE status = 'pending'`)
      .get().c;
    const totalPromoTrafficClicks = this.db
      .prepare(`SELECT COUNT(*) as c FROM promo_traffic_clicks`)
      .get().c;
    const promoClicksToday = this.db
      .prepare(
        `SELECT COUNT(*) as c FROM promo_traffic_clicks WHERE date(created_at, '+8 hours') = date('now', '+8 hours')`
      )
      .get().c;
    const topPromos = this.db
      .prepare(`
        SELECT t.promo_id, p.headline, COUNT(*) as clicks
        FROM promo_traffic_clicks t
        LEFT JOIN promo_items p ON p.id = t.promo_id
        GROUP BY t.promo_id
        ORDER BY clicks DESC
        LIMIT 5
      `)
      .all();

    return {
      totalUsers,
      totalQueries,
      totalClicks,
      clicksToday,
      clicksLast7d,
      topCards,
      publishedPromosCount,
      pendingPromosCount,
      totalPromoTrafficClicks,
      promoClicksToday,
      topPromos,
    };
  }

  close() {
    this.db.close();
  }
}
