/**
 * 新闻摘要引擎 — 调用 OpenAI 批量生成一句话中文摘要
 */
const { getDb } = require('./db');
const { chatCompletion } = require('./llm');

async function summarizePending(batchSize = 5) {
  const db = getDb();
  const articles = db.prepare(
    "SELECT id, title FROM news_articles WHERE (summary = '' OR summary IS NULL) ORDER BY fetched_at DESC LIMIT ?"
  ).all(batchSize);

  if (!articles.length) return { summarized: 0 };

  console.log('[summarizer] Summarizing', articles.length, 'articles via OpenAI...');

  const titles = articles.map((a, i) => (i + 1) + '. ' + a.title).join('\n');
  const prompt = '用一句简洁的中文概括以下每条新闻标题的核心信息。严格按编号顺序输出，每行一条，不要编号、不要额外解释：\n\n' + titles;

  try {
    const result = await chatCompletion(prompt, { temperature: 0.2, maxTokens: 500 });
    const lines = result.trim().split('\n').filter(l => l.trim() && !l.startsWith('```') && !l.startsWith('#'));

    const updateStmt = db.prepare('UPDATE news_articles SET summary = ? WHERE id = ?');
    let count = 0;
    for (let i = 0; i < Math.min(articles.length, lines.length); i++) {
      const summary = lines[i].trim().slice(0, 300);
      if (summary) { updateStmt.run(summary, articles[i].id); count++; }
    }

    console.log('[summarizer] Done:', count, 'articles summarized');
    return { summarized: count };
  } catch (err) {
    console.error('[summarizer] Error:', err.message);
    return { summarized: 0, error: err.message };
  }
}

module.exports = { summarizePending };
