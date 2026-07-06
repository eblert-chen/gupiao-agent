/**
 * Live Trading Engine — 实时策略交易引擎
 * 支持币安现货+合约，模拟盘/实盘双模式
 */
const ccxt = require('ccxt');
const { insertTrade, insertTradeGroup } = require('./db');

// ── 策略定义（增量版本，适配逐K线处理）────────────────

/**
 * MA 金叉/死叉策略
 * 维护两个 SMA 滚动窗口，逐K线检测穿越
 */
class MACrossoverStrategy {
  constructor(params) {
    this.shortPeriod = parseInt(params.short) || 50;
    this.longPeriod = parseInt(params.long) || 200;
    this.shortWindow = [];
    this.longWindow = [];
    this.prevShortAboveLong = null; // 上根K线的MA关系
  }

  /** 喂入一根新K线，返回信号或 null */
  feed(candle) {
    const price = candle.close;
    this.shortWindow.push(price);
    this.longWindow.push(price);
    if (this.shortWindow.length > this.shortPeriod) this.shortWindow.shift();
    if (this.longWindow.length > this.longPeriod) this.longWindow.shift();

    // 数据不足
    if (this.longWindow.length < this.longPeriod) return null;

    const shortMA = this.shortWindow.reduce((a, b) => a + b, 0) / this.shortWindow.length;
    const longMA = this.longWindow.reduce((a, b) => a + b, 0) / this.longWindow.length;
    const currAbove = shortMA > longMA;

    let signal = null;
    if (this.prevShortAboveLong !== null) {
      if (!this.prevShortAboveLong && currAbove) {
        signal = { action: 'buy', price, reason: `金叉: MA${this.shortPeriod}(${shortMA.toFixed(4)}) 上穿 MA${this.longPeriod}(${longMA.toFixed(4)})` };
      } else if (this.prevShortAboveLong && !currAbove) {
        signal = { action: 'sell', price, reason: `死叉: MA${this.shortPeriod}(${shortMA.toFixed(4)}) 下穿 MA${this.longPeriod}(${longMA.toFixed(4)})` };
      }
    }
    this.prevShortAboveLong = currAbove;
    return signal;
  }

  reset() {
    this.shortWindow = [];
    this.longWindow = [];
    this.prevShortAboveLong = null;
  }

  /** 返回当前状态，供引擎在预热后生成初始信号 */
  getState() {
    if (this.longWindow.length < this.longPeriod) return { ready: false };
    const shortMA = this.shortWindow.reduce((a, b) => a + b, 0) / this.shortWindow.length;
    const longMA = this.longWindow.reduce((a, b) => a + b, 0) / this.longWindow.length;
    return {
      ready: true,
      shortPeriod: this.shortPeriod,
      longPeriod: this.longPeriod,
      shortMA,
      longMA,
      prevShortAboveLong: this.prevShortAboveLong,
    };
  }
}

/**
 * RSI 超买超卖策略
 * 使用 Wilder's Smoothing 计算 RSI，检测阈值穿越
 */
class RSIReversalStrategy {
  constructor(params) {
    this.period = parseInt(params.period) || 14;
    this.oversold = parseFloat(params.oversold) || 30;
    this.overbought = parseFloat(params.overbought) || 70;
    this.prevClose = null;
    this.avgGain = 0;
    this.avgLoss = 0;
    this.prices = [];
    this.rsi = 50;
  }

  feed(candle) {
    const price = candle.close;
    this.prices.push(price);

    // 初始化阶段 — 收集足够数据后首次计算
    if (this.prices.length <= this.period + 1) {
      if (this.prices.length === this.period + 1) {
        let gains = 0, losses = 0;
        for (let i = 1; i < this.prices.length; i++) {
          const diff = this.prices[i] - this.prices[i - 1];
          if (diff > 0) gains += diff;
          else losses -= diff;
        }
        this.avgGain = gains / this.period;
        this.avgLoss = losses / this.period;
        this.rsi = this.avgLoss === 0 ? 100 : 100 - 100 / (1 + this.avgGain / this.avgLoss);
      }
      return null;
    }

    // Wilder's Smoothing
    const diff = price - (this.prices[this.prices.length - 2] || price);
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    this.avgGain = (this.avgGain * (this.period - 1) + gain) / this.period;
    this.avgLoss = (this.avgLoss * (this.period - 1) + loss) / this.period;
    this.rsi = this.avgLoss === 0 ? 100 : 100 - 100 / (1 + this.avgGain / this.avgLoss);

    // 裁剪价格缓存
    if (this.prices.length > this.period * 3) this.prices = this.prices.slice(-this.period * 2);

    let signal = null;
    if (this.rsi < this.oversold) {
      signal = { action: 'buy', price, reason: `RSI超卖: RSI(${this.period})=${this.rsi.toFixed(1)} < ${this.oversold}` };
    } else if (this.rsi > this.overbought) {
      signal = { action: 'sell', price, reason: `RSI超买: RSI(${this.period})=${this.rsi.toFixed(1)} > ${this.overbought}` };
    }
    return signal;
  }

  reset() {
    this.prices = [];
    this.avgGain = 0;
    this.avgLoss = 0;
    this.rsi = 50;
  }
}

/**
 * 布林带反弹策略
 * 维护滚动窗口，检测价格触及上下轨
 */
class BollingerBounceStrategy {
  constructor(params) {
    this.period = parseInt(params.period) || 20;
    this.stdMult = parseFloat(params.std) || 2;
    this.window = [];
  }

  feed(candle) {
    const price = candle.close;
    this.window.push(price);
    if (this.window.length > this.period) this.window.shift();
    if (this.window.length < this.period) return null;

    const ma = this.window.reduce((a, b) => a + b, 0) / this.period;
    const variance = this.window.reduce((s, v) => s + Math.pow(v - ma, 2), 0) / this.period;
    const std = Math.sqrt(variance);
    const upper = ma + this.stdMult * std;
    const lower = ma - this.stdMult * std;

    let signal = null;
    if (price <= lower) {
      signal = { action: 'buy', price, reason: `触及下轨: 价格=${price.toFixed(4)} ≤ 下轨=${lower.toFixed(4)}` };
    } else if (price >= upper) {
      signal = { action: 'sell', price, reason: `触及上轨: 价格=${price.toFixed(4)} ≥ 上轨=${upper.toFixed(4)}` };
    }
    return signal;
  }

  reset() {
    this.window = [];
  }
}

// ── 策略工厂 ─────────────────────────────────────
const STRATEGY_FACTORY = {
  'ma-crossover': (params) => new MACrossoverStrategy(params),
  'rsi-reversal': (params) => new RSIReversalStrategy(params),
  'bollinger-bounce': (params) => new BollingerBounceStrategy(params),
};

// ── 实盘引擎 ─────────────────────────────────────

class LiveTradingEngine {
  constructor() {
    this.mode = 'paper';           // 'paper' | 'live'
    this.exchange = null;          // CCXT Binance 实例
    this.strategies = new Map();   // id → { id, strategy, symbol, timeframe, params, position, trades, createdAt }
    this.signalHistory = [];       // 最近 200 条信号
    this.wsConnections = new Map(); // symbol:timeframe → { watchLoop, close }
    this._running = false;
    this._lastPrices = new Map();  // symbol → 最新价格（供 getPositions 计算未实现盈亏）
    this._mockMomentum = new Map(); // symbol → 动量（按symbol隔离，避免多策略价格联动）

    // 模拟盘账户
    this.paperAccount = {
      initialCapital: 10000,
      balance: 10000,        // 可用 USDT
      totalEquity: 10000,
      peakEquity: 10000,       // 权益峰值，用于计算回撤
      maxDrawdown: 0,          // 历史最大回撤百分比
      realizedPnl: 0,
      positions: new Map(),
      trades: [],
    };

    // 风控参数
    this.maxPositionPct = 0.2;   // 单笔最大仓位 20%
    this.stopLossPct = 0.05;     // 止损 5%
    this.takeProfitPct = 0.15;   // 止盈 15%

    // 事件回调
    this.onSignal = null;
    this.onPositionUpdate = null;
    this.onAccountUpdate = null;
  }

  /** 初始化交易所连接 */
  init(config = {}) {
    const apiKey = config.apiKey || process.env.BINANCE_API_KEY || '';
    const secret = config.secret || process.env.BINANCE_SECRET || '';
    this.mode = config.mode || 'paper';

    // 风控参数
    if (config.maxPositionPct) this.maxPositionPct = config.maxPositionPct;
    if (config.stopLossPct) this.stopLossPct = config.stopLossPct;
    if (config.takeProfitPct) this.takeProfitPct = config.takeProfitPct;

    const exchangeConfig = {
      enableRateLimit: true,
      options: { defaultType: 'spot' },
    };

    if (apiKey && secret) {
      exchangeConfig.apiKey = apiKey;
      exchangeConfig.secret = secret;
    }

    try {
      this.exchange = new ccxt.binance(exchangeConfig);
      console.log('[live-engine] Exchange initialized (mode:', this.mode, ')');
    } catch (err) {
      console.error('[live-engine] Failed to initialize exchange:', err.message);
      // 降级：无 API Key 时仍可运行模拟盘（公开 WebSocket 数据）
      if (this.mode === 'paper') {
        this.exchange = new ccxt.binance({ enableRateLimit: true });
      }
    }
    return this;
  }

  /** 启动一个策略 */
  async startStrategy(id, symbol, timeframe, params = {}) {
    if (this.strategies.has(id)) {
      throw new Error(`Strategy ${id} is already running`);
    }

    const Factory = STRATEGY_FACTORY[id];
    if (!Factory) {
      throw new Error(`Unknown strategy: ${id}. Available: ${Object.keys(STRATEGY_FACTORY).join(', ')}`);
    }

    const instance = Factory(params);
    const normalizedSymbol = symbol.toUpperCase().replace('/', '');
    const tf = timeframe || '15m';

    const entry = {
      id,
      strategy: instance,
      symbol: normalizedSymbol,
      timeframe: tf,
      params,
      position: false,          // 当前是否有持仓
      entryPrice: 0,
      entryTime: null,
      trades: [],
      createdAt: new Date().toISOString(),
      stopLossPrice: 0,         // 止损价
      takeProfitPrice: 0,       // 止盈价
    };

    this.strategies.set(id, entry);

    // 启动数据流
    await this._startKlineStream(id, normalizedSymbol, tf);

    console.log(`[live-engine] Strategy ${id} started on ${normalizedSymbol} ${tf} (maxPos=${this.maxPositionPct}, SL=${this.stopLossPct}, TP=${this.takeProfitPct})`);
    this._emitStatus();
    return entry;
  }

  /** 停止策略 */
  stopStrategy(id) {
    const entry = this.strategies.get(id);
    if (!entry) throw new Error(`Strategy ${id} not found`);

    // 平掉持仓
    if (entry.position) {
      this._closePosition(id, entry.symbol, 'strategy_stopped');
    }

    // 关闭数据流
    this._stopKlineStream(id);
    this.strategies.delete(id);

    console.log(`[live-engine] Strategy ${id} stopped`);
    this._emitStatus();
  }

  /** 停止所有策略 */
  stopAll() {
    for (const id of this.strategies.keys()) {
      try { this.stopStrategy(id); } catch (_) { /* ignore */ }
    }
  }

  // ── K线数据流 ─────────────────────────────────

  // 内置模拟价格基准（当 Binance 不可达时使用）
  _mockPrices = {
    BTCUSDT: 87500, ETHUSDT: 4200, BNBUSDT: 620,
    SOLUSDT: 180, XRPUSDT: 2.3, ADAUSDT: 0.85,
    DOGEUSDT: 0.25, AVAXUSDT: 35, DOTUSDT: 12, LINKUSDT: 22,
  };

  _useMockData = false; // 标记是否降级到模拟数据

  async _startKlineStream(strategyId, symbol, timeframe) {
    const key = `${symbol}:${timeframe}`;

    if (this.wsConnections.has(key)) {
      console.log(`[live-engine] Reusing existing WS for ${key}`);
      return;
    }

    console.log(`[live-engine] Starting data stream for ${symbol} ${timeframe}`);

    let closed = false;
    const close = () => { closed = true; };
    this.wsConnections.set(key, { close });

    // 检查 Binance 是否可达
    let binanceAvailable = false;
    try {
      await this.exchange.fetchTime();
      binanceAvailable = true;
      console.log('[live-engine] Binance API reachable');
    } catch (e) {
      console.warn('[live-engine] Binance unreachable, using simulated data:', e.message);
      this._useMockData = true;
    }

    const watchLoop = async () => {
      // ── 历史数据预热 ──
      const historicalCandles = [];
      if (binanceAvailable) {
        try {
          const ohlcv = await this.exchange.fetchOHLCV(symbol, timeframe, undefined, 500);
          for (const c of ohlcv) {
            historicalCandles.push({ time: c[0], close: c[4] });
          }
          console.log(`[live-engine] Pre-loaded ${historicalCandles.length} real candles for ${symbol}`);
        } catch (err) {
          console.warn(`[live-engine] Failed to fetch historical data: ${err.message}, using mock`);
          binanceAvailable = false;
          this._useMockData = true;
        }
      }

      // 降级：生成模拟历史数据（加入趋势+震荡，确保策略能触发信号）
      if (!binanceAvailable || historicalCandles.length === 0) {
        const basePrice = this._mockPrices[symbol] || 100;
        const now = Date.now();
        const tfMs = this._getTimeframeMs(timeframe);
        // 用正弦波 + 随机噪声模拟价格，产生清晰的趋势和反转
        for (let i = 499; i >= 0; i--) {
          const t = now - i * tfMs;
          // 正弦波周期约 200 根K线，振幅 ±5%
          const sine = Math.sin(i / 200 * Math.PI * 2) * 0.05;
          const noise = (Math.random() - 0.5) * 0.01; // ±0.5% 噪声
          const p = basePrice * (1 + sine + noise);
          historicalCandles.push({ time: t, close: +p.toFixed(2) });
        }
        console.log(`[live-engine] Generated ${historicalCandles.length} mock candles for ${symbol} at ~${basePrice}`);
      }

      // 预热策略
      for (const entry of this.strategies.values()) {
        if (entry.symbol === symbol && entry.timeframe === timeframe) {
          entry.strategy.reset();
          for (const candle of historicalCandles) {
            entry.strategy.feed(candle);
          }
          console.log(`[live-engine] Strategy ${entry.id} pre-warmed with ${historicalCandles.length} candles`);

          // 预热后：基于当前 MA 状态，立即产生初始开仓信号，让账户有变动
          const state = entry.strategy.getState ? entry.strategy.getState() : null;
          if (state && state.prevShortAboveLong !== null && state.ready) {
            const lastCandle = historicalCandles[historicalCandles.length - 1];
            const mockSignal = {
              action: state.prevShortAboveLong ? 'buy' : 'sell',
              price: lastCandle.close,
              reason: `初始信号: MA${state.shortPeriod}(${state.shortMA?.toFixed(4)}) ${state.prevShortAboveLong ? '>' : '<'} MA${state.longPeriod}(${state.longMA?.toFixed(4)})`,
            };
            this._handleSignal(entry, mockSignal);
            console.log(`[live-engine] Initial signal for ${entry.id}: ${mockSignal.action} @ ${mockSignal.price}`);
          }
        }
      }

      // ── 实时循环 ──
      const interval = this._getPollInterval(timeframe);
      let lastPrice = historicalCandles.length > 0
        ? historicalCandles[historicalCandles.length - 1].close
        : (this._mockPrices[symbol] || 100);

      while (!closed) {
        try {
          let price, timestamp;

          if (binanceAvailable) {
            try {
              const ticker = await this.exchange.fetchTicker(symbol);
              price = ticker.last;
              timestamp = ticker.timestamp || Date.now();
              lastPrice = price;
            } catch (e) {
              // 单次请求失败，用模拟数据
              binanceAvailable = false;
              this._useMockData = true;
              console.warn(`[live-engine] Binance ticker failed, switching to mock: ${e.message}`);
              price = this._generateMockTick(lastPrice, symbol);
              timestamp = Date.now();
            }
          } else {
            price = this._generateMockTick(lastPrice, symbol);
            timestamp = Date.now();
          }

          lastPrice = price;
          this._lastPrices.set(symbol, price); // 记录最新价格供 getPositions 使用
          const candle = { time: timestamp, close: price };

          for (const entry of this.strategies.values()) {
            if (entry.symbol === symbol && entry.timeframe === timeframe) {
              // 先检查止盈止损
              if (entry.position) {
                const slHit = entry.stopLossPrice > 0 && price <= entry.stopLossPrice;
                const tpHit = entry.takeProfitPrice > 0 && price >= entry.takeProfitPrice;
                if (slHit || tpHit) {
                  const reason = slHit
                    ? `止损触发: 价格=${price.toFixed(4)} ≤ 止损价=${entry.stopLossPrice.toFixed(4)}`
                    : `止盈触发: 价格=${price.toFixed(4)} ≥ 止盈价=${entry.takeProfitPrice.toFixed(4)}`;
                  this._handleSignal(entry, { action: 'sell', price, reason });
                }
              }
              const signal = entry.strategy.feed(candle);
              if (signal) {
                this._handleSignal(entry, signal);
              }
            }
          }
        } catch (e) {
          if (!closed) console.error(`[live-engine] Loop error for ${symbol}:`, e.message);
        }

        await this._sleep(interval);
      }
    };

    watchLoop().catch(err => console.error(`[live-engine] Watch loop crashed:`, err.message));
  }

  /** 生成模拟价格波动 — 带趋势，确保策略能产生信号（按symbol隔离动量） */
  _generateMockTick(lastPrice, symbol) {
    const volatility = 0.015; // 1.5% 波动
    // 按 symbol 隔离动量，避免多策略价格联动
    if (!this._mockMomentum.has(symbol)) {
      let m = (Math.random() - 0.5) * 2;
      if (Math.abs(m) < 0.3) m = 0.5; // 保底
      this._mockMomentum.set(symbol, m);
    }
    let momentum = this._mockMomentum.get(symbol);
    // 70% 概率延续趋势，30% 反转
    if (Math.random() > 0.3) {
      momentum += (Math.random() - 0.5) * 0.4;
    } else {
      momentum = (Math.random() - 0.5) * 2;
    }
    this._mockMomentum.set(symbol, momentum);
    const change = momentum * volatility * lastPrice;
    const newPrice = +(lastPrice + change).toFixed(2);
    return Math.max(newPrice, 1);
  }

  /** timeframe 字符串转毫秒 */
  _getTimeframeMs(tf) {
    const map = {
      '1m': 60000, '5m': 300000, '15m': 900000, '30m': 1800000,
      '1h': 3600000, '4h': 14400000, '1d': 86400000, '1D': 86400000,
    };
    return map[tf] || 60000;
  }

  _stopKlineStream(strategyId) {
    // 检查是否还有其他策略使用相同 symbol+timeframe
    const entry = this.strategies.get(strategyId);
    if (!entry) return;
    const key = `${entry.symbol}:${entry.timeframe}`;
    let stillNeeded = false;
    for (const [id, e] of this.strategies) {
      if (id !== strategyId && `${e.symbol}:${e.timeframe}` === key) {
        stillNeeded = true;
        break;
      }
    }
    if (!stillNeeded) {
      const conn = this.wsConnections.get(key);
      if (conn) {
        conn.close();
        this.wsConnections.delete(key);
        console.log(`[live-engine] Closed WS for ${key}`);
      }
    }
  }

  _getPollInterval(timeframe) {
    const map = {
      '1m': 10000, '5m': 15000, '15m': 30000, '30m': 45000,
      '1h': 60000, '4h': 120000, '1d': 300000, '1D': 300000,
    };
    return map[timeframe] || 30000;
  }

  // ── 信号处理 ──────────────────────────────────

  _handleSignal(entry, signal) {
    const now = new Date().toISOString();
    const sigObj = {
      id: `sig-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      strategyId: entry.id,
      strategyName: entry.id,
      symbol: entry.symbol,
      timeframe: entry.timeframe,
      action: signal.action,
      price: signal.price,
      reason: signal.reason,
      mode: this.mode,
      timestamp: now,
      executed: false,
    };

    console.log(`[live-engine] Signal: ${signal.action.toUpperCase()} ${entry.symbol} @ ${signal.price} — ${signal.reason}`);

    // 执行交易
    this._executeSignal(entry, sigObj);

    // 记录
    this.signalHistory.unshift(sigObj);
    if (this.signalHistory.length > 200) this.signalHistory.length = 200;

    // 回调
    if (this.onSignal) this.onSignal(sigObj);
  }

  _executeSignal(entry, sigObj) {
    if (sigObj.action === 'buy' && !entry.position) {
      // 开仓
      const price = sigObj.price;
      const account = this._getAccount();

      // 仓位控制：使用可用资金的 maxPositionPct 比例（默认20%），不再全押
      const availableCapital = account.balance * this.maxPositionPct;
      const qty = availableCapital / price;

      if (qty * price <= 0) {
        console.log(`[live-engine] Insufficient balance for buy (balance=${account.balance}, maxPos=${this.maxPositionPct})`);
        return;
      }

      entry.position = true;
      entry.entryPrice = price;
      entry.entryTime = sigObj.timestamp;
      // 设置止损止盈价
      entry.stopLossPrice = +(price * (1 - this.stopLossPct)).toFixed(4);
      entry.takeProfitPrice = +(price * (1 + this.takeProfitPct)).toFixed(4);

      if (this.mode === 'paper') {
        const cost = qty * price * (1 + this._getFee('buy'));
        this.paperAccount.balance -= cost;
        this.paperAccount.positions.set(entry.symbol, {
          qty, avgPrice: price, side: 'long',
          openedAt: sigObj.timestamp,
        });
      } else {
        // 实盘：通过 CCXT 下单
        this._placeLiveOrder(entry.symbol, 'buy', qty, price);
      }

      sigObj.executed = true;
      sigObj.qty = qty;
      entry.trades.push({ ...sigObj });
      if (entry.trades.length > 200) entry.trades = entry.trades.slice(-200); // 防OOM
      // SQLite 记录买入
      try {
        entry._lastBuyId = sigObj.id;
        entry._lastBuyPrice = price;
        entry._lastBuyTime = sigObj.timestamp;
        entry._lastBuyReason = sigObj.reason;
        insertTrade(sigObj);
      } catch (e) { console.error('[db] insert buy error:', e.message); }
      this._emitPositionUpdate();

    } else if (sigObj.action === 'sell' && entry.position) {
      // 平仓
      const price = sigObj.price;
      const pos = this.paperAccount.positions.get(entry.symbol);
      if (!pos && this.mode === 'paper') return;
      const qty = pos ? pos.qty : 0;

      if (this.mode === 'paper') {
        const revenue = qty * price * (1 - this._getFee('sell'));
        const pnl = revenue - (qty * entry.entryPrice);
        this.paperAccount.balance += revenue;
        this.paperAccount.realizedPnl += pnl;
        this.paperAccount.positions.delete(entry.symbol);
        sigObj.pnl = pnl;
        sigObj.pnlPct = (pnl / (qty * entry.entryPrice)) * 100;
      } else {
        this._placeLiveOrder(entry.symbol, 'sell', qty, price);
      }

      entry.position = false;
      entry.entryPrice = 0;
      entry.stopLossPrice = 0;
      entry.takeProfitPrice = 0;
      sigObj.executed = true;
      sigObj.qty = qty;
      sigObj.entryPrice = entry._lastBuyPrice;
      entry.trades.push({ ...sigObj });
      if (entry.trades.length > 200) entry.trades = entry.trades.slice(-200); // 防OOM
      // SQLite 记录卖出 + 配对生成 trade_group
      try {
        insertTrade(sigObj);
        if (entry._lastBuyId) {
          const buyTime = new Date(entry._lastBuyTime);
          const sellTime = new Date(sigObj.timestamp);
          const holdingMin = Math.round((sellTime - buyTime) / 60000);
          insertTradeGroup({
            id: 'grp-' + entry._lastBuyId,
            strategy_id: entry.id,
            symbol: entry.symbol,
            buy_time: entry._lastBuyTime,
            buy_price: entry._lastBuyPrice,
            sell_time: sigObj.timestamp,
            sell_price: price,
            qty: qty,
            pnl: sigObj.pnl || 0,
            pnl_pct: sigObj.pnlPct || 0,
            holding_minutes: holdingMin,
            buy_reason: entry._lastBuyReason || '',
            sell_reason: sigObj.reason || '',
            created_at: sigObj.timestamp,
          });
          entry._lastBuyId = null;
        }
      } catch (e) { console.error('[db] insert sell error:', e.message); }
      this._emitPositionUpdate();
    }
  }

  _closePosition(strategyId, symbol, reason) {
    const entry = this.strategies.get(strategyId);
    if (!entry || !entry.position) return;

    // 优先用最新缓存价格，避免异步 fetchTicker 静默失败
    const lastPrice = this._lastPrices.get(symbol);
    if (lastPrice) {
      this._handleSignal(entry, {
        action: 'sell',
        price: lastPrice,
        reason: `平仓: ${reason}`,
      });
      return;
    }

    // 缓存无价格时才走 fetchTicker，并正确处理错误
    this.exchange.fetchTicker(symbol).then(ticker => {
      const price = ticker.last;
      this._lastPrices.set(symbol, price);
      this._handleSignal(entry, {
        action: 'sell',
        price,
        reason: `平仓: ${reason}`,
      });
    }).catch(err => {
      console.error(`[live-engine] _closePosition failed for ${symbol}: ${err.message}`);
      // 用开仓价兜底，避免持仓无法平掉
      if (entry.entryPrice > 0) {
        this._handleSignal(entry, {
          action: 'sell',
          price: entry.entryPrice,
          reason: `平仓(兜底开仓价): ${reason}`,
        });
      }
    });
  }

  async _placeLiveOrder(symbol, side, qty, price) {
    try {
      const marketSymbol = symbol.replace(/(.{3})$/, '/$1'); // BTCUSDT → BTC/USDT
      // 市场价单
      const order = await this.exchange.createMarketOrder(marketSymbol, side, qty);
      console.log(`[live-engine] Live order placed: ${side} ${qty} ${symbol} @ ${price}`, order.id);
      return order;
    } catch (err) {
      console.error(`[live-engine] Live order failed:`, err.message);
      throw err;
    }
  }

  _getFee(side) {
    if (this.mode === 'live') return 0.001; // 币安现货 0.1%
    return side === 'buy' ? 0.001 : 0.001;  // 模拟 0.1%
  }

  // ── 账户/状态查询 ──────────────────────────────

  _getAccount() {
    if (this.mode === 'paper') {
      let unrealizedPnl = 0;
      for (const [sym, pos] of this.paperAccount.positions) {
        // 用最新缓存价格计算未实现盈亏
        const currentPrice = this._lastPrices.get(sym) || pos.avgPrice;
        unrealizedPnl += pos.qty * (currentPrice - pos.avgPrice);
      }
      this.paperAccount.totalEquity = this.paperAccount.balance + unrealizedPnl;
      this.paperAccount.unrealizedPnl = unrealizedPnl;

      // 更新峰值和回撤
      if (this.paperAccount.totalEquity > this.paperAccount.peakEquity) {
        this.paperAccount.peakEquity = this.paperAccount.totalEquity;
      }
      const currentDrawdown = this.paperAccount.peakEquity > 0
        ? ((this.paperAccount.peakEquity - this.paperAccount.totalEquity) / this.paperAccount.peakEquity) * 100
        : 0;
      if (currentDrawdown > this.paperAccount.maxDrawdown) {
        this.paperAccount.maxDrawdown = currentDrawdown;
      }

      return {
        mode: 'paper',
        initialCapital: this.paperAccount.initialCapital,
        balance: this.paperAccount.balance,
        totalEquity: this.paperAccount.totalEquity,
        unrealizedPnl,
        realizedPnl: this.paperAccount.realizedPnl,
        totalPnl: this.paperAccount.realizedPnl + unrealizedPnl,
        totalPnlPct: ((this.paperAccount.totalEquity - this.paperAccount.initialCapital) / this.paperAccount.initialCapital) * 100,
        currentDrawdown,
        maxDrawdown: this.paperAccount.maxDrawdown,
      };
    }
    return { mode: 'live', balance: 0, totalEquity: 0, currentDrawdown: 0, maxDrawdown: 0 };
  }

  getStatus() {
    const strategies = [];
    for (const [id, entry] of this.strategies) {
      strategies.push({
        id,
        symbol: entry.symbol,
        timeframe: entry.timeframe,
        params: entry.params,
        position: entry.position,
        entryPrice: entry.entryPrice,
        stopLossPrice: entry.stopLossPrice,
        takeProfitPrice: entry.takeProfitPrice,
        trades: entry.trades.length,
        runningSince: entry.createdAt,
      });
    }
    return {
      mode: this.mode,
      strategies,
      signalCount: this.signalHistory.length,
      account: this._getAccount(),
      risk: {
        maxPositionPct: this.maxPositionPct,
        stopLossPct: this.stopLossPct,
        takeProfitPct: this.takeProfitPct,
      },
    };
  }

  getSignals(limit = 100) {
    return this.signalHistory.slice(0, limit);
  }

  getPositions() {
    if (this.mode === 'paper') {
      const positions = [];
      for (const [symbol, pos] of this.paperAccount.positions) {
        // 用最新缓存价格计算未实现盈亏，而非开仓价
        const currentPrice = this._lastPrices.get(symbol) || pos.avgPrice;
        const unrealizedPnl = pos.qty * (currentPrice - pos.avgPrice);
        positions.push({
          symbol,
          qty: pos.qty,
          avgPrice: pos.avgPrice,
          side: pos.side,
          openedAt: pos.openedAt,
          currentPrice,
          unrealizedPnl: +unrealizedPnl.toFixed(2),
        });
      }
      return positions;
    }
    return [];
  }

  resetPaperAccount(capital = 10000) {
    this.paperAccount = {
      initialCapital: capital,
      balance: capital,
      totalEquity: capital,
      peakEquity: capital,
      maxDrawdown: 0,
      realizedPnl: 0,
      positions: new Map(),
      trades: [],
    };
    this.signalHistory = [];
    this._lastPrices = new Map();
    this._mockMomentum = new Map();
    console.log(`[live-engine] Paper account reset with ${capital}`);
  }

  // ── 事件触发器 ─────────────────────────────────

  _emitStatus() {
    if (this.onAccountUpdate) {
      this.onAccountUpdate(this.getStatus());
    }
  }

  _emitPositionUpdate() {
    if (this.onPositionUpdate) {
      this.onPositionUpdate({
        positions: this.getPositions(),
        account: this._getAccount(),
      });
    }
    this._emitStatus();
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// 单例
let instance = null;
function getEngine() {
  if (!instance) {
    instance = new LiveTradingEngine();
  }
  return instance;
}

module.exports = { LiveTradingEngine, getEngine, STRATEGY_FACTORY };
