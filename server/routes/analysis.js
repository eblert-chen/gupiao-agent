/**
 * 分析 API 路由
 * POST /api/v1/analyze  — 接受 { symbol, type } 返回分析结果
 */

const express = require('express');
const router = express.Router();
const { analyze } = require('../services/analyzer');

router.post('/', async (req, res) => {
  try {
    const { symbol, type = 'technical' } = req.body;

    if (!symbol) {
      return res.status(400).json({ success: false, error: 'symbol is required' });
    }

    const validTypes = ['technical', 'fundamental'];
    if (!validTypes.includes(type)) {
      return res.status(400).json({ success: false, error: `type must be one of: ${validTypes.join(', ')}` });
    }

    const result = await analyze(symbol.toUpperCase(), type);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
