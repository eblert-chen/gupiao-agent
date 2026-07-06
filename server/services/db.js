/**
 * SQLite 数据库初始化与管理
 * 文件位置: data/trades.db
 */
const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', '..', 'data', 'trades.db');

let db;

function getDb() {
  if (db) return db;

  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // 建表
  db.exec(`
    CREATE TABLE IF NOT EXISTS trades (
      id          TEXT PRIMARY KEY,
      strategy_id TEXT NOT NULL,
      symbol      TEXT NOT NULL,
      timeframe   TEXT,
      action      TEXT NOT NULL CHECK(action IN ('buy','sell')),
      price       REAL NOT NULL,
      qty         REAL NOT NULL,
      reason      TEXT DEFAULT '',
      mode        TEXT DEFAULT 'paper',
      pnl         REAL,
      pnl_pct     REAL,
      entry_price REAL,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trade_groups (
      id               TEXT PRIMARY KEY,
      strategy_id      TEXT NOT NULL,
      symbol           TEXT NOT NULL,
      buy_time         TEXT NOT NULL,
      buy_price        REAL NOT NULL,
      sell_time        TEXT NOT NULL,
      sell_price       REAL NOT NULL,
      qty              REAL NOT NULL,
      pnl              REAL NOT NULL,
      pnl_pct          REAL NOT NULL,
      holding_minutes  INTEGER,
      buy_reason       TEXT DEFAULT '',
      sell_reason      TEXT DEFAULT '',
      created_at       TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_trades_strategy ON trades(strategy_id);
    CREATE INDEX IF NOT EXISTS idx_trades_symbol   ON trades(symbol);
    CREATE INDEX IF NOT EXISTS idx_trades_created  ON trades(created_at);
    CREATE INDEX IF NOT EXISTS idx_groups_strategy ON trade_groups(strategy_id);
    CREATE INDEX IF NOT EXISTS idx_groups_symbol   ON trade_groups(symbol);

    -- 新闻知识库
    CREATE TABLE IF NOT EXISTS news_articles (
      id         TEXT PRIMARY KEY,
      title      TEXT NOT NULL,
      url        TEXT,
      source     TEXT,
      tickers    TEXT DEFAULT '[]',
      sentiment  TEXT DEFAULT 'neutral',
      description TEXT DEFAULT '',
      translated_title TEXT DEFAULT '',
      summary TEXT DEFAULT '',
      fetched_at TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS news_fts USING fts5(
      title, translated_title, description, summary,
      content='news_articles', content_rowid='rowid'
    );

    -- FTS 同步触发器 (INSERT)
    CREATE TRIGGER IF NOT EXISTS news_ai AFTER INSERT ON news_articles BEGIN
      INSERT INTO news_fts(rowid, title, translated_title, description, summary)
      VALUES (new.rowid, new.title, new.translated_title, new.description, new.summary);
    END;

    -- FTS 同步触发器 (DELETE) — 包含 summary 字段，避免删除后FTS索引残留
    CREATE TRIGGER IF NOT EXISTS news_ad AFTER DELETE ON news_articles BEGIN
      INSERT INTO news_fts(news_fts, rowid, title, translated_title, description, summary)
      VALUES ('delete', old.rowid, old.title, old.translated_title, old.description, old.summary);
    END;

    CREATE INDEX IF NOT EXISTS idx_news_fetched   ON news_articles(fetched_at);
    CREATE INDEX IF NOT EXISTS idx_news_sentiment ON news_articles(sentiment);
  `);

  // 兼容旧表：添加 summary 列
  try { db.exec("ALTER TABLE news_articles ADD COLUMN summary TEXT DEFAULT ''"); } catch (_) { /* 列已存在 */ }

  // 重建 FTS 索引（增量同步遗漏的旧数据）
  db.exec("INSERT INTO news_fts(news_fts) VALUES('rebuild')");

  console.log('[db] SQLite initialized at', DB_PATH);
  return db;
}

// ── Trade 写入 ──────────────────────────────

function insertTrade(trade) {
  const d = getDb();
  const stmt = d.prepare(`
    INSERT OR REPLACE INTO trades (id, strategy_id, symbol, timeframe, action, price, qty, reason, mode, pnl, pnl_pct, entry_price, created_at)
    VALUES (@id, @strategy_id, @symbol, @timeframe, @action, @price, @qty, @reason, @mode, @pnl, @pnl_pct, @entry_price, @created_at)
  `);
  return stmt.run({
    id: trade.id,
    strategy_id: trade.strategyId || trade.strategy_id,
    symbol: trade.symbol,
    timeframe: trade.timeframe || null,
    action: trade.action,
    price: trade.price,
    qty: trade.qty || 0,
    reason: trade.reason || '',
    mode: trade.mode || 'paper',
    pnl: trade.pnl || null,
    pnl_pct: trade.pnlPct || trade.pnl_pct || null,
    entry_price: trade.entryPrice || trade.entry_price || null,
    created_at: trade.timestamp || trade.created_at || new Date().toISOString(),
  });
}

function insertTradeGroup(group) {
  const d = getDb();
  const stmt = d.prepare(`
    INSERT OR REPLACE INTO trade_groups (id, strategy_id, symbol, buy_time, buy_price, sell_time, sell_price, qty, pnl, pnl_pct, holding_minutes, buy_reason, sell_reason, created_at)
    VALUES (@id, @strategy_id, @symbol, @buy_time, @buy_price, @sell_time, @sell_price, @qty, @pnl, @pnl_pct, @holding_minutes, @buy_reason, @sell_reason, @created_at)
  `);
  return stmt.run({
    id: group.id,
    strategy_id: group.strategy_id,
    symbol: group.symbol,
    buy_time: group.buy_time,
    buy_price: group.buy_price,
    sell_time: group.sell_time,
    sell_price: group.sell_price,
    qty: group.qty,
    pnl: group.pnl,
    pnl_pct: group.pnl_pct,
    holding_minutes: group.holding_minutes || null,
    buy_reason: group.buy_reason || '',
    sell_reason: group.sell_reason || '',
    created_at: group.created_at || new Date().toISOString(),
  });
}

// ── Query ───────────────────────────────────

function getTrades({ strategy, symbol, limit = 50, offset = 0 } = {}) {
  const d = getDb();
  let sql = 'SELECT * FROM trades WHERE 1=1';
  const params = {};

  if (strategy) { sql += ' AND strategy_id = @strategy'; params.strategy = strategy; }
  if (symbol)   { sql += ' AND symbol = @symbol'; params.symbol = symbol; }

  const countSql = sql.replace('SELECT *', 'SELECT COUNT(*) as total');
  const total = d.prepare(countSql).get(params).total;

  sql += ' ORDER BY created_at DESC LIMIT @limit OFFSET @offset';
  params.limit = limit;
  params.offset = offset;

  const trades = d.prepare(sql).all(params);
  return { trades, total, limit, offset };
}

function getTradeGroups({ strategy, symbol, limit = 50, offset = 0 } = {}) {
  const d = getDb();
  let sql = 'SELECT * FROM trade_groups WHERE 1=1';
  const params = {};

  if (strategy) { sql += ' AND strategy_id = @strategy'; params.strategy = strategy; }
  if (symbol)   { sql += ' AND symbol = @symbol'; params.symbol = symbol; }

  const countSql = sql.replace('SELECT *', 'SELECT COUNT(*) as total');
  const total = d.prepare(countSql).get(params).total;

  sql += ' ORDER BY created_at DESC LIMIT @limit OFFSET @offset';
  params.limit = limit;
  params.offset = offset;

  const groups = d.prepare(sql).all(params);
  return { groups, total, limit, offset };
}

function getStats({ strategy, symbol } = {}) {
  const d = getDb();
  // 用 WHERE 1=1 前缀确保筛选拼接健壮
  let tradeSql = "SELECT COUNT(*) as total_trades, SUM(CASE WHEN action='sell' AND pnl > 0 THEN 1 ELSE 0 END) as wins, SUM(CASE WHEN action='sell' AND pnl <= 0 THEN 1 ELSE 0 END) as losses, SUM(pnl) as total_pnl FROM trades WHERE action='sell'";
  let groupSql = 'SELECT COUNT(*) as total_groups, SUM(CASE WHEN pnl > 0 THEN 1 ELSE 0 END) as wins, SUM(CASE WHEN pnl <= 0 THEN 1 ELSE 0 END) as losses, SUM(pnl) as total_pnl, AVG(pnl) as avg_pnl, AVG(pnl_pct) as avg_pnl_pct, AVG(holding_minutes) as avg_holding FROM trade_groups WHERE 1=1';

  const params = {};
  if (strategy) {
    tradeSql += ' AND strategy_id = @strategy';
    groupSql += ' AND strategy_id = @strategy';
    params.strategy = strategy;
  }
  if (symbol) {
    tradeSql += ' AND symbol = @symbol';
    groupSql += ' AND symbol = @symbol';
    params.symbol = symbol;
  }

  const tradeStats = d.prepare(tradeSql).get(params);
  const groupStats = d.prepare(groupSql).get(params);

  const totalTrades = tradeStats.total_trades || 0;
  const wins = groupStats.wins || 0;
  const losses = groupStats.losses || 0;

  return {
    totalTrades,
    totalGroups: groupStats.total_groups || 0,
    wins,
    losses,
    winRate: totalTrades > 0 ? ((wins / (wins + losses)) * 100) : 0,
    totalPnl: groupStats.total_pnl || 0,
    avgPnl: groupStats.avg_pnl || 0,
    avgPnlPct: groupStats.avg_pnl_pct || 0,
    avgHoldingMinutes: Math.round(groupStats.avg_holding || 0),
  };
}

function clearTrades({ before } = {}) {
  const d = getDb();
  if (before) {
    // 只删除指定时间之前的记录
    d.prepare('DELETE FROM trades WHERE created_at < @before').run({ before });
    d.prepare('DELETE FROM trade_groups WHERE created_at < @before').run({ before });
    return { cleared: true, before };
  }
  d.exec('DELETE FROM trades; DELETE FROM trade_groups;');
  return { cleared: true };
}

module.exports = { getDb, insertTrade, insertTradeGroup, getTrades, getTradeGroups, getStats, clearTrades };
