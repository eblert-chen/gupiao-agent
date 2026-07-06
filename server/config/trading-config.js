/**
 * 交易配置管理
 * API Key 仅存内存，不落盘。可通过环境变量预置。
 */
const config = {
  mode: 'paper',           // 'paper' | 'live'
  exchange: 'binance',
  apiKey: process.env.BINANCE_API_KEY || '',
  secret: process.env.BINANCE_SECRET || '',
  paperCapital: 10000,     // 模拟盘初始资金
  maxPositionPct: 0.2,     // 单笔最大仓位 20%
  maxDrawdownPct: 0.3,     // 最大回撤熔断 30%
  stopLossPct: 0.05,       // 止损 5%
  takeProfitPct: 0.15,     // 止盈 15%
};

function getConfig() {
  return { ...config };
}

function updateConfig(updates = {}) {
  if (updates.mode && !['paper', 'live'].includes(updates.mode)) {
    throw new Error('Mode must be "paper" or "live"');
  }
  // 切换到实盘需要 API Key
  if (updates.mode === 'live' && !config.apiKey && !updates.apiKey) {
    throw new Error('Live mode requires API key. Set apiKey and secret first.');
  }
  Object.assign(config, updates);
  return getConfig();
}

module.exports = { getConfig, updateConfig };
