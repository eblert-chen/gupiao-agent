/**
 * 新闻 API 路由
 * GET  /api/v1/news        — 获取缓存的新闻列表（最多 50 条）
 * POST /api/v1/news/fetch  — 手动触发新闻抓取
 *
 * 自动每 5 分钟从 CNBC / MarketWatch / GDELT 拉取最新新闻
 */
const express = require('express');
const router = express.Router();
const { fetchLatestNews, batchFetchNews, getCachedNews } = require('../scrapers/news');
const { onNewsUpdate } = require('../scrapers/news');

// ── 自动定时抓取（每 5 分钟）─────────────────
const FETCH_INTERVAL_MS = 5 * 60 * 1000;

let intervalHandle;
function startAutoFetch() {
  if (intervalHandle) return;
  console.log(`[news] Auto-fetch every ${FETCH_INTERVAL_MS / 60000} min`);
  intervalHandle = setInterval(async () => {
    try {
      await fetchLatestNews();
    } catch (err) {
      console.error('[news] Auto-fetch error:', err.message);
    }
  }, FETCH_INTERVAL_MS);
}

// 模块加载后延迟 10 秒启动自动抓取（等待服务器就绪）
setTimeout(startAutoFetch, 10000);

// ── 路由 ─────────────────────────────────────

// 获取缓存新闻（最多 50 条）— 如果缓存为空，从知识库加载
router.get('/', (req, res) => {
  try {
    let data = getCachedNews();
    // 缓存为空时从 SQLite 知识库补
    if (data.count === 0) {
      try {
        const { searchNews } = require('../services/knowledge-db');
        const kb = searchNews({ limit: 50 });
        if (kb.total > 0) {
          data = {
            updatedAt: kb.articles[0]?.fetched_at || new Date().toISOString(),
            count: kb.articles.length,
            items: kb.articles.map(a => ({
              id: a.id, title: a.title, url: a.url, source: a.source,
              ticker: a.tickers || [], sentiment: a.sentiment, time: a.fetched_at,
              translatedTitle: a.translated_title || '', description: a.description || '',
            })),
          };
        }
      } catch (_) {}
    }
    const result = {
      updatedAt: data.updatedAt,
      count: Math.min(data.count, 50),
      items: data.items.slice(0, 50),
    };
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 手动触发抓取
router.post('/fetch', async (req, res) => {
  try {
    const data = await fetchLatestNews();
    // WS 广播已由 fetchLatestNews 回调自动处理
    res.json({ success: true, data: { count: data.length, items: data } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 手动触发批量抓取（逐标的，多轮，获取更多历史新闻）
router.post('/batch-fetch', async (req, res) => {
  try {
    const result = await batchFetchNews();
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/v1/news/receive — 接收外部爬虫推送的新闻
router.post('/receive', async (req, res) => {
  try {
    const items = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'Expected JSON array of news items' });
    }

    // 归一化字段
    const normalized = items.map(raw => ({
      title: raw.title || '',
      url: raw.url || '',
      source: raw.source || 'external',
      ticker: raw.ticker || raw.tickers || [],
      sentiment: raw.sentiment || 'neutral',
      description: raw.description || raw.summary || '',
      translatedTitle: raw.translatedTitle || raw.translated_title || '',
      time: raw.time || raw.pubDate || new Date().toISOString(),
      fetchedAt: new Date().toISOString(),
    })).filter(n => n.title && n.title.length > 2);

    console.log('[news] Received ' + normalized.length + ' external articles');

    // 翻译（如果没带中文翻译）
    const { batchTranslate } = require('../scrapers/news');
    const needTranslate = normalized.filter(n => !n.translatedTitle);
    if (needTranslate.length > 0) {
      await batchTranslate(needTranslate);
    }

    // 写入知识库
    let kbCount = 0;
    try {
      const { insertArticles } = require('../services/knowledge-db');
      kbCount = await insertArticles(normalized);
    } catch (e) { console.error('[news] KB insert error:', e.message); }

    // 合并到缓存并广播
    const cached = getCachedNews();
    const existingUrls = new Set(cached.items.map(n => n.url));
    let added = 0;
    for (const n of normalized) {
      if (n.url && !existingUrls.has(n.url)) {
        cached.items.unshift(n);
        existingUrls.add(n.url);
        added++;
      }
    }
    if (added > 0) {
      cached.count += added;
      cached.items = cached.items.slice(0, 200);
      cached.updatedAt = new Date().toISOString();
      // 触发 WS 广播
      if (typeof onNewsUpdate === 'function') onNewsUpdate(cached.items);
    }

    res.json({ success: true, data: { received: normalized.length, added, kbInserted: kbCount } });
  } catch (err) {
    console.error('[news] receive error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
