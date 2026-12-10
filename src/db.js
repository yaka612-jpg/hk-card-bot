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
        url TEXT NOT NULL,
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
    `);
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

  setReferralLink(cardId, url, welcomeOffer = null) {
    this.db
      .prepare(`
        INSERT INTO referral_links (card_id, url, welcome_offer, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(card_id)
        DO UPDATE SET
          url = excluded.url,
          welcome_offer = COALESCE(excluded.welcome_offer, referral_links.welcome_offer),
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(cardId, url, welcomeOffer);
  }

  getReferralLink(cardId) {
    return (
      this.db
        .prepare(`SELECT card_id, url, welcome_offer, updated_at FROM referral_links WHERE card_id = ?`)
        .get(cardId) || null
    );
  }

  getAllReferralLinks() {
    return this.db
      .prepare(`SELECT card_id, url, welcome_offer, updated_at FROM referral_links ORDER BY updated_at DESC`)
      .all();
  }

  logReferralClick({ userId, cardId, source = "unknown" }) {
    this.db
      .prepare(`INSERT INTO referral_clicks (user_id, card_id, source) VALUES (?, ?, ?)`)
      .run(String(userId || "anon"), cardId, source);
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

    return {
      totalUsers,
      totalQueries,
      totalClicks,
      clicksToday,
      clicksLast7d,
      topCards,
    };
  }

  close() {
    this.db.close();
  }
}
