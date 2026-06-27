# gupaio-agent — 投研中台 Build 指令

## 项目定位
一个轻量、极简（Ponytail 哲学）的智能投研中台。
- 不使用重型框架（纯 HTML/JS/CSS 前端，轻 Node.js 后端）
- 能直接调用标准库就用标准库
- 先跑 MVP，再逐步迭代

---

## 架构

```
gupaio-agent/
├── server/              # Node.js 后端
│   ├── index.js         # 入口：Express + WebSocket 服务器
│   ├── routes/
│   │   ├── stocks.js    # 行情相关 API
│   │   ├── news.js      # 新闻相关 API
│   │   └── analysis.js  # 分析相关 API（调用 LLM）
│   ├── services/
│   │   └── analyzer.js  # 分析调度逻辑
│   └── scrapers/
│       ├── news.js      # 新闻爬虫（通用）
│       └── prices.js    # 行情数据拉取
├── client/
│   ├── index.html       # 主入口/导航
│   ├── dashboard.html   # 仪表盘（行情总览/持仓/新闻/风险状态）
│   ├── css/
│   │   └── style.css    # 样式
│   └── js/
│       └── app.js       # 前端逻辑（WebSocket 连接 + 动态渲染）
├── data/                # 静态数据缓存（JSON）
├── package.json
└── README.md
```

## 端口约定
- HTTP: 3456
- WebSocket: ws://localhost:3456/ws

---

## 数据流

```
┌─────────────┐     ┌───────────────┐     ┌──────────────┐
│ 爬虫/行情源   │ ──→ │  Server 后端    │ ──→ │  Web 看板     │
│ (定时拉取)   │     │ (处理/缓存/分析)│     │ (实时推送)    │
└─────────────┘     └───────┬───────┘     └──────────────┘
                            │
                     ┌──────▼──────┐
                     │  OpenClaw LLM │  ← 你在这里跟我对话
                     │  (分析引擎)   │
                     └──────────────┘
```

---

## 第一阶段 MVP 需求

### 后端 (server/)

#### 1. Express 服务器 + WebSocket
- 监听 3456 端口
- 静态文件服务（client/ 目录）
- `ws://localhost:3456/ws` WebSocket 端点
- REST API 前缀：`/api/v1/`

#### 2. 行情数据 API (routes/stocks.js)
- `GET /api/v1/stocks/:symbol/price` — 返回单只股票的当前价格
- 数据来源：优先 Yahoo Finance 非官方 API (无需 key) 或查模拟数据；
  如果外部请求不可用，使用缓存/模拟数据让系统先跑起来！

#### 3. 分析接口 (routes/analysis.js)
- `POST /api/v1/analyze` — 接受 `{ symbol: "NVDA", type: "technical" }`
- 返回结构化的分析结果（技术面指标、支撑阻力位等）

#### 4. 新闻聚合 (routes/news.js)
- `GET /api/v1/news` — 返回已缓存的新闻列表
- `POST /api/v1/news/fetch` — 触发手动抓取
- 数据来源：可用的新闻 RSS / API

#### 5. WebSocket 实时推送
- 服务器定期（每 30s）推送行情快照：`{ type: "market_snapshot", data: [...] }`
- 客户端可订阅特定 symbol

### 前端 (client/)

#### 1. index.html — 导航页
- 简洁布局，三个主要入口：📊 仪表盘 / 📰 新闻 / 📈 分析
- 显示当前系统状态（运行时间、数据更新时间）

#### 2. dashboard.html — 主仪表盘
四个卡片区域：
- **行情面板**：显示监控的 7 只股票（AAPL, TSLA, NVDA, MSFT, AMZN, GOOGL, ORCL），每只显示：代码、当前价格、涨跌幅、涨跌色
- **新闻流**：最近 10 条新闻摘要（从后端推送）
- **分析面板**：最近的分析结果展示
- **风控状态**：预留区域（空状态标注"风控模块即将上线"）

#### 3. 样式 (css/style.css)
- 暗色主题（深色背景 #1a1b2e 系）
- 简洁卡片风格，数据优先
- 涨红色 / 跌绿色（美股习惯：绿跌红涨）

#### 4. 前端 JS (js/app.js)
- WebSocket 客户端连接
- 接收到 market_snapshot 时更新行情面板
- 接收到 news_update 时追加到新闻流
- 简单的实时时钟显示

---

## 技术选型

| 层面 | 选择 | 理由 |
|------|------|------|
| 后端框架 | Express | 最轻量，标准库级别 |
| WebSocket | ws 库 | 原生，零依赖 |
| 前端 | 纯 HTML/JS/CSS | 无框架，零构建 |
| 图表（可选） | Chart.js CDN | 轻量，CDN 加载 |
| 数据缓存 | 内存 + JSON 文件 | MVP 无需数据库 |
| 行情数据 | Yahoo Finance 非官方 API / 模拟数据 | 免费可用 |

---

## 初始化步骤

1. `cd C:\Users\16691\Desktop\gupaio-agent`
2. `npm init -y`
3. `npm install express ws`
4. 创建 server/ 和 client/ 目录结构
5. 依次实现：server/index.js → routes → services → client HTML/JS
6. `node server/index.js` 启动，打开 http://localhost:3456

---

## 注意事项 (Ponytail 原则)

- ❌ 不要提前做"未来可能需要"的功能
- ✅ 只做 MVP 明确需要的功能
- ❌ 不要引入数据库，MVP 用内存存数据就够了
- ✅ 外部 API 请求失败时用模拟数据让系统先跑通
- ❌ 不要写测试，不需要 CI/CD
- ✅ 代码尽量少，注释尽量清
- 启动命令：`node server/index.js`
- 完成后在 README.md 中写明启动方式

---

## 这个系统的主人叫 eblert陈
## 我是他的 AI 助手（打工虾 🦞），负责分析，你负责搭平台
## 这个项目的根目录是 C:\Users\16691\Desktop\gupaio-agent
