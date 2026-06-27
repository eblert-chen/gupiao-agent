/**
 * 内置简单回测引擎 (JavaScript)
 * 不依赖 QuantDinger 的 buggy indicator API
 * 只支持 3 个策略：MA金叉、RSI、布林带
 */

const STRATEGIES = {
  'ma-crossover': {
    name: 'MA 金叉/死叉',
    description: '50日均线上穿200日均线买入，下穿卖出',
    defaultParams: { short: 50, long: 200 },
    defaultTimeframe: '1D',
    run: (klines, params) => {
      const short = parseInt(params.short) || 50;
      const long = parseInt(params.long) || 200;
      if (klines.length < long + 1) return null;

      const closes = klines.map(k => k.close);
      const maShort = sma(closes, short);
      const maLong = sma(closes, long);

      let position = 0; // 0=空仓, 1=持多
      let trades = [];
      let equity = []; // 每日权益

      for (let i = long; i < klines.length; i++) {
        const date = klines[i].time;
        const price = klines[i].close;

        if (i > long) {
          const prevCross = maShort[i-1] > maLong[i-1];
          const currCross = maShort[i] > maLong[i];

          // 金叉买入
          if (!prevCross && currCross && position === 0) {
            trades.push({ date, type: 'buy', price });
            position = 1;
          }
          // 死叉卖出
          if (prevCross && !currCross && position === 1) {
            trades.push({ date, type: 'sell', price });
            position = 0;
          }
        }
      }

      // 平最后一仓
      if (position === 1) {
        trades.push({ date: klines[klines.length-1].time, type: 'sell', price: klines[klines.length-1].close });
        position = 0;
      }

      return { trades, closes, prices: klines.map(k => k.close) };
    }
  },

  'rsi-reversal': {
    name: 'RSI 超买超卖',
    description: 'RSI < 30 超卖买入，RSI > 70 超买卖出',
    defaultParams: { period: 14, oversold: 30, overbought: 70 },
    defaultTimeframe: '1D',
    run: (klines, params) => {
      const period = parseInt(params.period) || 14;
      const oversold = parseFloat(params.oversold) || 30;
      const overbought = parseFloat(params.overbought) || 70;

      if (klines.length < period * 2) return null;

      const closes = klines.map(k => k.close);
      const rsiValues = calcRSI(closes, period);

      let position = 0;
      let trades = [];

      for (let i = period * 2; i < klines.length; i++) {
        const date = klines[i].time;
        const price = klines[i].close;

        if (rsiValues[i] < oversold && position === 0) {
          trades.push({ date, type: 'buy', price });
          position = 1;
        } else if (rsiValues[i] > overbought && position === 1) {
          trades.push({ date, type: 'sell', price });
          position = 0;
        }
      }

      if (position === 1) {
        trades.push({ date: klines[klines.length-1].time, type: 'sell', price: klines[klines.length-1].close });
      }

      return { trades, closes, prices: klines.map(k => k.close) };
    }
  },

  'bollinger-bounce': {
    name: '布林带反弹',
    description: '价格触及下轨买入，触及上轨卖出',
    defaultParams: { period: 20, std: 2 },
    defaultTimeframe: '1D',
    run: (klines, params) => {
      const period = parseInt(params.period) || 20;
      const stdMult = parseFloat(params.std) || 2;

      if (klines.length < period + 1) return null;

      const closes = klines.map(k => k.close);
      const ma = sma(closes, period);
      const bb = calcBollinger(closes, period, stdMult);

      let position = 0;
      let trades = [];

      for (let i = period; i < klines.length; i++) {
        const date = klines[i].time;
        const price = klines[i].close;

        // 下轨买入
        if (price <= bb.lower[i] && position === 0) {
          trades.push({ date, type: 'buy', price });
          position = 1;
        }
        // 上轨卖出
        else if (price >= bb.upper[i] && position === 1) {
          trades.push({ date, type: 'sell', price });
          position = 0;
        }
      }

      if (position === 1) {
        trades.push({ date: klines[klines.length-1].time, type: 'sell', price: klines[klines.length-1].close });
      }

      return { trades, closes, prices: klines.map(k => k.close) };
    }
  }
};

// ── 指标函数 ──────────────────────────

function sma(data, period) {
  const result = new Array(data.length).fill(NaN);
  for (let i = period - 1; i < data.length; i++) {
    let sum = 0;
    for (let j = 0; j < period; j++) sum += data[i - j];
    result[i] = sum / period;
  }
  return result;
}

function calcRSI(data, period) {
  const changes = [];
  for (let i = 1; i < data.length; i++) changes.push(data[i] - data[i-1]);

  const gains = changes.map(c => c > 0 ? c : 0);
  const losses = changes.map(c => c < 0 ? -c : 0);

  const avgGain = sma(gains, period);
  const avgLoss = sma(losses, period);

  const rsi = new Array(data.length).fill(50);
  for (let i = period; i < data.length; i++) {
    if (avgLoss[i] === 0) {
      rsi[i] = 100;
    } else {
      const rs = avgGain[i] / avgLoss[i];
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }
  return rsi;
}

function calcBollinger(data, period, stdMult) {
  const ma = sma(data, period);
  const upper = new Array(data.length).fill(NaN);
  const lower = new Array(data.length).fill(NaN);

  for (let i = period - 1; i < data.length; i++) {
    let sumSq = 0;
    for (let j = 0; j < period; j++) sumSq += Math.pow(data[i - j] - ma[i], 2);
    const std = Math.sqrt(sumSq / period);
    upper[i] = ma[i] + stdMult * std;
    lower[i] = ma[i] - stdMult * std;
  }

  return { upper, lower, ma };
}

// ── 回测函数 ──────────────────────────

/**
 * 对单个策略+K线执行回测，返回结果指标
 */
function runBacktest(ticker, strategyId, params, klines, initialCapital = 10000) {
  const strategy = STRATEGIES[strategyId];
  if (!strategy) return null;

  const result = strategy.run(klines, params);
  if (!result || !result.trades || result.trades.length === 0) {
    return {
      totalReturn: 0, annualReturn: 0, maxDrawdown: 0,
      sharpeRatio: 0, winRate: 0, profitFactor: 0,
      totalTrades: 0, totalProfit: 0, totalCommission: 0
    };
  }

  // 计算交易结果
  let capital = initialCapital;
  let position = 0; // 当前持仓股数
  let totalProfit = 0;
  let wins = 0, losses = 0;
  let peakCapital = initialCapital;
  let maxDrawdown = 0;
  let dailyReturns = [];
  let buyPrice = 0;

  for (const t of result.trades) {
    if (t.type === 'buy') {
      position = Math.floor(capital / t.price * 0.98); // 留 2% 作为滑点/手续费
      buyPrice = t.price;
    } else if (t.type === 'sell' && position > 0) {
      const sellValue = position * t.price * 0.998; // 扣除 0.2% 手续费
      const cost = position * buyPrice;
      const pnl = sellValue - cost;
      totalProfit += pnl;
      capital = capital - cost + sellValue;

      if (pnl > 0) wins++;
      else losses++;

      const returnRate = (sellValue - cost) / cost;
      dailyReturns.push(returnRate);

      if (capital > peakCapital) peakCapital = capital;
      const dd = (peakCapital - capital) / peakCapital;
      if (dd > maxDrawdown) maxDrawdown = dd;

      position = 0;
    }
  }

  const totalTrades = wins + losses;
  const totalReturn = ((capital - initialCapital) / initialCapital) * 100;
  const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const avgWin = wins > 0 ? dailyReturns.filter(r => r > 0).reduce((a,b) => a+b, 0) / wins : 0;
  const avgLoss = losses > 0 ? Math.abs(dailyReturns.filter(r => r < 0).reduce((a,b) => a+b, 0) / losses) : 0;
  const profitFactor = avgLoss > 0 ? (winRate > 0 ? wins * avgWin / (losses * avgLoss) : 0) : totalTrades > 0 ? wins : 0;

  // 夏普比率简化版
  const avgReturn = dailyReturns.length > 0 ? dailyReturns.reduce((a,b) => a+b, 0) / dailyReturns.length : 0;
  const variance = dailyReturns.length > 0 ? dailyReturns.map(r => Math.pow(r - avgReturn, 2)).reduce((a,b) => a+b, 0) / dailyReturns.length : 0;
  const stdDev = Math.sqrt(variance);
  const sharpeRatio = stdDev > 0 ? (avgReturn / stdDev) * Math.sqrt(dailyReturns.length) : 0;

  const totalCommission = totalTrades * 2 * 0.002 * initialCapital; // 粗略估算

  return {
    totalReturn: parseFloat(totalReturn.toFixed(2)),
    annualReturn: parseFloat((totalReturn / (klines.length / 252)).toFixed(2)),
    maxDrawdown: parseFloat((maxDrawdown * 100).toFixed(2)),
    sharpeRatio: parseFloat(sharpeRatio.toFixed(2)),
    winRate: parseFloat(winRate.toFixed(2)),
    profitFactor: parseFloat(profitFactor.toFixed(2)),
    totalTrades,
    totalProfit: parseFloat(totalProfit.toFixed(2)),
    totalCommission: parseFloat(totalCommission.toFixed(2))
  };
}

module.exports = { STRATEGIES, runBacktest };
