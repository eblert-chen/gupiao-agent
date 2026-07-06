/**
 * gupaio-agent — 前端逻辑
 * WebSocket + 动态渲染 + 实盘交易 + 交易记录
 */
(function () {
  'use strict';

  var protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  var wsUrl = protocol + '//' + location.host + '/ws';
  var ws, reconnectTimer, quantLoaded = false, tradingLoaded = false;
  var reconnectDelay = 2000; // 指数退避：2s → 4s → 8s → max 30s

  function connectWS() {
    ws = new WebSocket(wsUrl);
    ws.onopen = function() {
      console.log('[ws] connected');
      updateConnStatus(true);
      reconnectDelay = 2000; // 重置退避
      // 重连后重新订阅实盘
      if (typeof subscribeTrading === 'function') subscribeTrading();
    };
    ws.onmessage = function(e) { try { handleMsg(JSON.parse(e.data)); } catch(_) {} };
    ws.onclose = function() {
      console.log('[ws] disconnected, retrying in ' + (reconnectDelay / 1000) + 's');
      updateConnStatus(false);
      reconnectTimer = setTimeout(connectWS, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 30000); // 指数退避，上限30s
    };
    ws.onerror = function() { ws.close(); };
  }

  function handleMsg(m) {
    if (m.type === 'connected') console.log('[ws]', m.message);
    else if (m.type === 'market_snapshot') updateMarket(m.data);
    else if (m.type === 'news_update') updateNews(m.data);
    else if (m.type === 'trading_signal') handleTradingSignal(m.data);
    else if (m.type === 'trading_position') handleTradingPosition(m.data);
    else if (m.type === 'trading_account') handleTradingAccount(m.data);
  }

  function updateConnStatus(ok) {
    var d = document.querySelector('.status-dot .dot'), t = document.querySelector('.status-dot .status-text');
    if (d) d.style.background = ok ? 'var(--green)' : 'var(--red)';
    if (t) t.textContent = ok ? '已连接' : '重连中...';
  }

  function updateMarket(data) {
    var tb = document.getElementById('stock-tbody'); if (!tb) return;
    tb.innerHTML = (data.quotes || []).map(function(q) {
      var c = q.change >= 0 ? 'up' : 'down', s = q.change >= 0 ? '+' : '';
      return '<tr class="price-flash"><td><span class="symbol">' + q.symbol + '</span></td><td class="price">' + q.price.toLocaleString() + '</td><td class="change ' + c + '">' + s + q.change + '</td><td class="change ' + c + '">' + s + q.changePct + '%</td></tr>';
    }).join('');
    var el = document.getElementById('snapshot-time'); if (el) el.textContent = '更新于 ' + new Date(data.updatedAt).toLocaleTimeString();
  }

  function updateNews(items) {
    var l = document.getElementById('news-list'); if (!l) return;
    var top = items.slice(0, 20);
    if (!top.length) { l.innerHTML = '<li style="text-align:center;color:var(--text-muted);padding:40px;">暂无新闻</li>'; return; }
    l.innerHTML = top.map(function(n) {
      var s = n.sentiment || 'neutral', lb = s === 'positive' ? '利好' : s === 'negative' ? '利空' : '中性';
      var tags = (n.ticker || []).slice(0, 3).map(function(t) { return '<span class="tag ticker-tag">' + t + '</span>'; }).join('');
      var th = n.translatedTitle ? '<span class="news-title-cn">' + n.translatedTitle.replace(/"/g, '&quot;') + '</span>' : '';
      return '<li class="news-item"><a class="news-title" href="' + (n.url || '#') + '" target="_blank" rel="noopener">' + n.title + '</a>' + th + '<span class="news-meta"><span class="news-source">[' + n.source + ']</span><span class="news-time">' + (n.time || '') + '</span>' + tags + '<span class="tag sentiment-tag ' + s + '">' + lb + '</span></span></li>';
    }).join('');
  }

  function updateBigshots(items) {
    var c = document.getElementById('bigshots-cards'); if (!c) return;
    if (!items || !items.length) { c.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:24px;">暂无大佬观点</div>'; return; }
    c.innerHTML = items.map(function(b) {
      var tags = (b.ticker || []).slice(0, 2).map(function(t) { return '<span class="tag ticker-tag">' + t + '</span>'; }).join('');
      var btn = b.sourceUrl ? '<a href="' + b.sourceUrl + '" target="_blank" class="source-link-btn">🔗 原文</a>' : '';
      return '<div class="bigshot-card"><div class="bigshot-avatar">' + (b.avatar || b.author.slice(0, 2).toUpperCase()) + '</div><div class="bigshot-body"><div class="bigshot-quote">"' + b.quote + '"</div><div class="bigshot-footer"><span class="bigshot-author">' + b.author + '</span><span class="bigshot-title-label">' + (b.title || '') + '</span>' + tags + '<span class="bigshot-time">' + (b.time || '') + '</span>' + btn + '</div></div></div>';
    }).join('');
  }

  function updateClock() {
    var el = document.getElementById('live-clock'); if (!el) return;
    el.textContent = new Date().toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  }

  // ── 分析 ──
  var af = document.getElementById('analyze-form');
  if (af) af.addEventListener('submit', function(e) {
    e.preventDefault();
    var sym = document.getElementById('analyze-symbol').value.trim().toUpperCase(), tp = document.getElementById('analyze-type').value;
    var res = document.getElementById('analyze-result'), btn = document.getElementById('analyze-btn');
    if (!sym) return; btn.disabled = true; btn.textContent = '分析中...'; res.innerHTML = '<div style="color:var(--text-muted);text-align:center;padding:40px;">分析中...</div>';
    fetch('/api/v1/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol: sym, type: tp }) })
      .then(function(r) { return r.json(); }).then(function(j) { if (j.success) renderAnalysis(j.data); else res.innerHTML = '<div style="color:var(--red);text-align:center;padding:20px;">错误: ' + j.error + '</div>'; })
      .catch(function(err) { res.innerHTML = '<div style="color:var(--red);text-align:center;padding:20px;">请求失败: ' + err.message + '</div>'; })
      .finally(function() { btn.disabled = false; btn.textContent = '执行分析'; });
  });

  function renderAnalysis(data) {
    var c = document.getElementById('analyze-result'); if (!c) return;
    var tc = 'trend-' + (data.trend ? data.trend.direction : 'sideways');
    if (data.type === 'technical') {
      c.innerHTML = '<div class="analysis-card"><div class="analysis-header"><span class="analysis-symbol">' + data.symbol + '</span><span class="analysis-type">技术分析</span></div><div class="indicators"><div class="indicator"><label>RSI(14)</label><span class="' + tc + '">' + data.indicators.rsi + '</span></div><div class="indicator"><label>MACD</label><span>' + data.indicators.macd + '</span></div><div class="indicator"><label>量比</label><span>' + data.indicators.volumeRatio + '</span></div><div class="indicator"><label>趋势</label><span class="' + tc + '">' + data.trend.direction + '</span></div></div><div class="indicators"><div class="indicator"><label>支撑</label><span>' + data.levels.support[0] + ' / ' + data.levels.support[1] + '</span></div><div class="indicator"><label>阻力</label><span>' + data.levels.resistance[0] + ' / ' + data.levels.resistance[1] + '</span></div></div><div class="analysis-summary">' + data.summary + '</div></div>';
    } else if (data.type === 'fundamental') {
      var f = data.fundamentals;
      c.innerHTML = '<div class="analysis-card"><div class="analysis-header"><span class="analysis-symbol">' + data.symbol + '</span><span class="analysis-type">基本面分析</span></div><div class="indicators"><div class="indicator"><label>PE</label><span>' + f.pe + '</span></div><div class="indicator"><label>市值</label><span>' + f.marketCap + '</span></div><div class="indicator"><label>行业</label><span>' + f.sector + '</span></div><div class="indicator"><label>共识</label><span>' + f.rating + '</span></div></div><div class="analysis-summary">' + data.summary + '</div></div>';
    }
  }

  function renderMarkdown(md) {
    if (!md) return '';
    var h = md.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    h = h.replace(/```(\w*)\n([\s\S]*?)```/g, '<pre class="ai-code-block"><code>' + '$2' + '</code></pre>');
    h = h.replace(/\|(.+)\|\n\|[-| :]+\|\n((?:\|.+\|\n?)*)/g, function(m, hdr, rows) {
      var hs = hdr.split('|').map(function(x) { return x.trim(); }).filter(Boolean).map(function(x) { return '<th>' + x + '</th>'; }).join('');
      var bs = rows.trim().split('\n').map(function(r) { return '<tr>' + r.split('|').map(function(x) { return x.trim(); }).filter(Boolean).map(function(x) { return '<td>' + x + '</td>'; }).join('') + '</tr>'; }).join('');
      return '<table class="ai-table">' + (hs ? '<thead><tr>' + hs + '</tr></thead>' : '') + '<tbody>' + bs + '</tbody></table>';
    });
    h = h.replace(/^#### (.+)$/gm, '<h5 class="ai-h5">' + '$1' + '</h5>');
    h = h.replace(/^### (.+)$/gm, '<h4 class="ai-h4">' + '$1' + '</h4>');
    h = h.replace(/^## (.+)$/gm, '<h3 class="ai-h3">' + '$1' + '</h3>');
    h = h.replace(/^# (.+)$/gm, '<h3 class="ai-h3">' + '$1' + '</h3>');
    h = h.replace(/\*\*(.+?)\*\*/g, '<strong>' + '$1' + '</strong>');
    h = h.replace(/^- (.+)$/gm, '<li>' + '$1' + '</li>');
    h = h.replace(/((?:<li>.*<\/li>\n?)+)/g, '<ul class="ai-list">' + '$1' + '</ul>');
    h = h.replace(/^---$/gm, '<hr class="ai-hr">');
    h = h.replace(/\n\n+/g, '</p><p class="ai-p">'); h = '<p class="ai-p">' + h + '</p>';
    h = h.replace(/<p class="ai-p"><\/p>/g, ''); h = h.replace(/<p class="ai-p">(\s*)<h/g, '<h');
    h = h.replace(/<\/h(\d)>(\s*)<\/p>/g, '</h' + '$1' + '>'); h = h.replace(/<p class="ai-p">(\s*)<ul/g, '<ul');
    h = h.replace(/<\/ul>(\s*)<\/p>/g, '</ul>'); h = h.replace(/<p class="ai-p">(\s*)<table/g, '<table');
    h = h.replace(/<\/table>(\s*)<\/p>/g, '</table>'); h = h.replace(/<p class="ai-p">(\s*)<pre/g, '<pre');
    h = h.replace(/<\/pre>(\s*)<\/p>/g, '</pre>'); h = h.replace(/<p class="ai-p">(\s*)<hr/g, '<hr');
    h = h.replace(/<hr class="ai-hr">(\s*)<\/p>/g, '<hr class="ai-hr">'); h = h.replace(/\n/g, '<br>');
    return h;
  }

  var aif = document.getElementById('ai-analyze-form');
  if (aif) aif.addEventListener('submit', function(e) {
    e.preventDefault();
    var sym = document.getElementById('ai-analyze-symbol').value.trim().toUpperCase(), tp = document.getElementById('ai-analyze-type').value;
    var res = document.getElementById('ai-analyze-result'), btn = document.getElementById('ai-analyze-btn');
    if (!sym) return; btn.disabled = true; btn.textContent = '⏳ AI 分析中...';
    res.innerHTML = '<div class="ai-loading"><div class="ai-loading-spinner"></div><div>正在调用 Claude AI...</div></div>';
    fetch('/api/v1/ai/analyse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticker: sym, type: tp }) })
      .then(function(r) { return r.json(); }).then(function(j) { if (j.success) renderAIResult(j.data); else res.innerHTML = '<div class="ai-error">❌ ' + j.error + '</div>'; })
      .catch(function(err) { res.innerHTML = '<div class="ai-error">❌ 请求失败: ' + err.message + '</div>'; })
      .finally(function() { btn.disabled = false; btn.textContent = '🤖 开始AI分析'; });
  });

  function renderAIResult(data) {
    var c = document.getElementById('ai-analyze-result'); if (!c) return;
    var badge = data.cached ? '<span class="ai-cache-badge">📦 缓存结果</span>' : '<span class="ai-fresh-badge">✨ 实时分析</span>';
    c.innerHTML = '<div class="ai-result-card"><div class="ai-result-header"><div class="ai-result-title"><span class="ai-result-symbol">' + data.ticker + '</span><span class="ai-result-type">' + data.typeLabel + '</span>' + badge + '</div></div><div class="ai-result-body">' + renderMarkdown(data.result) + '</div></div>';
  }

  var rb = document.getElementById('news-refresh');
  if (rb) rb.addEventListener('click', function() {
    rb.disabled = true; rb.textContent = '刷新中...';
    fetch('/api/v1/news/fetch', { method: 'POST' }).then(function(r) { return r.json(); }).then(function(j) { if (j.success) updateNews(j.data.items); })
      .catch(function() {}).finally(function() { rb.disabled = false; rb.textContent = '刷新'; });
  });
  var bb = document.getElementById('news-batch');
  if (bb) bb.addEventListener('click', function() {
    bb.disabled = true; bb.textContent = '批量抓取中...';
    fetch('/api/v1/news/batch-fetch', { method: 'POST' }).then(function(r) { return r.json(); }).then(function(j) {
      if (j.success) alert('批量抓取完成！新增 ' + j.data.added + ' 条，总计 ' + j.data.total + ' 条。刷新页面查看。');
      fetch('/api/v1/news').then(function(r) { return r.json(); }).then(function(j2) { if (j2.success) updateNews(j2.data.items); });
    }).catch(function(err) { alert('批量抓取失败: ' + err.message); })
      .finally(function() { bb.disabled = false; bb.textContent = '📥 批量抓取'; });
  });

  function switchTab(tabName) {
    document.querySelectorAll('.nav-tab').forEach(function(b) { b.classList.toggle('active', b.dataset.tab === tabName); });
    document.querySelectorAll('.tab-content').forEach(function(s) { s.classList.toggle('active', s.id === 'tab-' + tabName); });
  }

  function initTabs() {
    document.querySelectorAll('.nav-tab').forEach(function(b) { b.addEventListener('click', function() { switchTab(b.dataset.tab); }); });
  }

  function init() {
    initTabs(); connectWS(); updateClock(); setInterval(updateClock, 1000);
    fetch('/api/v1/stocks').then(function(r) { return r.json(); }).then(function(j) { if (j.success) updateMarket(j.data); }).catch(function() {});
    fetch('/api/v1/news').then(function(r) { return r.json(); }).then(function(j) { if (j.success && j.data.items) updateNews(j.data.items); }).catch(function() {});
    fetch('/api/v1/bigshots?n=6').then(function(r) { return r.json(); }).then(function(j) { if (j.success && j.data.items) updateBigshots(j.data.items); }).catch(function() {});
    // 风控面板定时刷新
    fetch('/api/v1/trading/status').then(function(r) { return r.json(); }).then(function(j) { if (j.success) updateRiskPanel(j.data.account); }).catch(function() {});
    setInterval(function() {
      fetch('/api/v1/trading/status').then(function(r) { return r.json(); }).then(function(j) { if (j.success) updateRiskPanel(j.data.account); }).catch(function() {});
    }, 10000);
  }

  // ── 回测 ──
  function initBacktest() {
    var f = document.getElementById('backtest-form'), sel = document.getElementById('bt-strategy'), btn = document.getElementById('bt-run-btn');
    if (!f || !sel || !btn) return;
    fetch('/api/v1/quant/strategies').then(function(r) { return r.json(); }).then(function(j) {
      if (!j.success) return; sel.innerHTML = '<option value="">— 选择策略 —</option>';
      j.data.forEach(function(s) { var o = document.createElement('option'); o.value = s.id; o.textContent = s.name + ' — ' + s.description; sel.appendChild(o); });
      btn.disabled = false;
    }).catch(function() { document.getElementById('bt-status').innerHTML = '⚠️ 无法加载策略'; });
    sel.addEventListener('change', function() {
      var sid = sel.value, pd = document.getElementById('bt-params'), pf = document.getElementById('bt-param-fields');
      if (!sid) { pd.style.display = 'none'; return; }
      fetch('/api/v1/quant/strategies').then(function(r) { return r.json(); }).then(function(j) {
        var s = j.data.find(function(x) { return x.id === sid; }); if (!s || !s.defaultParams) { pd.style.display = 'none'; return; }
        pf.innerHTML = ''; Object.entries(s.defaultParams).forEach(function(e) {
          var lb = document.createElement('span'); lb.style.cssText = 'font-size:11px;color:var(--text-muted);align-self:center;'; lb.textContent = e[0];
          var inp = document.createElement('input'); inp.type = 'number'; inp.value = e[1]; inp.style.width = '80px'; inp.dataset.paramKey = e[0]; inp.className = 'bt-param-input';
          pf.appendChild(lb); pf.appendChild(inp);
        }); pd.style.display = 'flex';
      });
    });
    f.addEventListener('submit', function(e) {
      e.preventDefault();
      var sym = document.getElementById('bt-symbol').value.trim().toUpperCase(), st = sel.value, tf = document.getElementById('bt-timeframe').value;
      var sd = document.getElementById('bt-start').value, cap = parseFloat(document.getElementById('bt-capital').value), se = document.getElementById('bt-status'), re = document.getElementById('bt-result');
      if (!sym || !st) { se.innerHTML = '⚠️ 请填写股票代码并选择策略'; return; }
      var params = {}; document.querySelectorAll('.bt-param-input').forEach(function(inp) { params[inp.dataset.paramKey] = parseFloat(inp.value); });
      btn.disabled = true; btn.textContent = '⏳ 回测中...'; re.style.display = 'none'; se.innerHTML = '<div class="ai-loading"><div class="ai-loading-spinner"></div><div>回测进行中...</div></div>';
      fetch('/api/v1/quant/backtest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ strategy: st, ticker: sym, timeframe: tf, params: params, startDate: sd, initialCapital: cap }) })
        .then(function(r) { return r.json(); }).then(function(j) { if (j.success) renderBacktestResult(j.data); else se.innerHTML = '❌ ' + (j.error || '回测失败'); })
        .catch(function(err) { se.innerHTML = '❌ ' + err.message; }).finally(function() { btn.disabled = false; btn.textContent = '🏃 运行回测'; });
    });
  }

  function renderBacktestResult(data) {
    var re = document.getElementById('bt-result'), se = document.getElementById('bt-status'), m = data.metrics;
    if (!m) { se.innerHTML = '⚠️ 无结果数据'; return; } re.style.display = 'block'; se.innerHTML = '✅ 回测完成';
    function f(v) { return v != null ? v.toLocaleString() : '--'; }
    function fp(v) { return v != null ? (v >= 0 ? '+' : '') + v.toFixed(2) + '%' : '--'; }
    function fr(v) { return v != null ? v.toFixed(2) : '--'; }
    document.getElementById('bt-total-return').textContent = fp(m.totalReturn);
    document.getElementById('bt-annual-return').textContent = fp(m.annualReturn);
    document.getElementById('bt-max-drawdown').textContent = fp(m.maxDrawdown);
    document.getElementById('bt-sharpe').textContent = fr(m.sharpeRatio);
    document.getElementById('bt-win-rate').textContent = fp(m.winRate);
    document.getElementById('bt-profit-factor').textContent = fr(m.profitFactor);
    document.getElementById('bt-total-trades').textContent = f(m.totalTrades);
    document.getElementById('bt-total-profit').textContent = f(m.totalProfit);
    var cards = re.querySelectorAll('.bt-metric-card');
    cards[0].className = 'bt-metric-card' + ((m.totalReturn || 0) >= 0 ? ' positive' : ' negative');
    cards[6].className = 'bt-metric-card' + ((m.totalProfit || 0) >= 0 ? ' positive' : ' negative');
  }

  // ── 量化 ──
  function initQuantTab() {
    fetch('/api/v1/quant/status').then(function(r) { return r.json(); }).then(function(j) { if (!j.data || !j.data.connected) showQDDisconnected(); }).catch(function() {});
    loadStrategyHub(); loadMarketScanner(); loadPortfolioOverview();
  }
  function showQDDisconnected() {
    ['panel-strategies','panel-market-scanner','panel-ai-chat','panel-portfolio'].forEach(function(id) {
      var el = document.getElementById(id); if (!el) return; var h2 = el.querySelector('h2'); if (!h2) return;
      var badge = document.createElement('span'); badge.style.cssText = 'font-size:10px;color:var(--red);margin-left:auto;'; badge.textContent = '⚠ 未连接'; h2.appendChild(badge);
    });
  }
  function loadStrategyHub() {
    var ld = document.getElementById('strategies-loading'), lst = document.getElementById('strategies-list'), er = document.getElementById('strategies-error');
    fetch('/api/v1/quant/strategies/list').then(function(r) { return r.json(); }).then(function(j) {
      ld.style.display = 'none'; if (!j.success || !j.data || !j.data.length) { lst.innerHTML = '<div class="panel-placeholder">暂无可用策略</div>'; lst.style.display = 'block'; return; }
      lst.innerHTML = j.data.map(function(s) { var tl = s.type === 'builtin' ? '内置' : s.type === 'system' ? '系统' : '指标', tc = s.type === 'builtin' ? 'builtin' : s.type === 'system' ? 'system' : 'indicator'; return '<div class="strategy-card" data-sid="' + s.id + '"><div class="strategy-info"><div class="strategy-name">' + s.name + '</div><div class="strategy-desc">' + (s.description || '') + '</div></div><span class="strategy-tag ' + tc + '">' + tl + '</span></div>'; }).join('');
      lst.style.display = 'flex';
      lst.querySelectorAll('.strategy-card').forEach(function(c) { c.addEventListener('click', function() { switchTab('backtest'); setTimeout(function() { var sl = document.getElementById('bt-strategy'); if (sl) { for (var i = 0; i < sl.options.length; i++) { if (sl.options[i].value === c.dataset.sid) { sl.selectedIndex = i; sl.dispatchEvent(new Event('change')); break; } } } var fm = document.getElementById('backtest-form'); if (fm) fm.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 100); }); });
    }).catch(function(err) { ld.style.display = 'none'; er.style.display = 'block'; er.textContent = '加载失败: ' + err.message; });
  }
  function loadMarketScanner() {
    var hg = document.getElementById('hot-symbols'), si = document.getElementById('qd-search'), sb = document.getElementById('qd-search-btn'), sr = document.getElementById('qd-search-result');
    fetch('/api/v1/quant/market/hot').then(function(r) { return r.json(); }).then(function(j) {
      var syms = (j.data || []).slice(0, 20); if (!syms.length) { hg.innerHTML = '<span style="color:var(--text-muted);font-size:12px;">暂无热门数据</span>'; return; }
      hg.innerHTML = syms.map(function(s) { var sym = s.symbol || s.code || s; return '<span class="hot-symbol-tag" data-sym="' + sym + '">' + sym + '</span>'; }).join('');
      hg.querySelectorAll('.hot-symbol-tag').forEach(function(t) { t.addEventListener('click', function() { si.value = t.dataset.sym; doSearch(t.dataset.sym); }); });
    }).catch(function() { hg.innerHTML = '<span style="color:var(--text-muted);font-size:12px;">未连接</span>'; });
    function doSearch(q) { if (!q) return; sr.style.display = 'block'; sr.innerHTML = '<div style="color:var(--text-muted);padding:12px;">搜索中...</div>';
      fetch('/api/v1/quant/market/search?q=' + encodeURIComponent(q)).then(function(r) { return r.json(); }).then(function(j) {
        if (j.success && j.data && j.data.length) { var f = j.data[0], sym = f.symbol || f.code || q.toUpperCase(); sr.innerHTML = '<div class="sr-symbol">' + sym + '</div><div class="sr-name">' + (f.name || '') + '</div>';
          fetch('/api/v1/quant/market/price?symbol=' + encodeURIComponent(sym)).then(function(r) { return r.json(); }).then(function(pj) {
            if (pj.success && pj.data) { var d = pj.data, p = d.price || d.latestPrice || 0, ch = d.change || 0, cp = d.changePct || 0, cl = ch >= 0 ? 'up' : 'down', sg = ch >= 0 ? '+' : ''; sr.insertAdjacentHTML('beforeend', '<div class="sr-price" style="margin-top:6px;">' + Number(p).toFixed(2) + '<span style="font-size:12px;color:var(--' + (cl === 'up' ? 'red' : 'green') + ');margin-left:8px;">' + sg + Number(ch).toFixed(2) + ' (' + sg + Number(cp).toFixed(2) + '%)</span></div>'); } }).catch(function() {});
        } else sr.innerHTML = '<div style="color:var(--text-muted);padding:12px;">未找到匹配标的</div>';
      }).catch(function(e) { sr.innerHTML = '<div style="color:var(--red);padding:12px;">搜索失败: ' + e.message + '</div>'; });
    }
    sb.addEventListener('click', function() { doSearch(si.value.trim()); }); si.addEventListener('keydown', function(e) { if (e.key === 'Enter') doSearch(si.value.trim()); });
  }
  (function initChat() {
    var cm = document.getElementById('chat-messages'), ci = document.getElementById('chat-input'), cs = document.getElementById('chat-send-btn'); if (!cm || !ci || !cs) return;
    function addMsg(role, text) { var d = document.createElement('div'); d.className = 'chat-msg ' + role; var av = role === 'user' ? '我' : 'AI', ct = role === 'assistant' ? renderMarkdown(text) : text.replace(/</g, '&lt;').replace(/>/g, '&gt;'); d.innerHTML = '<div class="chat-avatar">' + av + '</div><div class="chat-bubble">' + ct + '</div>'; cm.appendChild(d); cm.scrollTop = cm.scrollHeight; }
    function addLoading() { var d = document.createElement('div'); d.className = 'chat-loading'; d.innerHTML = '<div class="mini-spinner"></div><span>AI 思考中...</span>'; cm.appendChild(d); cm.scrollTop = cm.scrollHeight; return d; }
    cs.addEventListener('click', send); ci.addEventListener('keydown', function(e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    async function send() { var msg = ci.value.trim(); if (!msg) return; ci.value = ''; cs.disabled = true; addMsg('user', msg); var ld = addLoading(); try { var r = await fetch('/api/v1/quant/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: msg }) }), j = await r.json(); ld.remove(); if (j.success && j.data && j.data.reply) addMsg('assistant', j.data.reply); else addMsg('assistant', '⚠️ ' + (j.error || 'AI 暂时无法回复')); } catch(e) { ld.remove(); addMsg('assistant', '❌ 请求失败: ' + e.message); } finally { cs.disabled = false; ci.focus(); } }
  })();
  function loadPortfolioOverview() {
    var ld = document.getElementById('portfolio-loading'), ct = document.getElementById('portfolio-content'), er = document.getElementById('portfolio-error');
    fetch('/api/v1/quant/portfolio/overview').then(function(r) { return r.json(); }).then(function(j) {
      ld.style.display = 'none'; if (!j.success) { er.style.display = 'block'; er.textContent = j.error || '无法加载组合数据'; return; }
      var dash = j.data ? j.data.dashboard : null, port = j.data ? j.data.portfolio : null, met = document.getElementById('portfolio-metrics');
      function fd(v) { return v != null ? Number(v).toLocaleString(undefined, { minimumFractionDigits: 2 }) : '--'; }
      function fp(v) { return v != null ? (v >= 0 ? '+' : '') + Number(v).toFixed(2) + '%' : '--'; }
      function fn(v) { return v != null ? Number(v).toLocaleString() : '--'; }
      var items = [];
      if (dash) { items.push({ l: '总权益', v: fd(dash.totalEquity) }); items.push({ l: '总盈亏', v: fp(dash.totalPnl), c: (dash.totalPnl || 0) >= 0 ? 'up' : 'down' }); if (dash.performance) { items.push({ l: '胜率', v: fp(dash.performance.winRate) }); items.push({ l: '盈亏比', v: fn(dash.performance.profitFactor) }); items.push({ l: '最大回撤', v: fp(dash.performance.maxDrawdown) }); items.push({ l: '交易总数', v: fn(dash.performance.totalTrades) }); } }
      if (port) { items.push({ l: '持仓成本', v: fd(port.totalCost) }); items.push({ l: '市值', v: fd(port.totalMarketValue) }); items.push({ l: '持仓盈亏', v: fp(port.totalPnlPercent), c: (port.totalPnl || 0) >= 0 ? 'up' : 'down' }); items.push({ l: '持仓数量', v: fn(port.positionCount) }); }
      met.innerHTML = items.length ? items.map(function(it) { return '<div class="portfolio-metric-item"><div class="pm-label">' + it.l + '</div><div class="pm-value ' + (it.c || '') + '">' + it.v + '</div></div>'; }).join('') : '<div class="panel-placeholder">暂无可用的组合数据</div>';
      var pos = dash && dash.currentPositions ? dash.currentPositions : [], ps = document.getElementById('portfolio-positions'), pt = document.getElementById('positions-table');
      if (pos.length) { ps.style.display = 'block'; pt.innerHTML = '<table class="positions-table"><thead><tr><th>标的</th><th>持仓量</th><th>均价</th><th>现价</th><th>盈亏%</th></tr></thead><tbody>' + pos.map(function(p) { var pc = (p.unrealizedPnlPercent || p.pnlPercent || 0) >= 0 ? 'up' : 'down', psn = (p.unrealizedPnlPercent || p.pnlPercent || 0) >= 0 ? '+' : ''; return '<tr><td style="font-family:var(--font-mono);font-weight:600;">' + (p.symbol || '') + '</td><td>' + (p.quantity || 0) + '</td><td>' + Number(p.avgCost || 0).toFixed(2) + '</td><td>' + Number(p.marketPrice || 0).toFixed(2) + '</td><td class="' + pc + '">' + psn + Number(p.unrealizedPnlPercent || 0).toFixed(2) + '%</td></tr>'; }).join('') + '</tbody></table>'; } else ps.style.display = 'none';
      ct.style.display = 'block';
    }).catch(function(err) { ld.style.display = 'none'; er.style.display = 'block'; er.textContent = '加载失败: ' + err.message; });
  }

  // ── 实盘 ──
  function initTradingTab() { loadTradingConfig(); subscribeTrading(); loadTradeHistory(); setInterval(function() { if (document.getElementById('tab-trading') && document.getElementById('tab-trading').classList.contains('active')) { fetchTradingStatus(); loadTradeHistory(); } }, 10000); }
  function subscribeTrading() { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'subscribe_trading' })); else setTimeout(subscribeTrading, 2000); }
  function fetchTradingStatus() { fetch('/api/v1/trading/status').then(function(r) { return r.json(); }).then(function(j) { if (j.success) updateTradingUI(j.data); }).catch(function() {}); }

  function handleTradingSignal(signal) {
    var list = document.getElementById('signals-list'); if (!list) return; if (list.querySelector('div[style]')) list.innerHTML = '';
    var dc = signal.action === 'buy' ? 'buy' : 'sell', ac = dc, at = signal.action === 'buy' ? '买入' : '卖出';
    var ph = ''; if (signal.pnl !== undefined) { var pc = signal.pnl >= 0 ? 'buy' : 'sell'; ph = '<span class="signal-action ' + pc + '" style="font-size:10px;min-width:auto;">' + (signal.pnl >= 0 ? '+' : '') + signal.pnl.toFixed(2) + '</span>'; }
    var item = document.createElement('div'); item.className = 'signal-item';
    item.innerHTML = '<span class="signal-dot ' + dc + '"></span><span class="signal-action ' + ac + '">' + at + '</span><div class="signal-info"><span class="signal-symbol">' + (signal.symbol || '') + '</span><span class="signal-reason">' + (signal.reason || '') + '</span></div>' + ph + '<span class="signal-price">' + (signal.price ? signal.price.toFixed(4) : '--') + '</span><span class="signal-time">' + (signal.timestamp ? new Date(signal.timestamp).toLocaleTimeString() : '') + '</span>';
    list.insertBefore(item, list.firstChild); while (list.children.length > 50) list.lastChild.remove();
    var ce = document.getElementById('signal-count'); if (ce) ce.textContent = list.children.length + ' 条';
  }
  function handleTradingPosition(data) { updateTradingPositions(data.positions || []); if (data.account) updateTradingAccount(data.account); }
  function handleTradingAccount(data) { if (data.account) { updateTradingAccount(data.account); updateRiskPanel(data.account); } else if (data.mode) updateTradingUI(data); }

  // ── 风控面板 ─────────────────────────────
  function updateRiskPanel(acct) {
    if (!acct) return;
    var dd = document.getElementById('risk-drawdown');
    var md = document.getElementById('risk-maxdd');
    var ex = document.getElementById('risk-exposure');
    var wr = document.getElementById('risk-winrate');
    var st = document.getElementById('risk-strategies');
    var tp = document.getElementById('risk-totalpnl');
    var lt = document.getElementById('risk-light');

    var drawdown = acct.currentDrawdown || 0;
    var maxdd = acct.maxDrawdown || 0;
    var pnl = acct.totalPnl || 0;

    if (dd) { dd.textContent = drawdown.toFixed(2) + '%'; dd.className = 'pm-value ' + (drawdown > 20 ? 'down' : drawdown > 10 ? '' : 'up'); }
    if (md) md.textContent = maxdd.toFixed(2) + '%';
    if (tp) { tp.textContent = (pnl >= 0 ? '+' : '') + pnl.toFixed(2); tp.className = 'pm-value ' + (pnl >= 0 ? 'up' : 'down'); }

    // 仓位占比
    var equity = acct.totalEquity || 10000;
    var balance = acct.balance || equity;
    var exposure = equity > 0 ? ((equity - balance) / equity * 100) : 0;
    if (ex) ex.textContent = exposure.toFixed(2) + '%';

    // 风险灯
    if (lt) {
      if (drawdown > 20 || exposure > 50) lt.style.background = 'var(--red)';
      else if (drawdown > 10 || exposure > 30) lt.style.background = '#f59e0b';
      else lt.style.background = 'var(--green)';
    }

    // 胜率 (从 trades API)
    fetch('/api/v1/trades/stats').then(function(r) { return r.json(); }).then(function(j) {
      if (j.success && wr) wr.textContent = j.data.winRate.toFixed(0) + '%';
    }).catch(function() {});

    // 运行策略数
    fetch('/api/v1/trading/status').then(function(r) { return r.json(); }).then(function(j) {
      if (j.success && st) st.textContent = j.data.strategies.length + ' 个';
    }).catch(function() {});
  }

  function updateTradingPositions(pos) {
    var tb = document.querySelector('#trading-positions-table tbody'); if (!tb) return;
    var ce = document.getElementById('position-count'); if (ce) ce.textContent = pos.length + ' 个';
    if (!pos.length) { tb.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:32px;">暂无持仓</td></tr>'; return; }
    tb.innerHTML = pos.map(function(p) { var pnl = p.unrealizedPnl || 0, pp = p.unrealizedPnlPct || 0, ev = p.avgPrice * p.qty; if (!pnl && ev > 0 && p.currentPrice) pnl = p.qty * (p.currentPrice - p.avgPrice); if (!pp && ev > 0) pp = (pnl / ev) * 100; var cl = pnl >= 0 ? 'up' : 'down'; return '<tr><td style="font-family:var(--font-mono);font-weight:600;">' + (p.symbol || '') + '</td><td>' + (p.qty ? p.qty.toFixed(6) : '0') + '</td><td>' + (p.avgPrice ? p.avgPrice.toFixed(4) : '--') + '</td><td>' + (p.side || 'long') + '</td><td class="' + cl + '">' + (pp >= 0 ? '+' : '') + pp.toFixed(2) + '%</td></tr>'; }).join('');
  }
  function updateTradingAccount(acct) {
    if (!acct) return; var met = document.getElementById('trading-account-metrics'); if (!met) return;
    var eq = acct.totalEquity || acct.balance || 0, bal = acct.balance || 0, pnl = acct.totalPnl || acct.realizedPnl || 0, pp = acct.totalPnlPct || 0;
    met.innerHTML = '<div class="portfolio-metric-item"><div class="pm-label">总权益</div><div class="pm-value">' + eq.toFixed(2) + '</div></div><div class="portfolio-metric-item"><div class="pm-label">可用余额</div><div class="pm-value">' + bal.toFixed(2) + '</div></div><div class="portfolio-metric-item"><div class="pm-label">总盈亏</div><div class="pm-value ' + (pnl >= 0 ? 'up' : 'down') + '">' + (pnl >= 0 ? '+' : '') + pnl.toFixed(2) + '</div></div><div class="portfolio-metric-item"><div class="pm-label">盈亏%</div><div class="pm-value ' + (pp >= 0 ? 'up' : 'down') + '">' + (pp >= 0 ? '+' : '') + pp.toFixed(2) + '%</div></div>';
  }
  function updateTradingUI(status) {
    var badge = document.getElementById('trading-mode-badge'); if (badge) { if (status.mode === 'paper') { badge.textContent = '模拟盘'; badge.style.background = 'rgba(5,150,105,0.1)'; badge.style.color = 'var(--green)'; } else { badge.textContent = '实盘'; badge.style.background = 'rgba(220,38,38,0.08)'; badge.style.color = 'var(--red)'; } }
    var se = document.getElementById('trade-config-status'), sb = document.getElementById('trade-stop-all-btn');
    if (se && status.strategies) { var run = status.strategies; if (run.length) { se.innerHTML = '运行中: ' + run.map(function(s) { return '<span style="font-family:var(--font-mono);color:var(--accent);font-weight:600;">' + s.id + '</span> (' + s.symbol + ' ' + s.timeframe + ')'; }).join(', '); if (sb) sb.style.display = 'inline-block'; } else { se.innerHTML = ''; if (sb) sb.style.display = 'none'; } }
    updateTradingAccount(status.account);
  }

  // ── 交易记录 ──
  function loadTradeHistory() {
    var tb = document.getElementById('trade-history-tbody'), sb = document.getElementById('trade-stats-bar'), fs = document.getElementById('trade-filter-strategy'), cb = document.getElementById('trade-clear-btn');
    if (!tb) return;
    var strat = fs ? fs.value : '';
    fetch('/api/v1/trades/stats?strategy=' + encodeURIComponent(strat)).then(function(r) { return r.json(); }).then(function(j) { if (j.success && sb) { var s = j.data, ps = s.totalPnl >= 0 ? '+' : ''; sb.textContent = s.totalTrades + ' 笔 | 胜率 ' + s.winRate.toFixed(0) + '% | 累计盈亏 ' + ps + Number(s.totalPnl).toFixed(2); } }).catch(function() {});
    fetch('/api/v1/trades?limit=50&strategy=' + encodeURIComponent(strat)).then(function(r) { return r.json(); }).then(function(j) {
      if (!j.success || !j.data || !j.data.trades) return; var trs = j.data.trades;
      if (!trs.length) { tb.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:28px;">暂无交易记录</td></tr>'; return; }
      tb.innerHTML = trs.map(function(t) {
        var cl = t.action === 'buy' ? 'buy' : 'sell', act = t.action === 'buy' ? '买入' : '卖出', ph = '--';
        if (t.action === 'sell' && t.pnl !== null) { var pc = t.pnl >= 0 ? 'up' : 'down'; ph = '<span class="' + pc + '">' + (t.pnl >= 0 ? '+' : '') + Number(t.pnl).toFixed(2) + '</span>'; }
        return '<tr><td style="font-size:11px;white-space:nowrap;">' + (t.created_at ? new Date(t.created_at).toLocaleTimeString() : '') + '</td><td style="font-size:11px;color:var(--text-muted);">' + (t.strategy_id || '') + '</td><td style="font-family:var(--font-mono);font-weight:600;">' + (t.symbol || '') + '</td><td class="' + cl + '" style="font-weight:600;">' + act + '</td><td style="font-family:var(--font-mono);">' + Number(t.price).toFixed(2) + '</td><td style="font-family:var(--font-mono);font-size:11px;">' + (t.qty ? Number(t.qty).toFixed(6) : '--') + '</td><td style="font-family:var(--font-mono);font-weight:600;">' + ph + '</td><td style="font-size:11px;color:var(--text-muted);max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + (t.reason || '') + '">' + (t.reason || '') + '</td></tr>';
      }).join('');
    }).catch(function() {});
    if (cb) cb.onclick = function() { if (!confirm('确定清空所有交易记录？')) return; fetch('/api/v1/trades', { method: 'DELETE' }).then(function() { loadTradeHistory(); }); };
  }

  function loadTradingConfig() {
    var ss = document.getElementById('trade-strategy');
    if (ss) ss.addEventListener('change', function() { var sid = ss.value, pd = document.getElementById('trade-param-fields'), pe = document.getElementById('trade-params'); if (!sid) { pd.style.display = 'none'; return; } var defs = { 'ma-crossover': { short: 50, long: 200 }, 'rsi-reversal': { period: 14, oversold: 30, overbought: 70 }, 'bollinger-bounce': { period: 20, std: 2 } }, def = defs[sid] || {}; pe.innerHTML = ''; Object.keys(def).forEach(function(k) { var sp = document.createElement('span'); sp.style.cssText = 'font-size:11px;color:var(--text-muted);align-self:center;'; sp.textContent = k; var inp = document.createElement('input'); inp.type = 'number'; inp.value = def[k]; inp.style.width = '80px'; inp.dataset.paramKey = k; inp.className = 'trade-param-input'; pe.appendChild(sp); pe.appendChild(inp); }); pd.style.display = 'flex'; });
    var sf = document.getElementById('trading-start-form');
    if (sf) sf.addEventListener('submit', function(e) { e.preventDefault(); var st = ss.value, sym = document.getElementById('trade-symbol').value, tf = document.getElementById('trade-timeframe').value, cap = parseInt(document.getElementById('trade-capital').value) || 10000, btn = document.getElementById('trade-start-btn'); if (!st || !sym) return; var params = {}; document.querySelectorAll('.trade-param-input').forEach(function(inp) { params[inp.dataset.paramKey] = parseFloat(inp.value); }); btn.disabled = true; btn.textContent = '启动中...'; fetch('/api/v1/trading/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ strategy: st, symbol: sym, timeframe: tf, params: params }) }).then(function(r) { return r.json(); }).then(function(j) { btn.disabled = false; btn.textContent = '▶ 启动策略'; if (j.success) { var se = document.getElementById('trade-config-status'); if (se) se.innerHTML = '<span style="color:var(--green);">✅ 策略已启动: ' + j.data.id + '</span>'; document.getElementById('trade-stop-all-btn').style.display = 'inline-block'; var sl = document.getElementById('signals-list'); if (sl) sl.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:20px;">等待第一个信号...</div>'; } else alert('启动失败: ' + (j.error || '未知错误')); }).catch(function(err) { btn.disabled = false; btn.textContent = '▶ 启动策略'; alert('请求失败: ' + err.message); }); });
    var sa = document.getElementById('trade-stop-all-btn'); if (sa) sa.addEventListener('click', function() { sa.disabled = true; sa.textContent = '停止中...'; fetch('/api/v1/trading/stop-all', { method: 'POST' }).then(function(r) { return r.json(); }).then(function() { sa.style.display = 'none'; sa.disabled = false; sa.textContent = '⏹ 全部停止'; var se = document.getElementById('trade-config-status'); if (se) se.innerHTML = '<span style="color:var(--text-muted);">策略已全部停止</span>'; document.querySelector('#trading-positions-table tbody').innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:32px;">暂无持仓</td></tr>'; }).catch(function() { sa.disabled = false; sa.textContent = '⏹ 全部停止'; }); });
    var rb2 = document.getElementById('trade-reset-btn'); if (rb2) rb2.addEventListener('click', function() { var cap = parseInt(document.getElementById('trade-capital').value) || 10000; rb2.disabled = true; fetch('/api/v1/trading/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ capital: cap }) }).then(function(r) { return r.json(); }).then(function() { updateTradingAccount({ balance: cap, totalEquity: cap, totalPnl: 0, totalPnlPct: 0, initialCapital: cap }); document.querySelector('#trading-positions-table tbody').innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:32px;">暂无持仓</td></tr>'; document.getElementById('position-count').textContent = '0 个'; var sl = document.getElementById('signals-list'); if (sl) sl.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:32px;">账户已重置</div>'; }).catch(function() {}).finally(function() { rb2.disabled = false; }); });
  }

  // ── 知识库 ──
  var kbLoaded = false;

  function initKnowledgeTab() {
    // 生成会话 ID
    if (!window._kbSessionId) window._kbSessionId = 'kb-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    var sf = document.getElementById('kb-search-form');
    if (sf) sf.addEventListener('submit', function(e) { e.preventDefault(); kbSearch(); });

    var ab = document.getElementById('kb-ask-btn');
    if (ab) ab.addEventListener('click', kbAsk);
    var qi = document.getElementById('kb-question');
    if (qi) qi.addEventListener('keydown', function(e) { if (e.key === 'Enter') kbAsk(); });
    // 新对话
    var nc = document.getElementById('kb-new-chat-btn');
    if (nc) nc.addEventListener('click', function() {
      window._kbSessionId = 'kb-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      document.getElementById('kb-answer-area').innerHTML = '已开始新对话。基于知识库中的新闻，向我提问。';
    });

    // 图谱切换
    var gt = document.getElementById('kb-graph-toggle');
    if (gt) gt.addEventListener('click', toggleGraphView);

    kbLoadStats();
    kbSearch();
  }

  var kbGraphMode = false, kbLastArticles = [];

  function toggleGraphView() {
    kbGraphMode = !kbGraphMode;
    var btn = document.getElementById('kb-graph-toggle');
    var listPanel = document.getElementById('panel-kb-results');
    var graphPanel = document.getElementById('panel-kb-graph');
    if (kbGraphMode) {
      if (btn) btn.textContent = '📋 列表';
      if (listPanel) listPanel.style.display = 'none';
      if (graphPanel) graphPanel.style.display = 'block';
      if (kbLastArticles.length) renderKnowledgeGraph(kbLastArticles);
    } else {
      if (btn) btn.textContent = '📊 图谱';
      if (listPanel) listPanel.style.display = '';
      if (graphPanel) graphPanel.style.display = 'none';
    }
  }

  function renderKnowledgeGraph(articles) {
    var container = document.getElementById('kb-graph-container');
    if (!container || !window.d3) return;
    container.innerHTML = '';

    // 构建图谱数据
    var nodes = articles.map(function(a, i) {
      return { id: i, title: a.title.slice(0, 60), sentiment: a.sentiment, tickers: a.tickers || [], url: a.url };
    });
    var links = [];
    for (var i = 0; i < nodes.length; i++) {
      for (var j = i + 1; j < nodes.length; j++) {
        var shared = nodes[i].tickers.filter(function(t) { return nodes[j].tickers.indexOf(t) >= 0; });
        if (shared.length > 0) links.push({ source: i, target: j, value: shared.length });
      }
    }

    var w = container.clientWidth, h = 500;
    var svg = d3.select(container).append('svg').attr('width', w).attr('height', h);
    var color = d3.scaleOrdinal().domain(['positive','negative','neutral']).range(['#dc2626','#059669','#94a3b8']);

    var simulation = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).distance(80))
      .force('charge', d3.forceManyBody().strength(-300))
      .force('center', d3.forceCenter(w / 2, h / 2));

    var link = svg.append('g').selectAll('line').data(links).join('line')
      .attr('stroke', '#e2e8f0').attr('stroke-width', function(d) { return d.value; });

    var node = svg.append('g').selectAll('circle').data(nodes).join('circle')
      .attr('r', function(d) { return 6 + (d.tickers.length * 2); })
      .attr('fill', function(d) { return color(d.sentiment); })
      .attr('stroke', '#fff').attr('stroke-width', 1.5)
      .call(d3.drag().on('start', function(e, d) { if (!e.active) simulation.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
        .on('drag', function(e, d) { d.fx = e.x; d.fy = e.y; })
        .on('end', function(e, d) { if (!e.active) simulation.alphaTarget(0); d.fx = null; d.fy = null; }));

    node.append('title').text(function(d) { return d.title; });
    node.on('click', function(e, d) { if (d.url) window.open(d.url, '_blank'); });

    var label = svg.append('g').selectAll('text').data(nodes.slice(0, 20)).join('text')
      .text(function(d) { return d.title.slice(0, 20); })
      .attr('font-size', 9).attr('fill', '#475569').attr('dx', 10).attr('dy', 4);

    simulation.on('tick', function() {
      link.attr('x1', function(d) { return d.source.x; }).attr('y1', function(d) { return d.source.y; })
        .attr('x2', function(d) { return d.target.x; }).attr('y2', function(d) { return d.target.y; });
      node.attr('cx', function(d) { return d.x; }).attr('cy', function(d) { return d.y; });
      label.attr('x', function(d) { return d.x; }).attr('y', function(d) { return d.y; });
    });
  }

  function kbSearch() {
    var q = document.getElementById('kb-query').value.trim();
    var ticker = document.getElementById('kb-ticker').value;
    var sentiment = document.getElementById('kb-sentiment').value;
    var list = document.getElementById('kb-results-list');
    var params = 'limit=30';
    if (q) params += '&q=' + encodeURIComponent(q);
    if (ticker) params += '&ticker=' + ticker;
    if (sentiment) params += '&sentiment=' + sentiment;

    list.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:40px;">搜索中...</div>';

    fetch('/api/v1/knowledge/search?' + params).then(function(r) { return r.json(); }).then(function(j) {
      if (!j.success || !j.data) { list.innerHTML = '<div style="text-align:center;color:var(--red);padding:20px;">搜索失败</div>'; return; }
      var arts = j.data.articles;
      if (!arts.length) { list.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:40px;">没有找到匹配的新闻</div>'; kbLastArticles = []; return; }

      // 存储供图谱使用
      kbLastArticles = arts;

      list.innerHTML = arts.map(function(a) {
        var sn = a.sentiment || 'neutral', sl = sn === 'positive' ? '利好' : sn === 'negative' ? '利空' : '中性';
        var tags = (a.tickers || []).slice(0, 3).map(function(t) { return '<span class="tag ticker-tag">' + t + '</span>'; }).join('');
        var summary = a.summary ? '<div style="font-size:12px;color:var(--accent);margin-top:4px;line-height:1.4;">📝 ' + a.summary + '</div>' : '';
        var th = a.translated_title ? '<div style="font-size:12px;color:var(--text-muted);margin-top:2px;">' + a.translated_title + '</div>' : '';
        var dt = a.fetched_at ? new Date(a.fetched_at).toLocaleString('zh-CN') : '';
        return '<div class="kb-result-item">' +
          '<a class="news-title" href="' + (a.url || '#') + '" target="_blank" rel="noopener">' + a.title + '</a>' +
          th + summary +
          '<div class="news-meta" style="margin-top:4px;">' +
          '<span class="news-source">[' + (a.source || '') + ']</span>' +
          '<span class="news-time">' + dt + '</span>' +
          tags +
          '<span class="tag sentiment-tag ' + sn + '">' + sl + '</span></div></div>';
      }).join('');

      var sb = document.getElementById('kb-stats-bar');
      if (sb) sb.textContent = '共 ' + j.data.total + ' 条结果';
    }).catch(function() { list.innerHTML = '<div style="text-align:center;color:var(--red);padding:20px;">请求失败</div>'; });
  }

  function kbLoadStats() {
    fetch('/api/v1/knowledge/stats').then(function(r) { return r.json(); }).then(function(j) {
      if (!j.success) return;
      var s = j.data;
      var sb = document.getElementById('kb-stats-bar');
      if (sb) {
        var parts = ['共 ' + s.total + ' 条'];
        s.tickers.slice(0, 4).forEach(function(t) { if (t.count > 0) parts.push(t.ticker + ': ' + t.count); });
        sb.textContent = parts.join(' | ');
      }
    }).catch(function() {});
  }

  function kbAsk() {
    var q = document.getElementById('kb-question').value.trim();
    if (!q) return;
    var area = document.getElementById('kb-answer-area');
    var btn = document.getElementById('kb-ask-btn');
    var provider = document.getElementById('kb-provider');
    var pv = provider ? provider.value : 'auto';
    area.innerHTML = '<div class="ai-loading"><div class="ai-loading-spinner"></div><div>AI 正在检索新闻并分析...</div></div>';
    btn.disabled = true; btn.textContent = '思考中...';

    fetch('/api/v1/knowledge/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: q, provider: pv, sessionId: window._kbSessionId }) })
      .then(function(r) { return r.json(); }).then(function(j) {
        if (j.success) area.innerHTML = renderMarkdown(j.data.answer);
        else area.innerHTML = '<div class="ai-error">❌ ' + (j.error || 'AI 问答失败') + '</div>';
      }).catch(function(err) { area.innerHTML = '<div class="ai-error">❌ 请求失败: ' + err.message + '</div>'; })
      .finally(function() { btn.disabled = false; btn.textContent = '提问'; });
  }

  var origInit = init; init = function() { origInit(); initBacktest();
    var qt = document.querySelector('[data-tab="quant"]'); if (qt) qt.addEventListener('click', function() { if (!quantLoaded) { quantLoaded = true; initQuantTab(); } });
    var tt = document.querySelector('[data-tab="trading"]'); if (tt) tt.addEventListener('click', function() { if (!tradingLoaded) { tradingLoaded = true; initTradingTab(); subscribeTrading(); } });
    var kt = document.querySelector('[data-tab="knowledge"]'); if (kt) kt.addEventListener('click', function() { if (!kbLoaded) { kbLoaded = true; initKnowledgeTab(); } });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
