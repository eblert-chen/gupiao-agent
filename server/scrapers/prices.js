/**
 * 行情数据拉取 — Yahoo Finance 非官方 API + 模拟数据降级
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

// 用伪随机生成模拟波动价格
function mockPrice(base) {
  const change = (Math.random() - 0.5) * base * 0.04; // ±2%
  const price  = +(base + change).toFixed(2);
  const changePct = +((change / base) * 100).toFixed(2);
  return { price, change: +change.toFixed(2), changePct };
}

/**
 * 尝试从 Yahoo Finance 非官方 API v8 获取价格
 * 失败时降级到模拟数据
 */
async function fetchPrice(symbol) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=1d&range=1d`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const json = await res.json();
    const result = json.chart?.result?.[0];
    if (!result) throw new Error('No chart result');

    const meta  = result.meta;
    const price = meta.regularMarketPrice;
    const prev  = meta.previousClose || meta.chartPreviousClose;
    const change    = +(price - prev).toFixed(2);
    const changePct = prev ? +((change / prev) * 100).toFixed(2) : 0;

    return {
      symbol: symbol.toUpperCase(),
      price,
      change,
      changePct,
      source: 'yahoo',
    };
  } catch (err) {
    // 降级到模拟数据
    const base = BASE_PRICES[symbol.toUpperCase()] || 100;
    const m = mockPrice(base);
    return {
      symbol: symbol.toUpperCase(),
      price: m.price,
      change: m.change,
      changePct: m.changePct,
      source: 'mock',
    };
  }
}

/**
 * 批量获取 watchlist 中所有股票的行情
 */
async function fetchAllPrices() {
  const results = await Promise.all(WATCHLIST.map(fetchPrice));
  // 附加时间戳
  return {
    updatedAt: new Date().toISOString(),
    quotes: results,
  };
}

module.exports = { fetchPrice, fetchAllPrices, WATCHLIST };
