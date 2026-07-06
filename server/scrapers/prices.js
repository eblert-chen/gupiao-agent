/**
 * 行情数据拉取 — Yahoo Finance 非官方 API + 模拟数据降级
 *
 * 改进：
 * - 5 分钟价格缓存，避免频繁请求被限流
 * - 模拟价格用随机游走保持连续性（而非每次跳变）
 * - 海外 API 支持 HTTP_PROXY 代理
 */

const WATCHLIST = ['AAPL', 'TSLA', 'NVDA', 'MSFT', 'AMZN', 'GOOGL', 'ORCL'];

// 模拟基准价格（Yahoo Finance 参考价，2024 年附近）
const BASE_PRICES = {
  AAPL:  190.0,
  TSLA:  245.0,
  NVDA:  875.0,
  MSFT:  415.0,
  AMZN:  178.0,
  GOOGL: 140.0,
  ORCL:  125.0,
};

// ── 价格缓存：symbol → { data, fetchedAt } ──
const priceCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 分钟

// ── 模拟价格状态：symbol → lastPrice（随机游走保持连续性）──
const mockState = new Map();

/**
 * 用随机游走生成模拟价格（保持连续性）
 */
function mockPrice(symbol) {
  const sym = symbol.toUpperCase();
  const base = BASE_PRICES[sym] || 100;
  const lastPrice = mockState.get(sym) ?? base;
  // 随机游走：±1% 变动，回归基准价 10% 引力
  const drift = (base - lastPrice) * 0.1; // 均值回归
  const noise = (Math.random() - 0.5) * base * 0.02; // ±1% 噪声
  const price = +(lastPrice + drift + noise).toFixed(2);
  mockState.set(sym, price);

  const prev = lastPrice;
  const change = +(price - prev).toFixed(2);
  const changePct = prev ? +((change / prev) * 100).toFixed(2) : 0;

  return { price, change, changePct };
}

/**
 * 尝试从 Yahoo Finance 非官方 API v8 获取价格
 * 失败时降级到模拟数据
 *
 * @param {string} symbol - 股票代码
 * @param {boolean} [useCache=true] - 是否使用缓存
 */
async function fetchPrice(symbol, useCache = true) {
  const sym = symbol.toUpperCase();

  // 检查缓存
  if (useCache && priceCache.has(sym)) {
    const cached = priceCache.get(sym);
    if (Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.data;
    }
    priceCache.delete(sym);
  }

  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=1d&range=1d`;

    // 支持代理（国内可能需要）
    const fetchOpts = { signal: AbortSignal.timeout(10000) };
    const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
    if (proxyUrl) {
      const { HttpsProxyAgent } = require('https-proxy-agent');
      fetchOpts.dispatcher = undefined; // undici 不用 dispatcher
      fetchOpts.agent = new HttpsProxyAgent(proxyUrl);
    }

    const res = await fetch(url, fetchOpts);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const json = await res.json();
    const result = json.chart?.result?.[0];
    if (!result) throw new Error('No chart result');

    const meta  = result.meta;
    const price = meta.regularMarketPrice;
    const prev  = meta.previousClose || meta.chartPreviousClose;
    const change    = +(price - prev).toFixed(2);
    const changePct = prev ? +((change / prev) * 100).toFixed(2) : 0;

    const data = {
      symbol: sym,
      price,
      change,
      changePct,
      source: 'yahoo',
    };

    // 写入缓存
    priceCache.set(sym, { data, fetchedAt: Date.now() });
    return data;
  } catch (err) {
    // 降级到模拟数据
    const m = mockPrice(sym);
    const data = {
      symbol: sym,
      price: m.price,
      change: m.change,
      changePct: m.changePct,
      source: 'mock',
    };
    // 模拟数据也缓存（但 TTL 短一些，1分钟）
    priceCache.set(sym, { data, fetchedAt: Date.now() - CACHE_TTL_MS + 60000 });
    return data;
  }
}

/**
 * 批量获取 watchlist 中所有股票的行情
 */
async function fetchAllPrices() {
  const results = await Promise.all(WATCHLIST.map(s => fetchPrice(s)));
  // 附加时间戳
  return {
    updatedAt: new Date().toISOString(),
    quotes: results,
  };
}

/** 清除价格缓存 */
function clearPriceCache() {
  priceCache.clear();
}

module.exports = { fetchPrice, fetchAllPrices, WATCHLIST, clearPriceCache };
