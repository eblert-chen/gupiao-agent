# 🦞 gupaio-agent — 轻量智能投研中台

> Ponytail 哲学：极简、无框架、先跑 MVP 再迭代。

## 快速启动

```bash
# 安装依赖
npm install

# 启动服务
npm start
# 或
node server/index.js
```

然后打开 **http://localhost:3456**

## 项目结构

```
gupaio-agent/
├── server/
│   ├── index.js            # Express + WebSocket 入口 (端口 3456)
│   ├── routes/
│   │   ├── stocks.js       # 行情 API
│   │   ├── news.js         # 新闻 API
│   │   └── analysis.js     # 分析 API
│   ├── services/
│   │   └── analyzer.js     # 技术面/基本面分析
│   └── scrapers/
│       ├── prices.js       # 行情数据拉取 (Yahoo Finance)
│       └── news.js         # 新闻爬虫
├── client/
│   ├── index.html          # 导航页
│   ├── dashboard.html      # 主仪表盘
│   ├── css/style.css       # 暗色主题样式
│   └── js/app.js           # 前端逻辑 (WebSocket + 动态渲染)
├── data/                   # 静态数据缓存
└── package.json
```

## API 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v1/stocks/:symbol/price` | 单只股票实时价格 |
| GET | `/api/v1/stocks` | 全部监控股票快照 |
| GET | `/api/v1/news` | 缓存的新闻列表 |
| POST | `/api/v1/news/fetch` | 手动触发新闻抓取 |
| POST | `/api/v1/analyze` | 分析股票（技术面/基本面） |
| GET | `/api/v1/status` | 系统运行状态 |
| WS | `/ws` | WebSocket 实时推送 |

## 监控标的

AAPL · TSLA · NVDA · MSFT · AMZN · GOOGL · ORCL

## 技术栈

- **后端**: Express + ws (WebSocket)
- **前端**: 纯 HTML/CSS/JS (零框架)
- **数据**: 内存缓存 + JSON 文件
- **行情**: Yahoo Finance 非官方 API → 模拟数据降级
- **主题**: 暗色 (#1a1b2e)，美股涨红跌绿

## 设计原则 (Ponytail)

- ❌ 不提前做"未来可能需要"的功能
- ✅ 只做 MVP 明确需要的
- ❌ 不引入数据库
- ✅ 外部 API 失败时用模拟数据先跑通
- ❌ 不写测试，无 CI/CD
- ✅ 代码尽量少，注释尽量清

---

*Built for **eblert陈** by AI 打工虾 🦞*
