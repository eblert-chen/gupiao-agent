/**
 * 知识库 API 路由
 */
const express = require('express');
const router = express.Router();
const { searchNews, getStats, getTimeline } = require('../services/knowledge-db');
const { summarizePending } = require('../services/summarizer');

// 会话上下文管理（内存，保留最近 10 轮）
// 用 Map<sessionId, { messages: [], lastActivity: number }> 避免 hack 数组挂属性
const sessions = new Map();
const MAX_HISTORY = 10;

function getSession(id) {
  if (!sessions.has(id)) sessions.set(id, { messages: [], lastActivity: Date.now() });
  const s = sessions.get(id);
  s.lastActivity = Date.now();
  return s.messages;
}
// 清理过期会话（1小时无活动）
setInterval(() => {
  const cutoff = Date.now() - 3600000;
  for (const [id, s] of sessions) {
    if (s.lastActivity < cutoff) sessions.delete(id);
  }
}, 600000);

// GET /api/v1/knowledge/search
router.get('/search', (req, res) => {
  try {
    const { q, ticker, sentiment, source, from, to, limit, offset } = req.query;
    const data = searchNews({
      q: q || '', ticker, sentiment, source, from, to,
      limit: Math.min(parseInt(limit) || 20, 100),
      offset: parseInt(offset) || 0,
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error('[kb] search error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/v1/knowledge/stats
router.get('/stats', (req, res) => {
  try {
    const stats = getStats();
    res.json({ success: true, data: stats });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/v1/knowledge/timeline
router.get('/timeline', (req, res) => {
  try {
    const { ticker, days } = req.query;
    const data = getTimeline({ ticker, days: parseInt(days) || 7 });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/v1/knowledge/summarize
router.post('/summarize', async (req, res) => {
  try {
    const result = await summarizePending(10);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/v1/knowledge/ask — AI 问答 (RAG)
router.post('/ask', async (req, res) => {
  try {
    const { question, provider, sessionId } = req.body || {};
    if (!question) return res.status(400).json({ success: false, error: 'question is required' });

    // 1. 检索相关新闻
    const { articles } = searchNews({ q: question, limit: 10 });

    // 2. 获取会话历史
    const sid = sessionId || 'default';
    const history = getSession(sid); // 已自动更新 lastActivity

    // 3. 构建上下文
    const context = articles.map(a =>
      '- [' + a.source + '] ' + a.title +
      (a.translated_title ? ' (' + a.translated_title + ')' : '') +
      ' [' + a.sentiment + ']'
    ).join('\n');

    // 4. 构建 messages（含历史）
    const systemMsg = '你是一个专业的财经新闻分析助手。请基于以下最新新闻，用中文回答用户的问题。\n' +
      '重要：你是分析师，不是投资顾问。你应当客观分析新闻中的事实、数据和趋势，帮用户理解市场动态。\n' +
      '当用户问到买卖建议时，不要简单拒绝——而是基于新闻内容分析利好/利空因素，让用户自己做判断。\n' +
      '如果新闻中没有相关信息，请如实说明。回答要简洁有条理，引用新闻来源。\n\n' +
      '## 最新相关新闻 (共' + articles.length + '条)\n' + context;

    const messages = [{ role: 'system', content: systemMsg }];
    // 加入最近几轮对话
    const recentHistory = history.slice(-MAX_HISTORY);
    for (const h of recentHistory) {
      messages.push({ role: h.role, content: h.content });
    }
    // 当前问题
    messages.push({ role: 'user', content: question });

    // 5. 调 LLM
    try {
      const { chatCompletion } = require('../services/llm');
      const answer = await chatCompletion(messages, { provider });
      // 存储对话
      history.push({ role: 'user', content: question });
      history.push({ role: 'assistant', content: answer });
      res.json({ success: true, data: { question, answer, sourcesUsed: articles.length, sessionId: sid } });
    } catch (err) {
      console.error('[kb] LLM error:', err.message);
      res.json({
        success: true,
        data: {
          question,
          answer: 'AI 服务暂时不可用。以下是找到的相关新闻：\n\n' + context,
          sourcesUsed: articles.length,
          fallback: true, sessionId: sid,
        },
      });
    }

  } catch (err) {
    console.error('[kb] ask error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
