/**
 * gupaio-agent — 投研中台 入口
 * Express + WebSocket 服务器，监听 3456 端口
 */

const path = require('path');
const fs = require('fs');

// 加载 .env 文件（零依赖）
try {
  const envPath = path.join(__dirname, '..', '.env');
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split('\n').forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (key && val) process.env[key] = val; // .env 强制覆盖
    }
  });
  console.log('[env] Loaded .env');
} catch (e) { console.warn('[env] .env load skipped:', e.message); }

const express    = require('express');
const http       = require('http');
const { WebSocketServer } = require('ws');

const stocksRoutes   = require('./routes/stocks');
const newsRoutes     = require('./routes/news');
const analysisRoutes = require('./routes/analysis');
const bigshotsRoutes = require('./routes/bigshots');
const aiRoutes       = require('./routes/ai');
const quantRoutes    = require('./routes/quant');
const tradingRoutes  = require('./routes/trading');
const tradesRoutes   = require('./routes/trades');
const knowledgeRoutes = require('./routes/knowledge');
const { getEngine }  = require('./services/live-engine');
const { getConfig }  = require('./config/trading-config');
const { fetchAllPrices } = require('./scrapers/prices');
const { getCachedNews, onNewsUpdate } = require('./scrapers/news');

const PORT = 3456;
const app  = express();

// ── 中间件 ────────────────────────────────────────────
app.use(express.json());

// 独立 AI 问答页面（用于内网穿透）
app.get('/ai-qa', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'client', 'ai-qa-standalone.html'));
});

// 静态文件服务 — client/ 目录
const clientDir = path.join(__dirname, '..', 'client');
app.use(express.static(clientDir));

// ── REST API 路由 ─────────────────────────────────────
app.use('/api/v1/stocks',   stocksRoutes);
app.use('/api/v1/news',     newsRoutes);
app.use('/api/v1/analyze',  analysisRoutes);
app.use('/api/v1/bigshots', bigshotsRoutes);
app.use('/api/v1/ai',       aiRoutes);
app.use('/api/v1/quant',    quantRoutes);
app.use('/api/v1/trading',  tradingRoutes);
app.use('/api/v1/trades',   tradesRoutes);
app.use('/api/v1/knowledge', knowledgeRoutes);

// 系统状态
app.get('/api/v1/status', (req, res) => {
  res.json({
    success: true,
    data: {
      uptime: process.uptime(),
      startedAt: app.locals.startedAt,
      watchlist: require('./scrapers/prices').WATCHLIST,
    },
  });
});

// ── HTTP + WebSocket 服务器 ───────────────────────────
const server = http.createServer(app);
const wss    = new WebSocketServer({ server, path: '/ws' });

// 广播函数 — 挂到 app.locals 供路由使用
const broadcast = (msg) => {
  const data = JSON.stringify(msg);
  wss.clients.forEach((client) => {
    if (client.readyState === 1) client.send(data);
  });
};
app.locals.broadcast = broadcast;

// 注册新闻更新回调 — 自动抓取后广播给所有 WS 客户端
onNewsUpdate((items) => {
  broadcast({ type: 'news_update', data: items });
});

// ── 实盘交易引擎 ────────────────────────────────────
// 初始化引擎并挂载 WS 广播回调
const tradingEngine = getEngine();
const tradingCfg = getConfig();
tradingEngine.init(tradingCfg);

tradingEngine.onSignal = (signal) => {
  broadcast({ type: 'trading_signal', data: signal });
};

tradingEngine.onPositionUpdate = (data) => {
  broadcast({ type: 'trading_position', data });
};

tradingEngine.onAccountUpdate = (status) => {
  broadcast({ type: 'trading_account', data: status });
};

app.locals.tradingEngine = tradingEngine;

// WebSocket 连接处理
wss.on('connection', (ws, req) => {
  console.log(`[ws] client connected (total: ${wss.clients.size})`);

  // 客户端订阅消息
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'subscribe' && msg.symbol) {
        ws._subscribedSymbol = msg.symbol.toUpperCase();
        console.log(`[ws] client subscribed to ${ws._subscribedSymbol}`);
      }
      // 实盘订阅
      if (msg.type === 'subscribe_trading') {
        ws._subscribedTrading = true;
        console.log('[ws] client subscribed to trading feed');
        // 立即推送当前状态
        const status = tradingEngine.getStatus();
        ws.send(JSON.stringify({ type: 'trading_account', data: status }));
      }
    } catch (_) { /* ignore malformed messages */ }
  });

  ws.on('close', () => {
    console.log(`[ws] client disconnected (total: ${wss.clients.size})`);
  });

  // 发送欢迎消息
  ws.send(JSON.stringify({ type: 'connected', message: '已连接到 gupaio-agent 实时数据流' }));
});

// ── 定时推送行情快照 (每 30s) ────────────────────────
async function pushMarketSnapshot() {
  try {
    const data = await fetchAllPrices();
    broadcast({ type: 'market_snapshot', data });
  } catch (err) {
    console.error('[snapshot] error:', err.message);
  }
}

// 首次抓取新闻 + 启动定时器
async function initData() {
  try {
    // 初始化新闻缓存
    const { fetchLatestNews } = require('./scrapers/news');
    await fetchLatestNews();
    console.log('[init] news cache populated');
  } catch (err) {
    console.error('[init] news fetch error:', err.message);
  }
}

// ── 启动 ──────────────────────────────────────────────
app.locals.startedAt = new Date().toISOString();

// 先启动服务器，后台异步抓取新闻（避免阻塞）
server.listen(PORT, () => {
  console.log(`\n🦞 gupaio-agent MVP 已启动`);
  console.log(`   HTTP:      http://localhost:${PORT}`);
  console.log(`   WebSocket: ws://localhost:${PORT}/ws`);
  console.log(`   行情快照:  每 30s 推送一次\n`);

  // 每 30 秒推送行情快照
  setInterval(pushMarketSnapshot, 30_000);
  // 立即推送一次
  pushMarketSnapshot();

  // 后台异步初始化新闻缓存
  initData();
});
