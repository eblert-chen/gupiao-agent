/**
 * 分析调度逻辑 — 技术面分析 / 基本面分析
 * MVP 阶段使用基于价格的简单计算 + LLM 类分析模板
 */

const { fetchPrice } = require('../scrapers/prices');

/**
 * 技术面分析
 * 基于当前价格计算模拟的技术指标
 */
function technicalAnalysis(priceData) {
  const { price } = priceData;

  // 模拟的支撑/阻力位（基于当前价格 ± 百分比）
  const support1 = +(price * 0.97).toFixed(2);
  const support2 = +(price * 0.94).toFixed(2);
  const resistance1 = +(price * 1.03).toFixed(2);
  const resistance2 = +(price * 1.06).toFixed(2);

  // 简单的模拟指标
  const rsi = +(30 + Math.random() * 40).toFixed(1); // 30-70
  const macd = +(Math.random() * 6 - 3).toFixed(2);  // -3 to +3
  const volumeRatio = +(0.7 + Math.random() * 1.3).toFixed(2);

  // 生成趋势判断
  let trend = 'sideways';
  let confidence = 'medium';
  if (rsi > 60 && macd > 0) {
    trend = 'bullish';
    confidence = rsi > 68 ? 'high' : 'medium';
  } else if (rsi < 40 && macd < 0) {
    trend = 'bearish';
    confidence = rsi < 32 ? 'high' : 'medium';
  }

  return {
    type: 'technical',
    symbol: priceData.symbol,
    currentPrice: price,
    indicators: {
      rsi,
      macd,
      volumeRatio,
    },
    levels: {
      support:    [support1, support2],
      resistance: [resistance1, resistance2],
    },
    trend: { direction: trend, confidence },
    summary: generateTechnicalSummary(priceData.symbol, trend, rsi, support1, resistance1),
  };
}

function generateTechnicalSummary(symbol, trend, rsi, support, resistance) {
  const trendMap = {
    bullish:  '看涨 —— 技术指标显示多头趋势，RSI 位于强势区间。',
    bearish:  '看跌 —— 技术指标偏空，RSI 显示超卖风险。',
    sideways: '横盘整理 —— 价格在区间内波动，无明确方向。',
  };
  return `${symbol} ${trendMap[trend]}
支撑位 $${support} / 阻力位 $${resistance}，RSI(14) = ${rsi}`;
}

/**
 * 基本面分析模板
 * MVP 阶段返回预设的基本面评估
 */
function fundamentalAnalysis(priceData) {
  const { symbol, price } = priceData;

  const profiles = {
    AAPL:  { pe: 28.5, marketCap: '2.8T', sector: '科技硬件', rating: 'Strong Buy',   summary: '苹果生态系统壁垒深厚，服务收入持续增长，现金储备充足。' },
    TSLA:  { pe: 55.2, marketCap: '780B', sector: '新能源汽车', rating: 'Hold',        summary: '特斯拉 FSD 和 Robotaxi 是未来增长引擎，但短期交付增速放缓。' },
    NVDA:  { pe: 68.1, marketCap: '2.2T', sector: '半导体',     rating: 'Strong Buy',   summary: 'AI 芯片需求爆发式增长，数据中心收入占比超 80%，护城河极深。' },
    MSFT:  { pe: 35.8, marketCap: '3.1T', sector: '软件/云',    rating: 'Strong Buy',   summary: 'Azure + OpenAI 生态领先，企业 SaaS 粘性极强。' },
    AMZN:  { pe: 42.3, marketCap: '1.9T', sector: '电商/云',    rating: 'Buy',          summary: 'AWS 增长企稳，零售业务效率持续优化，广告成为新增长极。' },
    GOOGL: { pe: 24.6, marketCap: '1.7T', sector: '互联网广告', rating: 'Buy',          summary: '搜索广告基本盘稳固，Gemini 模型追赶加速，云业务持续盈利。' },
    ORCL:  { pe: 22.1, marketCap: '350B', sector: '企业软件',   rating: 'Hold',         summary: 'OCI 云基础设施快速增长，数据库业务转型 SaaS 进度待观察。' },
  };

  const profile = profiles[symbol] || {
    pe: +(10 + Math.random() * 50).toFixed(1),
    marketCap: 'N/A',
    sector: 'N/A',
    rating: 'Hold',
    summary: '暂无深度基本面分析数据。',
  };

  return {
    type: 'fundamental',
    symbol,
    currentPrice: price,
    fundamentals: profile,
    summary: `[${symbol}] ${profile.summary} PE: ${profile.pe}, 行业: ${profile.sector}, 共识评级: ${profile.rating}`,
  };
}

/**
 * 综合入口：按类型调度分析
 */
async function analyze(symbol, type = 'technical') {
  const priceData = await fetchPrice(symbol);

  if (type === 'fundamental') {
    return fundamentalAnalysis(priceData);
  }
  // 默认 technical
  return technicalAnalysis(priceData);
}

module.exports = { analyze };
