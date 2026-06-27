/**
 * 实盘交易 API 路由
 */
const express = require('express');
const router = express.Router();
const { getEngine } = require('../services/live-engine');
const { getConfig, updateConfig } = require('../config/trading-config');

// 懒初始化引擎
function engine() {
  const e = getEngine();
  if (!e.exchange) {
    const cfg = getConfig();
    e.init(cfg);
  }
  return e;
}

// ── GET /api/v1/trading/status ──────────────────
router.get('/status', (req, res) => {
  try {
    const status = engine().getStatus();
    res.json({ success: true, data: status });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── POST /api/v1/trading/start ──────────────────
// { strategy, symbol, timeframe, params }
router.post('/start', async (req, res) => {
  try {
    const { strategy, symbol, timeframe, params } = req.body || {};
    if (!strategy || !symbol) {
      return res.status(400).json({ success: false, error: 'strategy and symbol are required' });
    }

    const validStrategies = ['ma-crossover', 'rsi-reversal', 'bollinger-bounce'];
    if (!validStrategies.includes(strategy)) {
      return res.status(400).json({
        success: false,
        error: `Unknown strategy: ${strategy}. Available: ${validStrategies.join(', ')}`,
      });
    }

    const sid = `${strategy}-${symbol.toUpperCase()}-${Date.now()}`;
    const result = await engine().startStrategy(strategy, symbol, timeframe || '15m', params || {});
    res.json({ success: true, data: { id: sid, ...result } });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// ── POST /api/v1/trading/stop ───────────────────
// { id }
router.post('/stop', (req, res) => {
  try {
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ success: false, error: 'id is required' });
    engine().stopStrategy(id);
    res.json({ success: true, data: { stopped: id } });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// ── POST /api/v1/trading/stop-all ───────────────
router.post('/stop-all', (req, res) => {
  try {
    engine().stopAll();
    res.json({ success: true, data: { stopped: 'all' } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── GET /api/v1/trading/signals ─────────────────
router.get('/signals', (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const signals = engine().getSignals(limit);
    res.json({ success: true, data: signals });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── GET /api/v1/trading/positions ───────────────
router.get('/positions', (req, res) => {
  try {
    const positions = engine().getPositions();
    res.json({ success: true, data: positions });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── GET /api/v1/trading/account ─────────────────
router.get('/account', (req, res) => {
  try {
    const status = engine().getStatus();
    res.json({ success: true, data: status.account });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── POST /api/v1/trading/config ─────────────────
router.post('/config', (req, res) => {
  try {
    const updates = req.body || {};
    const cfg = updateConfig({ mode: updates.mode, apiKey: updates.apiKey, secret: updates.secret });

    // 重新初始化引擎
    if (updates.mode) {
      const e = engine();
      e.init({ mode: updates.mode, apiKey: updates.apiKey, secret: updates.secret });
    }
    if (updates.resetCapital) {
      engine().resetPaperAccount(parseInt(updates.resetCapital) || 10000);
    }

    res.json({ success: true, data: cfg });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// ── POST /api/v1/trading/reset ──────────────────
router.post('/reset', (req, res) => {
  try {
    const capital = parseInt(req.body?.capital) || 10000;
    if (capital < 500 || capital > 1000000) {
      return res.status(400).json({ success: false, error: '资金范围: $500 ~ $1,000,000' });
    }
    if (engine().getStatus().strategies.length > 0) {
      return res.status(400).json({ success: false, error: '请先停止所有策略再重置账户' });
    }
    engine().resetPaperAccount(capital);
    res.json({ success: true, data: { capital } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── GET /api/v1/trading/symbols ─────────────────
router.get('/symbols', async (req, res) => {
  try {
    // 返回常用 USDT 交易对
    const defaults = [
      { symbol: 'BTC/USDT', name: 'Bitcoin' },
      { symbol: 'ETH/USDT', name: 'Ethereum' },
      { symbol: 'BNB/USDT', name: 'BNB' },
      { symbol: 'SOL/USDT', name: 'Solana' },
      { symbol: 'XRP/USDT', name: 'Ripple' },
      { symbol: 'ADA/USDT', name: 'Cardano' },
      { symbol: 'DOGE/USDT', name: 'Dogecoin' },
      { symbol: 'AVAX/USDT', name: 'Avalanche' },
      { symbol: 'DOT/USDT', name: 'Polkadot' },
      { symbol: 'LINK/USDT', name: 'Chainlink' },
    ];
    res.json({ success: true, data: defaults });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
