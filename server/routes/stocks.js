/**
 * 行情 API 路由
 * GET /api/v1/stocks/:symbol/price
 */

const express = require('express');
const router = express.Router();
const { fetchPrice, fetchAllPrices, WATCHLIST } = require('../scrapers/prices');

// 单只股票价格
router.get('/:symbol/price', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const data = await fetchPrice(symbol);
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 全部监控股票快照
router.get('/', async (req, res) => {
  try {
    const data = await fetchAllPrices();
    res.json({ success: true, data, watchlist: WATCHLIST });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
