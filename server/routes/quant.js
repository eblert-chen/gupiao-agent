/**
 * QuantDinger 集成路由
 * - K 线数据来自 QuantDinger Docker
 * - 回测使用内置 JavaScript 引擎（不依赖 QuantDinger 的 buggy indicator API）
 */
const express = require('express');
const router = express.Router();
const { STRATEGIES, runBacktest } = require('../services/backtest-engine');

const QUANT_BASE = process.env.QUANT_BASE || 'http://127.0.0.1:5000';
let _token = null, _tokenExpires = 0;
const QD_USER = process.env.QD_USER || 'quantdinger';
const QD_PASS = process.env.QD_PASS || 'Gupaio2026!';

async function ensureToken() {
  const now = Math.floor(Date.now() / 1000);
  if (_token && _tokenExpires > now + 60) return _token;
  const resp = await fetch(`${QUANT_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: QD_USER, password: QD_PASS }),
    signal: AbortSignal.timeout(10000)
  });
  const json = await resp.json();
  if (!json.data?.token) throw new Error('QuantDinger login failed');
  _token = json.data.token;
  _tokenExpires = json.data.expiresAt || (now + 3600);
  return _token;
}

// GET /api/v1/quant/strategies
router.get('/strategies', (req, res) => {
  const list = Object.entries(STRATEGIES).map(([id, s]) => ({
    id, name: s.name, description: s.description,
    defaultParams: s.defaultParams, defaultTimeframe: s.defaultTimeframe
  }));
  res.json({ success: true, data: list });
});

// POST /api/v1/quant/backtest — 本地回测
router.post('/backtest', async (req, res) => {
  const { strategy: strategyId, ticker, timeframe, params, startDate, endDate, initialCapital } = req.body || {};
  if (!strategyId || !ticker) {
    return res.status(400).json({ success: false, error: 'strategy and ticker required' });
  }
  if (!STRATEGIES[strategyId]) {
    return res.status(400).json({ success: false, error: `Unknown strategy: ${strategyId}` });
  }

  const tf = timeframe || '1D';
  const start = startDate || '2025-01-01';
  const end = endDate || new Date().toISOString().split('T')[0];
  const capital = initialCapital || 10000;

  console.log(`[quant] backtest: ${ticker} / ${strategyId} / ${tf}`);

  try {
    // 1. 从 QuantDinger 获取 K 线数据
    const token = await ensureToken().catch(e => { throw new Error(`Login failed: ${e.message}`); });
    const klineUrl = `${QUANT_BASE}/api/indicator/kline?market=USStock&symbol=${ticker}&timeframe=${tf}&limit=500`;
    const resp = await fetch(klineUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000)
    });
    const json = await resp.json();

    if (!json || json.code !== 1) {
      console.error(`[quant] kline error: ${JSON.stringify(json).slice(0,200)}`);
      return res.status(502).json({ success: false, error: `Kline fetch failed: ${json?.msg || 'no data'}` });
    }
    if (!json.data || json.data.length === 0) {
      return res.status(502).json({ success: false, error: 'Kline returned empty array' });
    }

    // 2. 解析 K 线
    const klines = json.data.map(k => ({
      time: k[0] || k.time || k.t,
      open: parseFloat(k[1] || k.open || k.o),
      high: parseFloat(k[2] || k.high || k.h),
      low: parseFloat(k[3] || k.low || k.l),
      close: parseFloat(k[4] || k.close || k.c),
      volume: parseFloat(k[5] || k.volume || k.v || 0)
    }));

    // 3. 本地回测
    const metrics = runBacktest(ticker, strategyId, params || {}, klines, capital);

    res.json({
      success: true,
      data: {
        metrics,
        strategy: strategyId,
        ticker,
        timeframe: tf,
        candles: klines.length
      }
    });

  } catch (err) {
    if (err.name === 'TimeoutError') return res.status(504).json({ success: false, error: '回测超时' });
    if (err.code === 'ECONNREFUSED') return res.status(503).json({ success: false, error: 'QuantDinger 未运行，请先启动 Docker' });
    console.error(`[quant] error: ${err.message}`);
    res.status(502).json({ success: false, error: err.message });
  }
});

// GET /api/v1/quant/klines — 获取 K 线（前端图表备用）
router.get('/klines', async (req, res) => {
  const { ticker, timeframe, limit } = req.query;
  if (!ticker) return res.status(400).json({ success: false, error: 'ticker required' });

  try {
    const token = await ensureToken();
    const resp = await fetch(
      `${QUANT_BASE}/api/indicator/kline?market=USStock&symbol=${ticker}&timeframe=${timeframe || '1D'}&limit=${limit || 300}`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) }
    );
    const json = await resp.json();
    if (json.code !== 1) return res.status(502).json({ success: false, error: 'Kline fetch failed' });

    const klines = json.data.map(k => [
      k[0] || k.time || k.t,
      parseFloat(k[1] || k.open || k.o),
      parseFloat(k[2] || k.high || k.h),
      parseFloat(k[3] || k.low || k.l),
      parseFloat(k[4] || k.close || k.c),
      parseFloat(k[5] || k.volume || k.v || 0)
    ]);

    res.json({ success: true, data: klines });
  } catch (err) {
    res.status(502).json({ success: false, error: err.message });
  }
});

// GET /api/v1/quant/status
router.get('/status', async (req, res) => {
  try {
    await ensureToken();
    res.json({ success: true, data: { connected: true } });
  } catch {
    res.json({ success: true, data: { connected: false } });
  }
});

// ── 量化标签页扩展端点 ──────────────────────

// GET /api/v1/quant/strategies/list — 合并系统策略 + QuantDinger 指标策略
router.get('/strategies/list', async (req, res) => {
  try {
    const token = await ensureToken();

    // 并发请求系统策略和指标策略
    const [sysRes, indRes] = await Promise.allSettled([
      fetch(`${QUANT_BASE}/api/strategies`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000)
      }),
      fetch(`${QUANT_BASE}/api/indicator/getIndicators`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000)
      })
    ]);

    const strategies = [];

    // 系统策略
    if (sysRes.status === 'fulfilled') {
      const sysJson = await sysRes.value.json();
      if (sysJson.code === 1 && sysJson.data?.strategies) {
        strategies.push(...sysJson.data.strategies.map(s => ({
          id: s.id,
          name: s.name || s.strategy_name,
          description: s.description || '',
          type: 'system',
          bucket: s.strategy_bucket || 'signal',
          status: s.status || 'stopped',
          params: s.config || {}
        })));
      }
    }

    // 指标策略
    if (indRes.status === 'fulfilled') {
      const indJson = await indRes.value.json();
      if (indJson.code === 1 && Array.isArray(indJson.data)) {
        strategies.push(...indJson.data.map(s => ({
          id: s.id,
          name: s.name || s.indicator_name,
          description: s.description || s.tips || '',
          type: 'indicator',
          category: s.category || '',
          params: s.params || s.default_config || {}
        })));
      }
    }

    // 也加入本地内置策略
    Object.entries(STRATEGIES).forEach(([id, s]) => {
      if (!strategies.find(x => x.id === id)) {
        strategies.push({
          id, name: s.name, description: s.description,
          type: 'builtin',
          defaultParams: s.defaultParams,
          defaultTimeframe: s.defaultTimeframe
        });
      }
    });

    res.json({ success: true, data: strategies });
  } catch (err) {
    console.error(`[quant] strategies/list error: ${err.message}`);
    // 降级：只返回本地策略
    const local = Object.entries(STRATEGIES).map(([id, s]) => ({
      id, name: s.name, description: s.description,
      type: 'builtin',
      defaultParams: s.defaultParams,
      defaultTimeframe: s.defaultTimeframe
    }));
    res.json({ success: true, data: local, fallback: true });
  }
});

// GET /api/v1/quant/market/hot — 热门标的
router.get('/market/hot', async (req, res) => {
  try {
    const token = await ensureToken();
    const resp = await fetch(`${QUANT_BASE}/api/market/symbols/hot?market=USStock`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000)
    });
    const json = await resp.json();
    if (json.code === 1) {
      res.json({ success: true, data: json.data || [] });
    } else {
      res.json({ success: true, data: [], msg: json.msg || 'No hot symbols' });
    }
  } catch (err) {
    console.error(`[quant] market/hot error: ${err.message}`);
    res.json({ success: false, error: err.message, data: [] });
  }
});

// GET /api/v1/quant/market/search?q=xxx — 搜索标的
router.get('/market/search', async (req, res) => {
  const { q } = req.query;
  if (!q) return res.status(400).json({ success: false, error: 'q required' });
  try {
    const token = await ensureToken();
    const resp = await fetch(`${QUANT_BASE}/api/market/symbols/search?q=${encodeURIComponent(q)}&market=USStock`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000)
    });
    const json = await resp.json();
    if (json.code === 1) {
      res.json({ success: true, data: json.data || [] });
    } else {
      res.json({ success: true, data: [], msg: json.msg || 'No results' });
    }
  } catch (err) {
    console.error(`[quant] market/search error: ${err.message}`);
    res.json({ success: false, error: err.message, data: [] });
  }
});

// GET /api/v1/quant/market/price?symbol=xxx — 实时价格
router.get('/market/price', async (req, res) => {
  const { symbol } = req.query;
  if (!symbol) return res.status(400).json({ success: false, error: 'symbol required' });
  try {
    const token = await ensureToken();
    const resp = await fetch(`${QUANT_BASE}/api/market/price?market=USStock&symbol=${encodeURIComponent(symbol)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000)
    });
    const json = await resp.json();
    if (json.code === 1) {
      res.json({ success: true, data: json.data });
    } else {
      res.json({ success: false, error: json.msg || 'Price fetch failed' });
    }
  } catch (err) {
    console.error(`[quant] market/price error: ${err.message}`);
    res.json({ success: false, error: err.message });
  }
});

// POST /api/v1/quant/ai/chat — AI 对话
router.post('/ai/chat', async (req, res) => {
  const { message } = req.body || {};
  if (!message) return res.status(400).json({ success: false, error: 'message required' });

  try {
    const token = await ensureToken();
    const resp = await fetch(`${QUANT_BASE}/api/ai/chat/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        message,
        language: 'zh-CN',
        stream: false
      }),
      signal: AbortSignal.timeout(60000)
    });
    const json = await resp.json();

    if (json.code === 1) {
      // 提取回复文本
      const reply = json.data?.reply || json.data?.response || json.data?.content || json.msg || '';
      res.json({
        success: true,
        data: {
          reply,
          intent: json.data?.intent || '',
          confidence: json.data?.confidence || 0,
          raw: json.data
        }
      });
    } else {
      res.json({ success: false, error: json.msg || 'AI chat failed', data: { reply: '' } });
    }
  } catch (err) {
    console.error(`[quant] ai/chat error: ${err.message}`);
    res.json({ success: false, error: err.message, data: { reply: '' } });
  }
});

// GET /api/v1/quant/portfolio/overview — 组合概览
router.get('/portfolio/overview', async (req, res) => {
  try {
    const token = await ensureToken();

    // 并发请求 dashboard summary 和 portfolio summary
    const [dashRes, portRes] = await Promise.allSettled([
      fetch(`${QUANT_BASE}/api/dashboard/summary`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000)
      }),
      fetch(`${QUANT_BASE}/api/portfolio/summary`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000)
      })
    ]);

    let dashboard = null, portfolio = null;

    if (dashRes.status === 'fulfilled') {
      const json = await dashRes.value.json();
      if (json.code === 1) dashboard = json.data;
    }
    if (portRes.status === 'fulfilled') {
      const json = await portRes.value.json();
      if (json.code === 1) portfolio = json.data;
    }

    // 合并概览数据
    res.json({
      success: true,
      data: {
        dashboard: dashboard ? {
          totalEquity: dashboard.total_equity || 0,
          totalPnl: dashboard.total_pnl || 0,
          totalRealizedPnl: dashboard.total_realized_pnl || 0,
          totalUnrealizedPnl: dashboard.total_unrealized_pnl || 0,
          aiStrategyCount: dashboard.ai_strategy_count || 0,
          indicatorStrategyCount: dashboard.indicator_strategy_count || 0,
          runningStrategyCount: dashboard.running_strategy_count || 0,
          performance: dashboard.performance ? {
            totalTrades: dashboard.performance.total_trades || 0,
            winRate: dashboard.performance.win_rate || 0,
            profitFactor: dashboard.performance.profit_factor || 0,
            maxDrawdown: dashboard.performance.max_drawdown_pct || 0
          } : null,
          currentPositions: dashboard.current_positions || [],
          dailyPnlChart: dashboard.daily_pnl_chart || []
        } : null,
        portfolio: portfolio ? {
          totalCost: portfolio.total_cost || 0,
          totalMarketValue: portfolio.total_market_value || 0,
          totalPnl: portfolio.total_pnl || 0,
          totalPnlPercent: portfolio.total_pnl_percent || 0,
          positionCount: portfolio.position_count || 0,
          marketDistribution: portfolio.market_distribution || []
        } : null
      }
    });
  } catch (err) {
    console.error(`[quant] portfolio/overview error: ${err.message}`);
    res.json({ success: false, error: err.message, data: { dashboard: null, portfolio: null } });
  }
});

module.exports = router;
