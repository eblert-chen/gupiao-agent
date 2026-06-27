/**
 * AI 分析 Prompt 模板
 * 四种分析类型：market-research / earnings-review / sentiment-summary / comprehensive
 */

/**
 * 行业研究与竞争格局分析
 */
function marketResearchPrompt(ticker, context) {
  const { price, news, bigshots } = context;
  const newsTitles = (news || []).slice(0, 10).map(n => `- [${n.sentiment || 'neutral'}] ${n.title}`).join('\n');
  const bigshotViews = (bigshots || []).map(b => `- ${b.author}: "${b.quote}"`).join('\n');

  return `你是一名资深美股行业分析师。请针对 ${ticker}（当前价格: $${price || 'N/A'}）进行深入的行业研究分析。

## 近期新闻
${newsTitles || '暂无近期新闻数据'}

## 大佬观点
${bigshotViews || '暂无大佬观点数据'}

## 请从以下四个维度输出分析（用中文，Markdown 格式）：

### 1. 竞争格局
- 该公司在所属行业中的市场地位
- 主要竞争对手及相对优劣势
- 市场份额趋势

### 2. 核心驱动因素
- 推动业务增长的关键变量（技术/产品/政策/需求等）
- 这些驱动因素当前是加速还是减速

### 3. 近期关键事件
- 结合上面提供的新闻，提炼出最重要的 3-5 个近期事件
- 每个事件对股价的潜在影响方向及程度

### 4. 行业风险点
- 行业层面的系统性风险
- 公司特定的风险因素
- 需要持续跟踪的先行指标

请给出客观、数据驱动的分析，避免笼统表述。每个要点都提供具体论据或数据支撑。`;
}

/**
 * 财报回顾与展望分析
 */
function earningsReviewPrompt(ticker, context) {
  const { price, news, bigshots } = context;
  const newsTitles = (news || []).slice(0, 10).map(n => `- [${n.sentiment || 'neutral'}] ${n.title}`).join('\n');
  const bigshotViews = (bigshots || []).map(b => `- ${b.author}: "${b.quote}"`).join('\n');

  return `你是一名买方分析师，专注于美股科技股的财报分析。请针对 ${ticker}（当前价格: $${price || 'N/A'}）进行财报深度回顾。

## 近期新闻
${newsTitles || '暂无近期新闻数据'}

## 大佬观点
${bigshotViews || '暂无大佬观点数据'}

## 请从以下四个维度输出分析（用中文，Markdown 格式）：

### 1. 核心指标回顾
- 基于你掌握的最新季度数据，列出营收、EPS、毛利率、运营利润率等关键指标
- 同比/环比变化趋势
- 与过去 4 个季度的趋势对比

### 2. 市场预期对比
- 实际业绩 vs 分析师一致预期的差异
- 哪些指标超预期？哪些低于预期？
- 财报后股价反应的逻辑分析

### 3. 管理层指引
- 下季度/全年指引内容
- 指引是保守还是激进
- 管理层在电话会上的语气和重点（信心程度）

### 4. 下季度展望
- 下季度需要重点关注的指标
- 可能超预期或低于预期的风险点
- 机构持仓变化趋势

请结合你掌握的最新公开信息进行分析，标注信息的时间范围。对于不确定的数据，注明"基于公开信息推测"。`;
}

/**
 * 市场情绪与观点汇总
 */
function sentimentSummaryPrompt(ticker, context) {
  const { price, news, bigshots } = context;
  const newsTitles = (news || []).map(n => `- [${n.sentiment || 'neutral'}] ${n.title}`).join('\n');
  const bigshotViews = (bigshots || []).map(b => `- ${b.author} (${b.title || ''}): "${b.quote}"`).join('\n');

  return `你是一名市场情绪分析师。请针对 ${ticker}（当前价格: $${price || 'N/A'}）进行情绪与观点汇总分析。

## 全量新闻（含情绪标签）
${newsTitles || '暂无新闻数据'}

## 大佬观点
${bigshotViews || '暂无大佬观点数据'}

## 请从以下四个维度输出分析（用中文，Markdown 格式）：

### 1. 情绪统计
- 利好/利空/中性新闻的数量和占比统计
- 情绪的时间趋势（最近几天是变好还是变坏）
- 与历史平均情绪的偏离程度

### 2. 大佬观点汇总
- 综合整理各位大佬的核心立场（看多/看空/中性）
- 各方的主要论点是什么
- 最有说服力的观点及理由

### 3. 主要争议点
- 市场对该股票最大的分歧在哪里
- 多头和空头各自的逻辑链条
- 哪些假设最容易被证伪

### 4. 情绪拐点预判
- 当前情绪处于什么阶段（过度乐观/过度悲观/中性）
- 可能触发情绪转向的催化剂
- 情绪与基本面是否背离

注意：情绪分析是对市场参与主体情绪的客观描述，不构成买卖建议。`;
}

/**
 * 综合分析（整合以上三种）
 */
function comprehensivePrompt(ticker, context) {
  const { price, news, bigshots } = context;
  const newsTitles = (news || []).slice(0, 15).map(n => `- [${n.sentiment || 'neutral'}] ${n.title}`).join('\n');
  const bigshotViews = (bigshots || []).map(b => `- ${b.author} (${b.title || ''}): "${b.quote}"`).join('\n');

  return `你是一名对冲基金分析师，需要对 ${ticker}（当前价格: $${price || 'N/A'}）进行全方位的投资研究综合评估。

## 近期新闻
${newsTitles || '暂无近期新闻数据'}

## 大佬观点
${bigshotViews || '暂无大佬观点数据'}

## 请从以下维度输出一份完整的综合分析报告（用中文，Markdown 格式）：

### 1. 行业与竞争概览
- 核心业务与市场地位
- 竞争护城河评估
- 行业趋势与公司战略匹配度

### 2. 财务健康度
- 关键财务指标评估
- 与同行业公司的横向对比
- 现金流与资本配置效率

### 3. 多空逻辑对比
采用以下格式：
| 多头逻辑 | 空头逻辑 | 评判 |
|---------|---------|------|
| ... | ... | ... |

至少列出 4-5 组多空逻辑对比

### 4. 情绪与市场预期
- 当前市场情绪定位
- 一致预期的风险在哪
- 哪些因素可能改变当前叙事

### 5. 关键观察点
- 未来 3-6 个月最重要的 3-5 个观察指标
- 每个观察点的影响权重和预期方向
- 建议的跟踪频率

### 6. 风险提示
- 黑天鹅/灰犀牛风险
- 估值风险
- 政策/监管风险
- 技术/竞争替代风险

请尽量客观全面，多空兼顾。每个判断都提供支撑逻辑。最后用一两句话总结你的核心判断。

⚠️ 免责声明：以上分析仅供参考，不构成投资建议。投资有风险，入市需谨慎。`;
}

/**
 * 根据分析类型获取对应的 system prompt
 * @param {'market-research'|'earnings-review'|'sentiment-summary'|'comprehensive'} type
 * @param {string} ticker
 * @param {{ price?: number, news?: any[], bigshots?: any[] }} context
 * @returns {string}
 */
function buildPrompt(type, ticker, context = {}) {
  switch (type) {
    case 'market-research':
      return marketResearchPrompt(ticker, context);
    case 'earnings-review':
      return earningsReviewPrompt(ticker, context);
    case 'sentiment-summary':
      return sentimentSummaryPrompt(ticker, context);
    case 'comprehensive':
      return comprehensivePrompt(ticker, context);
    default:
      return comprehensivePrompt(ticker, context);
  }
}

/**
 * 分析类型中文标签
 */
const TYPE_LABELS = {
  'market-research': '行业研究',
  'earnings-review': '财报分析',
  'sentiment-summary': '情绪汇总',
  'comprehensive': '综合分析',
};

module.exports = { buildPrompt, TYPE_LABELS };
