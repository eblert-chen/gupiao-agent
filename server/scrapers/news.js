/**
 * 新闻爬虫 — CNBC + Yahoo Finance + MarketWatch + 华尔街见闻 + 模拟降级
 *              每个非中文新闻标题自动翻译为中文
 *
 *  来源状态：
 *  - CNBC RSS        ✅ 正常可用
 *  - Yahoo Finance   ✅ feeds.finance.yahoo.com 国内可通
 *  - MarketWatch     ✅ feeds.marketwatch.com → Dow Jones CDN 国内可通
 *  - 华尔街见闻        ✅ API 国内可通（中文源，无需翻译）
 *  - Investing.com   ❌ 403 Cloudflare 盾，静默跳过
 */
const { XMLParser } = require('fast-xml-parser');

// 懒加载 knowledge-db（避免循环依赖）
let _insertArticles;
function _getInsertArticles() {
  if (!_insertArticles) {
    try { _insertArticles = require('../services/knowledge-db').insertArticles; } catch (_) {}
  }
  return _insertArticles;
}

// ── RSS 源配置 ────────────────────────────────
const WATCH_TICKER_SYMBOLS = 'NVDA,AAPL,TSLA,MSFT,AMZN,GOOGL,ORCL';

const RSS_SOURCES = [
  {
    name: 'Yahoo Finance',
    url: `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${WATCH_TICKER_SYMBOLS}&region=US&lang=en-US`,
  },
  {
    name: 'MarketWatch',
    url: 'https://feeds.marketwatch.com/marketwatch/topstories/',
  },
  {
    name: 'Investing.com',
    url: 'https://www.investing.com/rss/news.rss',
  },
];

// ── 华尔街见闻 API ─────────────────────────────
const WALLSTREETCN_HOT_URL = 'https://api-one.wallstcn.com/apiv1/content/articles/hot?period=all&limit=30';

// ── XML 解析器 ──────────────────────────────
const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  isArray: (name) => ['item', 'entry'].includes(name),
});

// ── 内存缓存 ────────────────────────────────
let newsCache = [];
let lastFetch = null;
let onNewsUpdateCallback = null;

/** 注册新闻更新回调（供 server/index.js 绑定 WS 广播） */
function onNewsUpdate(cb) {
  onNewsUpdateCallback = cb;
}

// ── 7 只关注股票及其关键词 ──────────────────
const WATCH_TICKERS = {
  AAPL:  ['Apple', 'AAPL', 'iPhone', 'Mac', 'Tim Cook', 'iPad', 'iOS', 'Vision Pro', 'Apple Watch', 'MacBook', 'AirPods', 'App Store'],
  TSLA:  ['Tesla', 'TSLA', 'Elon Musk', 'Model Y', 'Cybertruck', 'Gigafactory', 'Model 3', 'FSD', 'Supercharger', 'Optimus', 'Dojo'],
  NVDA:  ['Nvidia', 'NVDA', 'Jensen Huang', 'GPU', 'GeForce', 'H100', 'B200', 'Blackwell', 'Hopper', 'RTX', 'CUDA', 'DGX'],
  MSFT:  ['Microsoft', 'MSFT', 'Satya Nadella', 'Azure', 'Windows', 'Copilot', 'Office 365', 'GitHub', 'LinkedIn', 'Xbox', 'OpenAI'],
  AMZN:  ['Amazon', 'AMZN', 'Andy Jassy', 'AWS', 'Amazon Prime', 'Alexa', 'Whole Foods', 'Kindle', 'e-commerce'],
  GOOGL: ['Google', 'GOOGL', 'Alphabet', 'Sundar Pichai', 'YouTube', 'Gemini', 'DeepMind', 'Waymo', 'Pixel', 'Android', 'Chrome'],
  ORCL:  ['Oracle', 'ORCL', 'Larry Ellison', 'Oracle Cloud', 'OCI', 'Java', 'MySQL', 'NetSuite', 'Cerner'],
};

// ── 情绪关键词 ──────────────────────────────
const POSITIVE_WORDS = [
  'surge', 'surges', 'jump', 'jumps', 'rally', 'rallies', 'gain', 'gains',
  'rise', 'rises', 'climb', 'climbs', 'record high', 'all-time high',
  'beat', 'beats', 'beat estimates', 'raise', 'raises', 'raised guidance',
  'upgrade', 'upgraded', 'outperform', 'bullish', 'breakthrough',
  'growth', 'profit', 'revenue', 'strong', 'positive', 'boost', 'boosts',
  'soar', 'soars', 'launch', 'launches', 'innovation', 'partnership',
  'deal', 'deals', 'expansion', 'expands', 'buyback', 'dividend',
  'approval', 'approved', 'breakout', 'momentum', 'upside',
   '大涨', '飙升', '创新高', '突破', '增长', '利好', '反弹', '超预期',
   '批准', '合作', '扩张', '回购', '分红',
];

const NEGATIVE_WORDS = [
  'drop', 'drops', 'fall', 'falls', 'decline', 'declines', 'slump', 'slumps',
  'plunge', 'plunges', 'crash', 'crashes', 'loss', 'losses',
  'layoff', 'layoffs', 'probe', 'probes', 'investigation',
  'lawsuit', 'fine', 'fined', 'penalty', 'downgrade', 'downgraded',
  'underperform', 'bearish', 'weak', 'risk', 'warning', 'warns',
  'cut', 'cuts', 'delay', 'delays', 'recall', 'recalls', 'shortage',
  'antitrust', 'regulation', 'regulatory', 'negative', 'concern',
  'fear', 'fears', 'selloff', 'sell-off', 'sell', 'sanction',
  'tariff', 'tariffs', 'ban', 'banned', 'halt', 'halts', 'suspend',
  'miss', 'misses', 'missed estimates', 'disappointing', 'disappoints',
   '大跌', '暴跌', '下跌', '崩盘', '亏损', '裁员', '调查', '诉讼',
   '罚款', '下调', '降级', '警告', '延迟', '召回', '短缺',
   '制裁', '关税', '禁令', '暂停', '不及预期',
];

// ── 工具函数 ────────────────────────────────

function parseRSSFeed(xmlString) {
  const json = xmlParser.parse(xmlString);
  let items = json?.rss?.channel?.item || [];
  if (items.length === 0) {
    items = json?.feed?.entry || [];
  }
  return items;
}

function matchTicker(title, description) {
  const text = `${title || ''} ${(description || '').slice(0, 200)}`;
  const matched = [];

  for (const [ticker, keywords] of Object.entries(WATCH_TICKERS)) {
    for (const kw of keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\b${escaped}\\b`, 'i');
      if (regex.test(text)) {
        matched.push(ticker);
        break;
      }
    }
  }

  return matched;
}

function analyzeSentiment(title) {
  const t = (title || '').toLowerCase();
  let score = 0;

  for (const word of POSITIVE_WORDS) {
    if (t.includes(word)) score += 1;
  }
  for (const word of NEGATIVE_WORDS) {
    if (t.includes(word)) score -= 1;
  }

  if (score > 0) return 'positive';
  if (score < 0) return 'negative';
  return 'neutral';
}

function containsChinese(text) {
  return /[一-鿿㐀-䶿]/.test(text || '');
}

function normalizeRSSItem(raw, sourceName) {
  const title = raw.title || '';
  const link = raw.link || (raw['@_href'] || '');
  const description = raw.description || raw.summary || raw.content || '';
  const pubDate = raw.pubDate || raw.published || raw.updated || '';
  const ticker = matchTicker(title, description);
  const sentiment = analyzeSentiment(title);
  const time = formatRelativeTime(pubDate);

  return {
    title,
    url: link,
    source: sourceName,
    ticker,
    sentiment,
    time,
    description: (description || '').replace(/<[^>]*>/g, '').slice(0, 300),
  };
}

function formatRelativeTime(dateStr) {
  try {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr || '';

    const now = new Date();
    const diffMs = now - date;
    const diffMin = Math.floor(diffMs / 60000);
    const diffHr = Math.floor(diffMs / 3600000);
    const diffDay = Math.floor(diffMs / 86400000);

    if (diffMin < 1) return '刚刚';
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHr < 24) return `${diffHr}h ago`;
    if (diffDay < 7) return `${diffDay}d ago`;
    return date.toLocaleDateString('zh-CN');
  } catch {
    return dateStr || '';
  }
}

function generateId(url, source) {
  const hash = require('crypto')
    .createHash('md5')
    .update(url || `${source}-${Date.now()}-${Math.random()}`)
    .digest('hex')
    .slice(0, 10);
  return `${source.toLowerCase().replace(/\s+/g, '-')}-${hash}`;
}

// ── Google Translate（英文→中文）──────────────

async function translateTitle(text) {
  if (!text || containsChinese(text)) return '';

  // 1) DeepSeek 翻译（如果 Key 配了）
  if (process.env.DEEPSEEK_API_KEY) {
    try {
      const res = await fetch('https://api.deepseek.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + process.env.DEEPSEEK_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: '将以下英文新闻标题翻译成简洁中文，只输出翻译结果，不要解释：\n' + text.slice(0, 300) }], max_tokens: 80, temperature: 0 }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const json = await res.json();
        const t = json.choices?.[0]?.message?.content?.trim();
        if (t && t.length > 1 && t !== text) return t;
      }
    } catch { /* fall through */ }
  }

  // 2) Google Translate
  try {
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' + encodeURIComponent(text.slice(0, 500));
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const json = await res.json();
      const translated = (json[0] || []).map(seg => seg[0]).filter(Boolean).join('');
      if (translated) return translated;
    }
  } catch { /* fall below */ }

  // 3) 关键词降级
  const t = text.toLowerCase();
  if (t.includes('nvidia') || t.includes('blackwell') || t.includes('gpu')) return '【英伟达】' + text;
  if (t.includes('apple') || t.includes('iphone') || t.includes('mac')) return '【苹果】' + text;
  if (t.includes('tesla') || t.includes('elon musk') || t.includes('cybertruck') || t.includes('fsd')) return '【特斯拉】' + text;
  if (t.includes('microsoft') || t.includes('azure') || t.includes('copilot')) return '【微软】' + text;
  if (t.includes('amazon') || t.includes('aws') || t.includes('alexa')) return '【亚马逊】' + text;
  if (t.includes('google') || t.includes('alphabet') || t.includes('gemini')) return '【谷歌】' + text;
  if (t.includes('oracle') || t.includes('orcl')) return '【甲骨文】' + text;
  return text; // 不翻译也比 [EN] 好
}

async function batchTranslate(items) {
  const CONCURRENCY = 5;

  for (let i = 0; i < items.length; i += CONCURRENCY) {
    const batch = items.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async item => {
        item.translatedTitle = (await translateTitle(item.title)) || '';
      })
    );
  }
}

// ── 新闻源抓取函数 ──────────────────────────

/**
 * 通用 RSS 抓取器
 */
async function fetchRSSSource(url, sourceName, options = {}) {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'application/rss+xml, application/xml, text/xml, application/atom+xml, */*',
      },
    });

    if (!res.ok) {
      console.warn(`[news] ${sourceName} HTTP ${res.status}: ${res.statusText}`);
      return [];
    }

    const xml = await res.text();
    const items = parseRSSFeed(xml);

    const normalized = items
      .map(raw => {
        const item = normalizeRSSItem(raw, sourceName);
        item.id = generateId(item.url, sourceName);
        item.fetchedAt = new Date().toISOString();
        return item;
      });

    const filtered = normalized.filter(n => n.ticker.length > 0);

    console.log(`[news] ${sourceName} returned ${filtered.length} matched items (${normalized.length} raw)`);
    return filtered;
  } catch (err) {
    console.warn(`[news] ${sourceName} fetch failed: ${err.message}`);
    return [];
  }
}

/**
 * 从 CNBC RSS 抓取新闻
 */
async function fetchCNBCNews() {
  const SOURCE = 'CNBC';
  try {
    const res = await fetch(
      'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114',
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          'Accept': 'application/rss+xml, application/xml, text/xml, */*',
        },
      }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const items = parseRSSFeed(xml);

    return items
      .map(raw => {
        const item = normalizeRSSItem(raw, SOURCE);
        item.id = generateId(item.url, SOURCE);
        item.fetchedAt = new Date().toISOString();
        return item;
      })
      .filter(n => n.ticker.length > 0);
  } catch (err) {
    console.warn('[news] CNBC fetch failed:', err.message);
    return [];
  }
}

/**
 * 从华尔街见闻 API 抓取热门文章（中文源，JSON 格式）
 */
async function fetchWallStreetCNNews() {
  const SOURCE = '华尔街见闻';
  try {
    const res = await fetch(WALLSTREETCN_HOT_URL, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'application/json, */*',
      },
    });

    if (!res.ok) {
      console.warn(`[news] ${SOURCE} HTTP ${res.status}: ${res.statusText}`);
      return [];
    }

    const json = await res.json();
    const dayItems = json?.data?.day_items || [];

    const items = dayItems.map(raw => {
      const title = raw.title || '';
      const url = raw.uri || '';
      const ticker = matchTicker(title, '');
      const sentiment = analyzeSentiment(title);
      // display_time 是 Unix timestamp
      const time = raw.display_time
        ? formatRelativeTime(new Date(raw.display_time * 1000).toISOString())
        : '';

      return {
        title,
        url,
        source: SOURCE,
        ticker,
        sentiment,
        time,
        description: '',
        id: generateId(url, SOURCE),
        fetchedAt: new Date().toISOString(),
      };
    });

    // 中文源：匹配到 ticker 的保留，或标题含公司中文名的也保留
    const companyHints = ['苹果', '特斯拉', '英伟达', 'Nvidia', '微软', 'Microsoft',
                          '亚马逊', 'Amazon', '谷歌', 'Google', 'Oracle', '甲骨文', '字节'];
    const filtered = items.filter(n => {
      if (n.ticker.length > 0) return true;
      return companyHints.some(hint => (n.title || '').includes(hint));
    });

    console.log(`[news] ${SOURCE} returned ${filtered.length} matched items (${items.length} raw)`);
    return filtered;
  } catch (err) {
    console.warn(`[news] ${SOURCE} fetch failed: ${err.message}`);
    return [];
  }
}

// ── 主抓取函数 ──────────────────────────────

/**
 * 从所有新闻源串行抓取新闻（间隔1秒），合并、去重、翻译、排序并缓存
 * 失败时降级到模拟数据
 */
async function fetchLatestNews() {
  console.log('[news] Fetching latest news from all sources...');

  try {
    const fetchers = [
      { fn: fetchCNBCNews,                                          name: 'CNBC' },
      { fn: () => fetchRSSSource(RSS_SOURCES[0].url, RSS_SOURCES[0].name),  name: RSS_SOURCES[0].name },
      { fn: () => fetchRSSSource(RSS_SOURCES[1].url, RSS_SOURCES[1].name),  name: RSS_SOURCES[1].name },
      { fn: () => fetchRSSSource(RSS_SOURCES[2].url, RSS_SOURCES[2].name),  name: RSS_SOURCES[2].name },
      { fn: fetchWallStreetCNNews,                                  name: '华尔街见闻' },
    ];

    const allItems = [];

    for (let i = 0; i < fetchers.length; i++) {
      const { fn, name } = fetchers[i];
      console.log(`[news] Fetching ${name}...`);

      try {
        const items = await Promise.race([
          fn(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout after 15s')), 15000)),
        ]);
        allItems.push(...items);
        console.log(`[news] ${name}: ${items.length} items`);
      } catch (err) {
        console.warn(`[news] ${name} skipped: ${err.message}`);
      }

      // 每个源之间间隔 1 秒
      if (i < fetchers.length - 1) {
        await new Promise(r => setTimeout(r, 1000));
      }
    }

    if (allItems.length === 0) {
      console.warn('[news] All sources returned empty');
      newsCache = []; lastFetch = new Date().toISOString();
      if (onNewsUpdateCallback) onNewsUpdateCallback(newsCache);
      return newsCache;
    }

    // 按 URL 去重
    const seen = new Set();
    const deduped = allItems.filter(n => {
      if (!n.url || seen.has(n.url)) return false;
      seen.add(n.url);
      return true;
    });

    console.log(`[news] Collected ${deduped.length} unique items from all sources`);

    // 按 fetchedAt 倒序排列
    deduped.sort((a, b) => new Date(b.fetchedAt) - new Date(a.fetchedAt));

    // 中文翻译（批量并发）
    console.log('[news] Translating titles to Chinese...');
    await batchTranslate(deduped);
    const translatedCount = deduped.filter(n => n.translatedTitle).length;
    console.log(`[news] Translated ${translatedCount}/${deduped.length} titles`);

    newsCache = deduped;
    lastFetch = new Date().toISOString();
    // 写入知识库 (SQLite)
    const insertArticles = _getInsertArticles();
    if (insertArticles) {
      const n = insertArticles(deduped);
      console.log('[news] KB insert: ' + n + ' new articles');
    }
    // 触发自动摘要
    if (deduped.length > 0) {
      setTimeout(() => {
        require('../services/summarizer').summarizePending(5).catch(() => {});
      }, 5000);
    }
    // notify WS broadcast callback
    if (onNewsUpdateCallback) onNewsUpdateCallback(newsCache);
    return newsCache;
  } catch (err) {
    console.error('[news] fetchLatestNews error:', err.message);
    newsCache = []; lastFetch = null;
    if (onNewsUpdateCallback) onNewsUpdateCallback(newsCache);
    return newsCache;
  }
}

/**
 * 获取缓存的新闻列表
 */
function getCachedNews() {
  return {
    updatedAt: lastFetch,
    count: newsCache.length,
    items: newsCache,
  };
}

// ── 批量抓取：逐标的 + 多轮，获取更多历史新闻 ──────

async function batchFetchNews() {
  console.log('[news] Batch fetching started...');
  const allItems = [];
  const seenUrls = new Set();

  // 已有的 URL 先登记
  for (const n of newsCache) { if (n.url) seenUrls.add(n.url); }

  const tickers = Object.keys(WATCH_TICKERS);
  const rounds = 5;

  for (let round = 0; round < rounds; round++) {
    console.log('[news] Batch round ' + (round + 1) + '/' + rounds);

    // 逐标的抓 Yahoo Finance
    for (const ticker of tickers) {
      try {
        const url = 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=' + ticker + '&region=US&lang=en-US';
        const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/rss+xml' } });
        if (!res.ok) continue;
        const xml = await res.text();
        const items = parseRSSFeed(xml);
        for (const raw of items) {
          const item = normalizeRSSItem(raw, 'Yahoo Finance');
          item.id = generateId(item.url, 'Yahoo Finance');
          item.fetchedAt = new Date().toISOString();
          if (item.url && !seenUrls.has(item.url) && item.ticker.length > 0) {
            seenUrls.add(item.url);
            allItems.push(item);
          }
        }
        console.log('[news] Batch YH ' + ticker + ': ' + items.length + ' raw');
      } catch (e) { /* skip */ }
      await new Promise(r => setTimeout(r, 500)); // 间隔 0.5s
    }

    // CNBC 搜索
    for (const ticker of tickers) {
      try {
        const url = 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114&keyword=' + ticker;
        const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/rss+xml' } });
        if (!res.ok) continue;
        const xml = await res.text();
        const items = parseRSSFeed(xml);
        for (const raw of items) {
          const item = normalizeRSSItem(raw, 'CNBC');
          item.id = generateId(item.url, 'CNBC');
          item.fetchedAt = new Date().toISOString();
          if (item.url && !seenUrls.has(item.url) && item.ticker.length > 0) {
            seenUrls.add(item.url);
            allItems.push(item);
          }
        }
        console.log('[news] Batch CNBC ' + ticker + ': ' + items.length + ' raw');
      } catch (e) { /* skip */ }
      await new Promise(r => setTimeout(r, 500));
    }

    // 每轮间隔
    if (round < rounds - 1) await new Promise(r => setTimeout(r, 2000));
  }

  // 翻译
  console.log('[news] Batch translating ' + allItems.length + ' new items...');
  await batchTranslate(allItems);

  // 合并到缓存
  for (const item of allItems) {
    newsCache.push(item);
  }
  newsCache.sort((a, b) => new Date(b.fetchedAt) - new Date(a.fetchedAt));
  if (newsCache.length > 500) newsCache.length = 500;
  lastFetch = new Date().toISOString();

  // 写入知识库
  try {
    const { insertArticles } = require('../services/knowledge-db');
    const n = await insertArticles(allItems);
    console.log('[news] Batch KB insert: ' + n + ' new articles');
  } catch (e) { console.error('[news] Batch KB error:', e.message); }

  if (onNewsUpdateCallback) onNewsUpdateCallback(newsCache);
  console.log('[news] Batch fetch done: ' + allItems.length + ' new, cache total: ' + newsCache.length);
  return { added: allItems.length, total: newsCache.length };
}

module.exports = { fetchLatestNews, batchFetchNews, getCachedNews, onNewsUpdate, batchTranslate, WATCH_TICKERS };
