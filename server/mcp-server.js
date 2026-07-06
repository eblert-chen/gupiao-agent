/**
 * MCP (Model Context Protocol) Server
 * 为 Claude Code / Cursor 等 AI Agent 提供知识库查询能力
 *
 * 协议: JSON-RPC 2.0 over stdio
 * 启动: node server/mcp-server.js
 *
 * Claude Code 配置 (.claude/mcp.json):
 * {
 *   "mcpServers": {
 *     "gupaio-knowledge": {
 *       "command": "node",
 *       "args": ["server/mcp-server.js"]
 *     }
 *   }
 * }
 */

const readline = require('readline');
const { searchNews, getStats } = require('./services/knowledge-db');

// ── 工具定义 ────────────────────────────────

const TOOLS = [
  {
    name: 'search_news',
    description: '全文检索新闻知识库。支持中文和英文关键词，可按标的、情绪、来源筛选。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词' },
        ticker: { type: 'string', description: '股票代码筛选, 如 NVDA, AAPL' },
        sentiment: { type: 'string', enum: ['positive', 'negative', 'neutral'] },
        limit: { type: 'number', description: '返回数量, 默认10' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_news_stats',
    description: '获取新闻知识库的聚合统计信息, 包括各标的新闻数量、情绪分布、来源分布。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_latest_news',
    description: '获取最新的新闻, 可按标的筛选。',
    inputSchema: {
      type: 'object',
      properties: {
        ticker: { type: 'string', description: '股票代码筛选' },
        limit: { type: 'number', description: '返回数量, 默认10' },
      },
    },
  },
];

// ── JSON-RPC 处理 ────────────────────────────

function handleRequest(msg) {
  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0', id: msg.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'gupaio-knowledge', version: '1.0.0' },
      },
    };
  }

  if (msg.method === 'tools/list') {
    return { jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } };
  }

  if (msg.method === 'tools/call') {
    const { name, arguments: args } = msg.params;
    try {
      let result;
      switch (name) {
        case 'search_news': {
          const r = searchNews({ q: args.query || '', ticker: args.ticker, sentiment: args.sentiment, limit: args.limit || 10 });
          result = { articles: r.articles.map(a => ({ title: a.title, source: a.source, tickers: a.tickers, sentiment: a.sentiment, summary: a.summary, url: a.url })), total: r.total };
          break;
        }
        case 'get_news_stats': {
          result = getStats();
          break;
        }
        case 'get_latest_news': {
          const r = searchNews({ ticker: args.ticker, limit: args.limit || 10 });
          result = { articles: r.articles.map(a => ({ title: a.title, source: a.source, tickers: a.tickers, sentiment: a.sentiment, summary: a.summary })), total: r.total };
          break;
        }
        default:
          return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Unknown tool: ' + name } };
      }
      return {
        jsonrpc: '2.0', id: msg.id,
        result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
      };
    } catch (err) {
      return { jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: err.message } };
    }
  }

  if (msg.method === 'notifications/initialized') {
    return null; // no response for notifications
  }

  return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
}

// ── Stdio 通信 ───────────────────────────────
// MCP JSON-RPC 协议：每行一条完整 JSON 消息

const rl = readline.createInterface({ input: process.stdin, terminal: false });
let pendingBuffer = '';

rl.on('line', (line) => {
  // 尝试直接解析当前行
  try {
    const msg = JSON.parse(line);
    const response = handleRequest(msg);
    if (response) {
      process.stdout.write(JSON.stringify(response) + '\n');
    }
    pendingBuffer = ''; // 重置
    return;
  } catch (_) {
    // 当前行不是完整 JSON，可能是多行消息的开始
  }

  // 累积多行（兼容不规范的客户端）
  pendingBuffer += (pendingBuffer ? '\n' : '') + line;
  try {
    const msg = JSON.parse(pendingBuffer);
    const response = handleRequest(msg);
    if (response) {
      process.stdout.write(JSON.stringify(response) + '\n');
    }
    pendingBuffer = ''; // 成功解析后重置
  } catch (_) {
    // 仍不完整，等待更多数据
  }
});

rl.on('close', () => process.exit(0));

// 日志输出到 stderr（不干扰 stdio JSON-RPC 通信）
console.error('[mcp] gupaio-knowledge MCP server started');
