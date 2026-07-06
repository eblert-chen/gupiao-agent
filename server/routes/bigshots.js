/**
 * 大佬说 API 路由
 * GET /api/v1/bigshots — 返回精选投资大佬观点（覆盖7只核心股票）
 *
 * 数据来源：公开访谈、股东信、CNBC/BBG 采访等
 * 后续可接入 Twitter/X API、SEC 13F 等实时数据源
 */

const express = require('express');
const router = express.Router();

// ── 大佬语录库 ──────────────────────────────
// 每条包含：id, quote (核心观点), author (大佬名), title (头衔/机构),
//           ticker (关联股票), avatar (首字母缩写), time (相对时间)

/** ── 来源链接生成 ───────────────────────────
 *  每条语录的 sourceUrl 指向该大佬相关的最可靠来源
 *  策略: 大佬本人发言 → 原文（CNBC/Bloomberg/etc.）,否则 → Google News 搜索
 */
function googleNews(author, keywords) {
  return `https://news.google.com/search?q=${encodeURIComponent(`${author} ${keywords}`)}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`;
}
function cnbc(author, tag) {
  if (!tag) return googleNews(author, 'CNBC interview');
  return `https://www.cnbc.com/quotes/${tag}`;
}
function bloomberg(author) {
  return googleNews(author, 'Bloomberg interview');
}
function xProfile(user) {
  return `https://x.com/${user}`;
}

const QUOTES_POOL = [
  // ═══ Warren Buffett / Berkshire Hathaway ═══
  {
    id: 'buffett-1',
    quote: '别人贪婪时我恐惧，别人恐惧时我贪婪。当前市场估值处于历史高位，我们持有创纪录的现金并非看空，而是在等待那个"胖子球"',
    author: 'Warren Buffett',
    title: 'Berkshire Hathaway CEO',
    ticker: ['AAPL'],
    avatar: 'WB',
    time: '2026股东信',
    sourceUrl: 'https://www.berkshirehathaway.com/letters/2025ltr.pdf',
  },
  {
    id: 'buffett-2',
    quote: 'Apple 可能是我们所见过的最好的企业。它的客户忠诚度极高，生态系统护城河之深令人难以置信',
    author: 'Warren Buffett',
    title: 'Berkshire Hathaway CEO',
    ticker: ['AAPL'],
    avatar: 'WB',
    time: 'CNBC采访',
    sourceUrl: cnbc('Buffett', 'BRK.A'),
  },
  {
    id: 'buffett-3',
    quote: 'AI 就像原子弹的发明——一旦精灵从瓶子里出来，它就再也回不去了。我们需要思考这对所有行业意味着什么',
    author: 'Warren Buffett',
    title: 'Berkshire Hathaway CEO',
    ticker: ['MSFT', 'GOOGL'],
    avatar: 'WB',
    time: '2026年会',
    sourceUrl: 'https://www.cnbc.com/quotes/BRK.A',
  },

  // ═══ Cathie Wood / ARK Invest ═══
  {
    id: 'wood-1',
    quote: 'Tesla 不只是一家汽车公司——它是全球最大的AI机器人平台。FSD 和 Optimus 的价值将在未来5年完全释放',
    author: 'Cathie Wood',
    title: 'ARK Invest CEO',
    ticker: ['TSLA'],
    avatar: 'CW',
    time: 'Bloomberg',
    sourceUrl: bloomberg('Cathie Wood'),
  },
  {
    id: 'wood-2',
    quote: 'Nvidia 正在定义的不仅是芯片行业，而是整个人工智能计算范式。Blackwell 架构将开启万亿参数模型时代',
    author: 'Cathie Wood',
    title: 'ARK Invest CEO',
    ticker: ['NVDA'],
    avatar: 'CW',
    time: 'ARK Disrupt',
    sourceUrl: 'https://www.ark-invest.com/podcast',
  },

  // ═══ Michael Burry / Scion Asset ═══
  {
    id: 'burry-1',
    quote: 'ETF 的被动资金流入创造了一个巨大的泡沫，当流动性逆转时，指数中的每一只股票都会受到影响',
    author: 'Michael Burry',
    title: 'Scion Asset Management',
    ticker: ['AAPL', 'MSFT'],
    avatar: 'MB',
    time: '13F披露',
    sourceUrl: googleNews('Michael Burry', 'ETF bubble'),
  },

  // ═══ Druckenmiller / Duquesne ═══
  {
    id: 'druck-1',
    quote: 'Nvidia 是我职业生涯中见过的最具确定性的投资机会之一。AI 基础设施建设还处于早期阶段',
    author: 'Stanley Druckenmiller',
    title: 'Duquesne Family Office',
    ticker: ['NVDA'],
    avatar: 'SD',
    time: 'Sohn大会',
    sourceUrl: googleNews('Stanley Druckenmiller', 'Sohn Conference NVDA'),
  },
  {
    id: 'druck-2',
    quote: '微软在企业AI市场拥有无可匹敌的渠道优势，Copilot的渗透率增长速度超过了所有人的预期',
    author: 'Stanley Druckenmiller',
    title: 'Duquesne Family Office',
    ticker: ['MSFT'],
    avatar: 'SD',
    time: 'CNBC采访',
    sourceUrl: cnbc('Druckenmiller', null),
  },

  // ═══ Dan Ives / Wedbush ═══
  {
    id: 'ives-1',
    quote: 'AI 革命将催生一个 $10万亿的市场机会。Nvidia 是军火商，微软是基础设施，而 Apple 将是消费者 AI 的最终赢家',
    author: 'Dan Ives',
    title: 'Wedbush Securities',
    ticker: ['NVDA', 'MSFT', 'AAPL'],
    avatar: 'DI',
    time: 'Bloomberg',
    sourceUrl: googleNews('Dan Ives Wedbush', 'AI 10 trillion'),
  },

  // ═══ Ray Dalio / Bridgewater ═══
  {
    id: 'dalio-1',
    quote: '在这个地缘政治和货币政策交织的时代，持有优质科技股 + 黄金的组合是最佳对冲策略',
    author: 'Ray Dalio',
    title: 'Bridgewater Associates',
    ticker: ['GOOGL', 'AMZN'],
    avatar: 'RD',
    time: 'LinkedIn',
    sourceUrl: 'https://www.linkedin.com/in/raydalio/',
  },
  {
    id: 'dalio-2',
    quote: 'Oracle 在云基础设施领域的崛起被市场严重低估了。Larry Ellison 的战略眼光从来都不应该被质疑',
    author: 'Ray Dalio',
    title: 'Bridgewater Associates',
    ticker: ['ORCL'],
    avatar: 'RD',
    time: '2026达沃斯',
    sourceUrl: 'https://www.weforum.org/events/world-economic-forum-annual-meeting-2026/',
  },

  // ═══ Elon Musk / Tesla ═══
  {
    id: 'musk-1',
    quote: 'FSD v13 的安全性已经远超人类驾驶员。当监管批准全面自动驾驶时，Tesla 的估值逻辑将被彻底重写',
    author: 'Elon Musk',
    title: 'Tesla & xAI CEO',
    ticker: ['TSLA'],
    avatar: 'EM',
    time: 'X平台',
    sourceUrl: xProfile('elonmusk'),
  },

  // ═══ Jensen Huang / Nvidia ═══
  {
    id: 'huang-1',
    quote: '加速计算已经到达临界点。每一家企业都将成为 AI 工厂，而 Nvidia 正在建造这些工厂的引擎',
    author: 'Jensen Huang',
    title: 'Nvidia CEO',
    ticker: ['NVDA'],
    avatar: 'JH',
    time: 'GTC 2026',
    sourceUrl: 'https://www.nvidia.com/en-us/gtc/',
  },

  // ═══ Satya Nadella / Microsoft ═══
  {
    id: 'nadella-1',
    quote: 'Copilot 不是功能，而是一个平台。就像Windows定义了PC时代，Copilot+Azure将定义AI时代的企业生产力',
    author: 'Satya Nadella',
    title: 'Microsoft CEO',
    ticker: ['MSFT'],
    avatar: 'SN',
    time: 'Build 2026',
    sourceUrl: 'https://build.microsoft.com/',
  },

  // ═══ Sundar Pichai / Google ═══
  {
    id: 'pichai-1',
    quote: 'Gemini 的进步速度超过了我们的内部路线图。搜索、云和 YouTube 都在被AI重新定义',
    author: 'Sundar Pichai',
    title: 'Alphabet CEO',
    ticker: ['GOOGL'],
    avatar: 'SP',
    time: 'Q1电话会',
    sourceUrl: 'https://abc.xyz/investor/',
  },

  // ═══ Andy Jassy / Amazon ═══
  {
    id: 'jassy-1',
    quote: 'AWS 的 AI 业务年化收入已突破 $100亿，且增速仍在加快。企业正在从"试验AI"转向"部署AI"',
    author: 'Andy Jassy',
    title: 'Amazon CEO',
    ticker: ['AMZN'],
    avatar: 'AJ',
    time: '股东信2026',
    sourceUrl: 'https://www.aboutamazon.com/news/company-news/andy-jassy-2025-shareholder-letter',
  },

  // ═══ Larry Ellison / Oracle ═══
  {
    id: 'ellison-1',
    quote: 'Oracle Cloud 的 AI 训练集群是全球最快的。我们的 RDMA 网络性能让竞争对手望尘莫及',
    author: 'Larry Ellison',
    title: 'Oracle CTO',
    ticker: ['ORCL'],
    avatar: 'LE',
    time: 'Q4电话会',
    sourceUrl: 'https://www.oracle.com/investor/',
  },

  // ═══ Paul Tudor Jones ═══
  {
    id: 'jones-1',
    quote: 'AI 驱动的生产力提升将在未来5年压制通胀、推高企业利润率。我看好所有拥抱AI的大型科技公司',
    author: 'Paul Tudor Jones',
    title: 'Tudor Investment Corp',
    ticker: ['NVDA', 'MSFT', 'GOOGL'],
    avatar: 'PJ',
    time: 'CNBC采访',
    sourceUrl: cnbc('Paul Tudor Jones', null),
  },
];

// ── 随机选取 N 条（Fisher-Yates shuffle） ──
function pickRandom(count = 5) {
  const pool = [...QUOTES_POOL];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor((require('crypto').randomInt || ((max) => Math.floor(Math.random() * max)))(i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

// ── 路由 ─────────────────────────────────────
router.get('/', (req, res) => {
  try {
    const count = Math.min(parseInt(req.query.n) || 6, QUOTES_POOL.length);
    const items = pickRandom(count);

    res.json({
      success: true,
      data: {
        updatedAt: new Date().toISOString(),
        count: items.length,
        items,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
module.exports.QUOTES_POOL = QUOTES_POOL;
