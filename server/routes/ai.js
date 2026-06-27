/**
 * AI 分析 API 路由
 * POST /api/v1/ai/analyse  — 调 Claude Code 执行 AI 分析（结果按天缓存）
 * GET  /api/v1/ai/analyse/:ticker/:type — 查看缓存的分析结果
 */

const express = require('express');
const router = express.Router();
const { spawn } = require('child_process');
const { buildPrompt, TYPE_LABELS } = require('../services/ai-prompts');
const { fetchPrice } = require('../scrapers/prices');
const { getCachedNews } = require('../scrapers/news');
const { QUOTES_POOL } = require('./bigshots');

// ── 内存缓存 ───────────────────────────────────
// key = `${type}:${ticker}:${YYYY-MM-DD}`，当天内有效
const cache = new Map();

function cacheKey(type, ticker) {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  return `${type}:${ticker.toUpperCase()}:${today}`;
}

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  // 检查是否当天
  const today = new Date().toISOString().slice(0, 10);
  if (entry.date !== today) {
    cache.delete(key);
    return null;
  }
  return entry;
}

function setCache(key, data) {
  cache.set(key, {
    date: new Date().toISOString().slice(0, 10),
    data,
    createdAt: new Date().toISOString(),
  });
}

// ── 收集当前上下文数据 ────────────────────────
async function collectContext(ticker) {
  const [priceData, newsData] = await Promise.all([
    fetchPrice(ticker).catch(() => ({ price: null, symbol: ticker })),
    Promise.resolve(getCachedNews()),
  ]);

  // 筛选与该 ticker 相关的大佬观点
  const tickerUpper = ticker.toUpperCase();
  const relevantBigshots = QUOTES_POOL
    .filter(q => (q.ticker || []).includes(tickerUpper))
    .slice(0, 10);

  return {
    price: priceData.price,
    news: (newsData && newsData.items) ? newsData.items : [],
    bigshots: relevantBigshots,
  };
}

// ── 调 Claude Code 进程 ─────────────────────────
function runClaudeCode(prompt) {
  return new Promise((resolve, reject) => {
    const claudeCmd = process.platform === 'win32' ? 'claude.cmd' : 'claude';

    // 裁剪 prompt 避免 Windows 命令行长度限制（~8191 chars）
    // 业务 prompt 本身通常 1000-2000 chars，足够用
    const safePrompt = prompt.length > 6000 ? prompt.substring(0, 6000) + '\n\n[提示：上下文已截断]' : prompt;

    // 作为命令行参数直接传
    const child = spawn(claudeCmd, [
      '--print',
      '--permission-mode', 'bypassPermissions',
      safePrompt,
    ], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 180_000,
      shell: true,
    });

    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        reject(new Error(`Claude Code exited with code ${code}: ${stderr || 'unknown error'}`));
      }
    });

    child.on('error', (err) => {
      if (err.code === 'ENOENT') {
        reject(new Error('claude CLI not found. Please install Claude Code: npm install -g @anthropic-ai/claude-code'));
      } else {
        reject(err);
      }
    });
  });
}

// ── 验证分析类型 ──────────────────────────────
const VALID_TYPES = ['market-research', 'earnings-review', 'sentiment-summary', 'comprehensive'];

// ──────────────────────────────────────────────────
// POST /api/v1/ai/analyse
// 请求体: { ticker, type }
// ──────────────────────────────────────────────────
router.post('/analyse', async (req, res) => {
  try {
    const { ticker, type = 'comprehensive' } = req.body;

    if (!ticker) {
      return res.status(400).json({ success: false, error: 'ticker is required' });
    }
    if (!VALID_TYPES.includes(type)) {
      return res.status(400).json({
        success: false,
        error: `type must be one of: ${VALID_TYPES.join(', ')}`,
      });
    }

    const tickerUpper = ticker.toUpperCase();
    const key = cacheKey(type, tickerUpper);

    // 1. 检查缓存
    const cached = getCached(key);
    if (cached) {
      return res.json({
        success: true,
        data: {
          ticker: tickerUpper,
          type,
          typeLabel: TYPE_LABELS[type],
          result: cached.data,
          cached: true,
          cachedAt: cached.createdAt,
        },
      });
    }

    // 2. 收集上下文数据
    const context = await collectContext(tickerUpper);

    // 3. 构建 prompt
    const prompt = buildPrompt(type, tickerUpper, context);
    console.log(`[ai] starting analysis for ${tickerUpper} (${TYPE_LABELS[type]})`);
    console.log(`[ai] context: price=${context.price}, news=${context.news?.length}, bigshots=${context.bigshots?.length}`);

    // 4. 调 LLM
    let result;
    try {
      const { chatCompletion } = require('../services/llm');
      result = await chatCompletion(prompt, { maxTokens: 3000 });
    } catch (err) {
      console.error(`[ai] LLM error: ${err.message}`);
      return res.status(500).json({
        success: false,
        error: `AI 分析失败: ${err.message}`,
      });
    }

    // 5. 写入缓存
    setCache(key, result);

    // 6. 返回结果
    res.json({
      success: true,
      data: {
        ticker: tickerUpper,
        type,
        typeLabel: TYPE_LABELS[type],
        result,
        cached: false,
        createdAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error('[ai] unexpected error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ──────────────────────────────────────────────────
// GET /api/v1/ai/analyse/:ticker/:type
// 查看缓存的历史分析结果
// ──────────────────────────────────────────────────
router.get('/analyse/:ticker/:type', (req, res) => {
  try {
    const { ticker, type } = req.params;

    if (!VALID_TYPES.includes(type)) {
      return res.status(400).json({
        success: false,
        error: `type must be one of: ${VALID_TYPES.join(', ')}`,
      });
    }

    const tickerUpper = ticker.toUpperCase();
    const key = cacheKey(type, tickerUpper);
    const cached = getCached(key);

    if (!cached) {
      return res.json({
        success: true,
        data: {
          ticker: tickerUpper,
          type,
          typeLabel: TYPE_LABELS[type],
          result: null,
          cached: false,
          message: '当天暂无缓存的分析结果，请执行 POST /api/v1/ai/analyse 触发分析',
        },
      });
    }

    res.json({
      success: true,
      data: {
        ticker: tickerUpper,
        type,
        typeLabel: TYPE_LABELS[type],
        result: cached.data,
        cached: true,
        cachedAt: cached.createdAt,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── 列出所有缓存键（调试用） ──────────────────────
router.get('/cache', (req, res) => {
  const entries = [];
  const today = new Date().toISOString().slice(0, 10);
  for (const [key, entry] of cache.entries()) {
    entries.push({
      key,
      date: entry.date,
      valid: entry.date === today,
      createdAt: entry.createdAt,
    });
  }
  res.json({ success: true, data: { count: entries.length, entries } });
});

module.exports = router;
