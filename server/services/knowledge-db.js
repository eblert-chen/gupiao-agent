/**
 * 知识库数据库操作
 * 新闻存储 + FTS5 全文检索
 */
const { getDb } = require('./db');

// ── 批量写入 ────────────────────────────────

function insertArticles(articles) {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO news_articles (id, title, url, source, tickers, sentiment, description, translated_title, fetched_at)
    VALUES (@id, @title, @url, @source, @tickers, @sentiment, @description, @translated_title, @fetched_at)
  `);

  const insertMany = db.transaction((items) => {
    let count = 0;
    for (const a of items) {
      const result = stmt.run({
        id: a.id,
        title: a.title || '',
        url: a.url || '',
        source: a.source || '',
        tickers: JSON.stringify(a.ticker || []),
        sentiment: a.sentiment || 'neutral',
        description: (a.description || '').slice(0, 500),
        translated_title: a.translatedTitle || a.translated_title || '',
        fetched_at: a.fetchedAt || a.fetched_at || new Date().toISOString(),
      });
      if (result.changes > 0) count++;
    }
    return count;
  });

  return insertMany(articles);
}

// ── 全文检索 ────────────────────────────────

function searchNews({ q, ticker: _tkr, sentiment, source, from, to, limit = 20, offset = 0 } = {}) {
  let ticker = _tkr; // 允许后面被自动识别覆盖
  const db = getDb();
  let sql, params = {};

  if (q && q.trim()) {
    // 智能识别：如果查询包含股票代码，自动加 ticker 过滤
    if (!ticker) {
      const tm = q.trim().match(/(?:^|[^A-Z])([A-Z]{1,5})(?:$|[^A-Z])/g);
      if (tm) ticker = tm[0].replace(/[^A-Z]/g, '');
    }
    // FTS5 搜索 — 转小写以匹配 FTS5 的 unicode61 tokenizer
    sql = `SELECT a.*, rank FROM news_fts f JOIN news_articles a ON f.rowid = a.rowid WHERE news_fts MATCH @query`;
    params.query = q.trim().toLowerCase().split(/\s+/).join(' AND ');
  } else {
    sql = 'SELECT a.*, NULL as rank FROM news_articles a WHERE 1=1';
  }

  if (ticker)    { sql += ' AND a.tickers LIKE @ticker'; params.ticker = '%"' + ticker + '"%'; }
  if (sentiment) { sql += ' AND a.sentiment = @sentiment'; params.sentiment = sentiment; }
  if (source)    { sql += ' AND a.source = @source'; params.source = source; }
  if (from)      { sql += ' AND a.fetched_at >= @from'; params.from = from; }
  if (to)        { sql += ' AND a.fetched_at <= @to'; params.to = to; }

  // 计数
  const countSql = sql.replace(/SELECT a\.\*.*?FROM/, 'SELECT COUNT(*) as total FROM');
  const { total } = db.prepare(countSql).get(params) || { total: 0 };

  sql += ' ORDER BY a.fetched_at DESC LIMIT @limit OFFSET @offset';
  params.limit = limit;
  params.offset = offset;

  const rows = db.prepare(sql).all(params);

  // FTS5 降级：如果没结果，用 ticker 过滤或 LIKE 搜索
  if (rows.length === 0 && q && q.trim()) {
    let likeSql, likeParams = {};
    
    if (ticker) {
      // 有 ticker：直接按 ticker 查，不需要文本匹配
      likeSql = 'SELECT a.*, NULL as rank FROM news_articles a WHERE a.tickers LIKE @ticker';
      likeParams.ticker = '%"' + ticker + '"%';
    } else {
      // 无 ticker：按分词 LIKE 搜索
      const words = q.trim().split(/\s+/).filter(w => w.length > 0);
      const likeParts = words.map((w, i) => '(a.title LIKE @w' + i + ' OR a.translated_title LIKE @w' + i + ' OR a.description LIKE @w' + i + ' OR a.tickers LIKE @w' + i + ')');
      likeSql = 'SELECT a.*, NULL as rank FROM news_articles a WHERE (' + likeParts.join(' OR ') + ')';
      words.forEach((w, i) => { likeParams['w' + i] = '%' + w.replace(/[%_]/g, '') + '%'; });
    }
    if (sentiment) { likeSql += ' AND a.sentiment = @sentiment'; likeParams.sentiment = sentiment; }
    if (source)    { likeSql += ' AND a.source = @source'; likeParams.source = source; }
    if (from)      { likeSql += ' AND a.fetched_at >= @from'; likeParams.from = from; }
    if (to)        { likeSql += ' AND a.fetched_at <= @to'; likeParams.to = to; }
    const likeTotal = db.prepare(likeSql.replace(/SELECT a\.\*.*?FROM/, 'SELECT COUNT(*) as total FROM')).get(likeParams);
    const likeRows = db.prepare(likeSql + ' ORDER BY a.fetched_at DESC LIMIT @limit OFFSET @offset').all({ ...likeParams, limit, offset });

    // 还是 0？最后兜底：检测查询中的已知公司名/关键词
    if ((likeTotal?.total || 0) === 0) {
      const hints = ['苹果','特斯拉','英伟达','Nvidia','微软','Microsoft','亚马逊','Amazon','谷歌','Google','Oracle','甲骨文','字节',
                     'NVDA','AAPL','TSLA','MSFT','AMZN','GOOGL','ORCL'];
      const found = hints.filter(h => q.includes(h));
      if (found.length > 0) {
        const hintParts = found.map((h, i) => '(a.title LIKE @h' + i + ' OR a.translated_title LIKE @h' + i + ' OR a.tickers LIKE @h' + i + ')');
        let hintSql = 'SELECT a.*, NULL as rank FROM news_articles a WHERE (' + hintParts.join(' OR ') + ')';
        let hintParams = {};
        found.forEach((h, i) => { hintParams['h' + i] = '%' + h + '%'; });
        const hintTotal = db.prepare(hintSql.replace(/SELECT a\.\*.*?FROM/, 'SELECT COUNT(*) as total FROM')).get(hintParams);
        const hintRows = db.prepare(hintSql + ' ORDER BY a.fetched_at DESC LIMIT @limit OFFSET @offset').all({ ...hintParams, limit, offset });
        return {
          articles: hintRows.map(r => ({ ...r, tickers: JSON.parse(r.tickers || '[]') })),
          total: hintTotal?.total || 0, limit, offset,
        };
      }
    }

    return {
      articles: likeRows.map(r => ({ ...r, tickers: JSON.parse(r.tickers || '[]') })),
      total: likeTotal?.total || 0, limit, offset,
    };
  }

  return {
    articles: rows.map(r => ({ ...r, tickers: JSON.parse(r.tickers || '[]') })),
    total, limit, offset,
  };
}

// ── 聚合统计 ────────────────────────────────

function getStats() {
  const db = getDb();

  const total = db.prepare('SELECT COUNT(*) as c FROM news_articles').get().c;

  // 按标的分布
  const tickerRows = [
    'AAPL','TSLA','NVDA','MSFT','AMZN','GOOGL','ORCL'
  ].map(t => {
    const r = db.prepare("SELECT COUNT(*) as c FROM news_articles WHERE tickers LIKE '%' || @t || '%'").get({ t: t });
    return { ticker: t, count: r.c };
  }).sort((a, b) => b.count - a.count);

  // 按情绪分布
  const sentiments = ['positive', 'negative', 'neutral'].map(s => {
    const r = db.prepare('SELECT COUNT(*) as c FROM news_articles WHERE sentiment = @s').get({ s });
    return { sentiment: s, count: r.c };
  });

  // 按来源分布
  const sources = db.prepare('SELECT source, COUNT(*) as count FROM news_articles GROUP BY source ORDER BY count DESC').all();

  // 时间范围
  const range = db.prepare('SELECT MIN(fetched_at) as earliest, MAX(fetched_at) as latest FROM news_articles').get();

  return { total, tickers: tickerRows, sentiments, sources, range };
}

// ── 时间线 ──────────────────────────────────

function getTimeline({ ticker, days = 7 } = {}) {
  const db = getDb();
  let sql = "SELECT DATE(fetched_at) as day, COUNT(*) as count, sentiment FROM news_articles WHERE fetched_at >= DATE('now', @days)";
  const params = { days: '-' + days + ' days' };

  if (ticker) {
    sql += " AND tickers LIKE '%' || @ticker || '%'";
    params.ticker = ticker;
  }

  sql += ' GROUP BY day, sentiment ORDER BY day DESC';
  return db.prepare(sql).all(params);
}

module.exports = { insertArticles, searchNews, getStats, getTimeline };
