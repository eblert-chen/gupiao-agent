/**
 * 交易记录 API 路由
 */
const express = require('express');
const router = express.Router();
const { getTrades, getTradeGroups, getStats, clearTrades } = require('../services/db');

// GET /api/v1/trades
router.get('/', (req, res) => {
  try {
    const { strategy, symbol, limit, offset } = req.query;
    const data = getTrades({
      strategy: strategy || undefined,
      symbol: symbol || undefined,
      limit: Math.min(parseInt(limit) || 50, 200),
      offset: parseInt(offset) || 0,
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error('[trades] error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/v1/trades/groups
router.get('/groups', (req, res) => {
  try {
    const { strategy, symbol, limit, offset } = req.query;
    const data = getTradeGroups({
      strategy: strategy || undefined,
      symbol: symbol || undefined,
      limit: Math.min(parseInt(limit) || 50, 200),
      offset: parseInt(offset) || 0,
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error('[trades] groups error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/v1/trades/stats
router.get('/stats', (req, res) => {
  try {
    const { strategy, symbol } = req.query;
    const stats = getStats({
      strategy: strategy || undefined,
      symbol: symbol || undefined,
    });
    res.json({ success: true, data: stats });
  } catch (err) {
    console.error('[trades] stats error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/v1/trades
router.delete('/', (req, res) => {
  try {
    const result = clearTrades();
    res.json({ success: true, data: result });
  } catch (err) {
    console.error('[trades] clear error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
