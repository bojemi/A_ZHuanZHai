import { filterAndScorePool, DEFAULT_WEIGHTS } from './scoring.js';
import { computeV3Rebalance } from './rotation.js';

const WEIGHT_LABELS = {
  lowPrice: '低价偏好',
  lowPremium: '低转股溢价率',
  smallSize: '小剩余规模',
  highVolatility: '高正股波动率',
  smallStockCap: '小正股总市值',
  lowPurePremium: '低纯债溢价率'
};

const state = {
  allBonds: [],
  updatedAt: '',
  minPrice: 100,
  maxPrice: 150,
  scoreMode: 'imported',
  weights: { ...DEFAULT_WEIGHTS },
  sortField: 'computedScore',
  sortDir: 'desc',
  searchQuery: '',
  showAll: false,
  holdings: [],
  lastScored: null,
  lastRebalance: null
};

function initSavedState() {
  try {
    const savedHoldings = localStorage.getItem('v3_saved_holdings');
    if (savedHoldings) {
      const parsed = JSON.parse(savedHoldings);
      if (Array.isArray(parsed)) state.holdings = parsed.slice(0, 10);
    }
  } catch (_) {}

  try {
    const savedWeights = localStorage.getItem('v3_custom_weights');
    if (savedWeights) {
      state.weights = { ...DEFAULT_WEIGHTS, ...JSON.parse(savedWeights) };
    }
  } catch (_) {}

  const savedTheme = localStorage.getItem('v3_theme') || 'light';
  applyTheme(savedTheme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('v3_theme', theme);
  const sun = document.getElementById('sunIcon');
  const moon = document.getElementById('moonIcon');
  if (sun && moon) {
    sun.classList.toggle('hidden', theme === 'dark');
    moon.classList.toggle('hidden', theme !== 'dark');
  }
}

function showAlert(message, type = 'info') {
  const el = document.getElementById('statusAlert');
  if (!el) return;
  el.textContent = message;
  el.className = `status-alert ${type}`;
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function normalizeBond(raw) {
  const code = String(raw.code ?? '').trim().padStart(6, '0');
  const name = String(raw.name ?? raw.bondName ?? '').trim();
  const market = String(raw.market ?? (code.startsWith('11') || code.startsWith('13') ? 'SH' : 'SZ')).toUpperCase();
  const price = toNum(raw.price, 100);
  const premiumRate = toNum(raw.premiumRate ?? raw.convertPremiumRate ?? raw.premiumRt, 0);
  const remainSize = toNum(raw.remainSize ?? raw.currIssAmt ?? raw.bondSize, 0);
  const pureBondPremium = toNum(raw.pureBondPremium ?? raw.purePremium ?? raw.cbPurePremiumRatio, 0);
  const convertValue = toNum(raw.convertValue ?? raw.convertVal, 0);
  const remainMarketCap = toNum(raw.remainMarketCap, Number(((remainSize * price) / 100).toFixed(3)));
  const doubleLow = toNum(raw.doubleLow, Number((price + premiumRate).toFixed(2)));
  const turnoverYi = toNum(raw.turnoverYi, 0);
  const prevTurnoverWan = raw.prevTurnoverWan === null || raw.prevTurnoverWan === undefined || raw.prevTurnoverWan === ''
    ? null
    : Number(raw.prevTurnoverWan);

  return {
    ...raw,
    code,
    name,
    bondName: name,
    market,
    price,
    changePct: toNum(raw.changePct, 0),
    stockChangePct: toNum(raw.stockChangePct, 0),
    premiumRate,
    convertPremiumRate: premiumRate,
    premiumRt: premiumRate,
    redeemStatus: raw.redeemStatus || '0/15 | 30',
    redeemRemainDays: raw.redeemRemainDays ?? null,
    redeemTriggerRatio: raw.redeemTriggerRatio ?? 130,
    convertValue,
    convertVal: convertValue,
    remainYears: toNum(raw.remainYears, 3),
    remainSize,
    currIssAmt: remainSize,
    remainMarketCap,
    downwardStatus: raw.downwardStatus || '/',
    pureBondPremium,
    purePremium: pureBondPremium,
    doubleLow,
    turnoverYi,
    prevTurnoverWan,
    turnoverRate: toNum(raw.turnoverRate, 0),
    industry: raw.industry || '--',
    stockName: raw.stockName || '--',
    stockMarketCap: toNum(raw.stockMarketCap ?? raw.marketCap, 0),
    stockVolatility: toNum(raw.stockVolatility ?? raw.volatility, 0),
    fundHolding: toNum(raw.fundHolding, 0),
    isST: Boolean(raw.isST),
    listedDays: raw.listedDays ?? 365,
    isRedeemed: Boolean(raw.isRedeemed),
    score: raw.score !== undefined && raw.score !== null && raw.score !== '' ? Number(raw.score) : null
  };
}

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

async function loadBondData(showToast = false) {
  const badge = document.getElementById('updateTimeBadge');
  if (badge) badge.textContent = '数据更新时间：刷新中...';

  try {
    const res = await fetch(`./data/bonds_latest.json?t=${Date.now()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    const list = Array.isArray(payload) ? payload : (Array.isArray(payload.bonds) ? payload.bonds : []);
    state.allBonds = list.map(normalizeBond);
    state.updatedAt = payload.updatedAt || new Date().toLocaleString('zh-CN', { hour12: false });
    if (badge) badge.textContent = `数据更新时间：${state.updatedAt}`;
    populateSuggestions();
    renderAll();
    if (showToast) showAlert(`已刷新 ${state.allBonds.length} 只可转债数据`, 'success');
  } catch (err) {
    console.error('Failed to load bonds_latest.json:', err);
    if (badge) badge.textContent = '数据更新时间：加载失败';
    showAlert('加载本地转债数据失败，请点击刷新或使用「导入 CSV/JSON」加载。', 'error');
  }
}

function populateSuggestions() {
  const datalist = document.getElementById('bondSuggestions');
  if (!datalist) return;
  datalist.innerHTML = state.allBonds
    .map(b => `<option value="${escapeHtml(b.name)}">${escapeHtml(b.code)} · ${escapeHtml(b.name)}</option>`)
    .join('');
}

function renderAll() {
  state.lastScored = filterAndScorePool(state.allBonds, {
    minPrice: state.minPrice,
    maxPrice: state.maxPrice,
    scoreMode: state.scoreMode,
    weights: state.weights
  });

  renderRankingTable();
  renderLiquidityWatch();
  renderHoldingTags();
  if (state.lastRebalance) {
    runRebalance(false);
  }
}

function renderRankingTable() {
  const tbody = document.getElementById('rankingTbody');
  const countText = document.getElementById('tableCountText');
  const toggleBtn = document.getElementById('toggleShowAllBtn');
  if (!tbody || !state.lastScored) return;

  let list = [...state.lastScored.rankedTableList];

  if (state.searchQuery) {
    const q = state.searchQuery;
    list = list.filter(b =>
      b.name.toLowerCase().includes(q) ||
      b.code.toLowerCase().includes(q) ||
      b.stockName.toLowerCase().includes(q) ||
      b.industry.toLowerCase().includes(q)
    );
  }

  // Sort
  const field = state.sortField;
  const dir = state.sortDir === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    const va = a[field];
    const vb = b[field];
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return String(va).localeCompare(String(vb), 'zh-CN') * dir;
  });

  // Update active sort header
  document.querySelectorAll('#rankingTable thead th.sortable').forEach(th => {
    const isCurrent = th.getAttribute('data-sort') === field;
    th.classList.toggle('active-sort', isCurrent);
    const arrow = th.querySelector('.sort-arrows');
    if (arrow) {
      arrow.textContent = isCurrent ? (state.sortDir === 'asc' ? '↑' : '↓') : '↕';
    }
  });

  const displayList = state.showAll ? list : list.slice(0, 30);

  if (displayList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="25" style="text-align:center;padding:28px;color:var(--text-secondary);">当前筛选条件下暂无符合条件的转债</td></tr>`;
  } else {
    tbody.innerHTML = displayList.map((b, idx) => {
      const chgClass = b.changePct > 0 ? 'pct-up' : (b.changePct < 0 ? 'pct-down' : '');
      const stkChgClass = b.stockChangePct > 0 ? 'pct-up' : (b.stockChangePct < 0 ? 'pct-down' : '');
      const yearsWarn = b.remainYears < 1.35
        ? `<span class="warn-icon" title="剩余年限临近1年剔除阈值">!</span>`
        : '';
      const redeemDaysStr = b.redeemRemainDays !== null && b.redeemRemainDays !== undefined && b.redeemRemainDays !== ''
        ? `${b.redeemRemainDays}天`
        : '/';

      return `
        <tr>
          <td>${idx + 1}</td>
          <td class="sticky-col">
            <a class="bond-link" href="https://www.jisilu.cn/data/convert_bond_detail/${escapeHtml(b.code)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.name)}</a>
          </td>
          <td class="score-cell">${formatScore(b.computedScore)}</td>
          <td>
            <a class="code-link" href="https://xueqiu.com/S/${escapeHtml(b.market)}${escapeHtml(b.code)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.code)}</a>
          </td>
          <td>${b.price.toFixed(3)}</td>
          <td class="${chgClass}">${formatSignedPct(b.changePct)}</td>
          <td class="${stkChgClass}">${formatSignedPct(b.stockChangePct)}</td>
          <td>${b.premiumRate.toFixed(2)}%</td>
          <td>${escapeHtml(b.redeemStatus)}</td>
          <td>${escapeHtml(redeemDaysStr)}</td>
          <td>${escapeHtml(String(b.redeemTriggerRatio))}</td>
          <td>${b.convertValue.toFixed(3)}</td>
          <td>${b.remainYears.toFixed(3)}${yearsWarn}</td>
          <td>${b.remainSize.toFixed(3)}</td>
          <td>${b.remainMarketCap.toFixed(3)}</td>
          <td>${escapeHtml(b.downwardStatus)}</td>
          <td>${b.pureBondPremium.toFixed(2)}%</td>
          <td>${b.doubleLow.toFixed(2)}</td>
          <td>${b.turnoverYi.toFixed(3)}</td>
          <td>${b.turnoverRate.toFixed(2)}%</td>
          <td>${escapeHtml(b.industry)}</td>
          <td>${escapeHtml(b.stockName)}</td>
          <td>${b.stockMarketCap.toFixed(3)}</td>
          <td>${b.stockVolatility.toFixed(2)}%</td>
          <td>${b.fundHolding.toFixed(2)}%</td>
        </tr>
      `;
    }).join('');
  }

  if (countText) {
    countText.textContent = `当前显示 ${displayList.length} 只 / 共 ${list.length} 只合格转债`;
  }
  if (toggleBtn) {
    toggleBtn.classList.toggle('hidden', list.length <= 30);
    toggleBtn.textContent = state.showAll ? '收起至前 30 条' : `展开全部 (${list.length})`;
  }
}

function renderLiquidityWatch() {
  const card = document.getElementById('liquidityWatchCard');
  const tbody = document.getElementById('liquidityWatchTbody');
  if (!card || !tbody || !state.lastScored) return;

  const excluded = state.lastScored.liquidityExcluded || [];
  if (excluded.length === 0) {
    card.classList.add('hidden');
    tbody.innerHTML = '';
    return;
  }

  card.classList.remove('hidden');
  tbody.innerHTML = excluded.map(b => `
    <tr>
      <td><a class="bond-link" href="https://www.jisilu.cn/data/convert_bond_detail/${escapeHtml(b.code)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.name)}</a></td>
      <td>第${b.candidateRank}名</td>
      <td class="score-cell">${formatScore(b.computedScore)}</td>
      <td>${b.price.toFixed(3)}</td>
      <td>${b.prevTurnoverWan !== null && b.prevTurnoverWan !== undefined ? b.prevTurnoverWan.toFixed(3) : '数据缺失'}</td>
    </tr>
  `).join('');
}

function addHoldingsFromText(rawText) {
  const parts = rawText
    .split(/[,，、\s\n]+/)
    .map(s => s.trim())
    .filter(Boolean);

  if (parts.length === 0) return;

  let added = 0;
  for (const token of parts) {
    if (state.holdings.length >= 10) {
      showAlert('最多支持填写 10 只持仓转债', 'error');
      break;
    }
    const matched = state.allBonds.find(b => b.name === token || b.code === token);
    const canonical = matched ? matched.name : token;
    if (!state.holdings.includes(canonical)) {
      state.holdings.push(canonical);
      added++;
    }
  }
  if (added > 0) renderHoldingTags();
}

function renderHoldingTags() {
  const container = document.getElementById('holdingTags');
  if (!container) return;
  if (state.holdings.length === 0) {
    container.innerHTML = `<span class="empty-hint">暂未添加持仓（空仓可直接点击「计算调仓」生成建仓名单）</span>`;
    return;
  }
  container.innerHTML = state.holdings.map((name, idx) => `
    <span class="holding-chip">
      <span>${escapeHtml(name)}</span>
      <button type="button" data-remove-idx="${idx}" aria-label="移除 ${escapeHtml(name)}">×</button>
    </span>
  `).join('');
}

function runRebalance(commitInput = true) {
  if (commitInput) {
    const input = document.getElementById('holdingInput');
    if (input && input.value.trim()) {
      addHoldingsFromText(input.value);
      input.value = '';
    }
  }

  if (!state.lastScored) return;

  const result = computeV3Rebalance({
    holdings: state.holdings,
    allBonds: state.allBonds,
    scoredResult: state.lastScored,
    minPrice: state.minPrice,
    maxPrice: state.maxPrice,
    targetCount: 10,
    scoreBuffer: 5
  });

  state.lastRebalance = result;

  const output = document.getElementById('rebalanceOutput');
  const buyEl = document.getElementById('buyResultList');
  const sellEl = document.getElementById('sellResultList');
  const holdEl = document.getElementById('holdResultList');
  if (!output || !buyEl || !sellEl || !holdEl) return;

  output.classList.remove('hidden');

  // 轮入
  buyEl.innerHTML = result.buyList.length === 0
    ? `<span class="empty-hint">无</span>`
    : result.buyList.map(b => `
        <span class="res-chip">
          <span>${escapeHtml(b.name || b.bondName)}</span>
          <span class="res-code">${escapeHtml(b.code)}</span>
        </span>
      `).join('');

  // 轮出
  sellEl.innerHTML = result.sellGroups.length === 0
    ? `<span class="empty-hint">无</span>`
    : result.sellGroups.map(group => `
        <span class="sell-reason-badge">${escapeHtml(group.reason)}</span>
        ${group.bonds.map(b => `<span class="res-chip">${escapeHtml(b.name || b.bondName)}</span>`).join('')}
      `).join('');

  // 持有
  holdEl.innerHTML = result.holdList.length === 0
    ? `<span class="empty-hint">无</span>`
    : result.holdList.map(b => `
        <span class="res-chip">${escapeHtml(b.name || b.bondName)}</span>
      `).join('');
}

function renderWeightsForm() {
  const form = document.getElementById('weightsForm');
  if (!form) return;
  form.innerHTML = Object.entries(WEIGHT_LABELS).map(([key, label]) => `
    <div class="weight-row">
      <label for="w_${key}">${label}</label>
      <input type="range" id="w_${key}" min="0" max="50" step="1" value="${state.weights[key] ?? 0}">
      <span class="weight-val" id="wv_${key}">${state.weights[key] ?? 0}%</span>
    </div>
  `).join('');

  Object.keys(WEIGHT_LABELS).forEach(key => {
    const slider = document.getElementById(`w_${key}`);
    const valEl = document.getElementById(`wv_${key}`);
    slider?.addEventListener('input', () => {
      if (valEl) valEl.textContent = `${slider.value}%`;
    });
  });
}

function parseCsvText(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
  const colMap = {
    '代码': 'code', '转债代码': 'code', '债券代码': 'code',
    '转债名称': 'name', '债券简称': 'name', '名称': 'name',
    '评分': 'score',
    '现价': 'price', '最新价': 'price',
    '涨跌幅': 'changePct', '正股涨跌': 'stockChangePct', '正股涨跌幅': 'stockChangePct',
    '溢价率': 'premiumRate', '转股溢价率': 'premiumRate',
    '强赎状态': 'redeemStatus', '强赎剩余天数': 'redeemRemainDays', '强赎触发比': 'redeemTriggerRatio',
    '转股价值': 'convertValue', '剩余年限': 'remainYears',
    '剩余规模(亿)': 'remainSize', '剩余规模': 'remainSize',
    '剩余市值': 'remainMarketCap', '下修状态': 'downwardStatus',
    '纯债溢价率': 'pureBondPremium', '双低': 'doubleLow',
    '成交额(亿)': 'turnoverYi', '前日成交额(万)': 'prevTurnoverWan', '换手率': 'turnoverRate',
    '行业': 'industry', '正股名称': 'stockName', '正股总市值(亿)': 'stockMarketCap',
    '正股波动率': 'stockVolatility', '基金持仓': 'fundHolding'
  };

  return lines.slice(1).map(line => {
    const cells = line.split(',').map(c => c.trim().replace(/^"|"$/g, ''));
    const obj = {};
    headers.forEach((h, i) => {
      const key = colMap[h] || h;
      let val = cells[i] ?? '';
      if (typeof val === 'string' && val.endsWith('%')) val = val.slice(0, -1);
      obj[key] = val;
    });
    return normalizeBond(obj);
  }).filter(b => b.code && b.name);
}

async function handleFileImport(file) {
  if (!file) return;
  try {
    const text = await file.text();
    let imported = [];
    if (file.name.toLowerCase().endsWith('.json')) {
      const parsed = JSON.parse(text);
      const arr = Array.isArray(parsed) ? parsed : (parsed.bonds || []);
      imported = arr.map(normalizeBond);
    } else {
      imported = parseCsvText(text);
    }
    if (imported.length === 0) {
      showAlert('未识别到有效转债记录，请检查文件列头或格式。', 'error');
      return;
    }
    state.allBonds = imported;
    state.updatedAt = `本地导入 (${new Date().toLocaleTimeString('zh-CN', { hour12: false })})`;
    const badge = document.getElementById('updateTimeBadge');
    if (badge) badge.textContent = `数据更新时间：${state.updatedAt}`;
    populateSuggestions();
    renderAll();
    document.getElementById('importModal')?.classList.add('hidden');
    showAlert(`成功导入 ${imported.length} 只可转债数据`, 'success');
  } catch (err) {
    console.error(err);
    showAlert(`文件解析失败：${err.message}`, 'error');
  }
}

function bindEvents() {
  // Theme toggle
  document.getElementById('themeToggle')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });

  // Price pills
  document.querySelectorAll('#maxPriceGroup .pill-radio').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#maxPriceGroup .pill-radio').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const v = btn.getAttribute('data-value');
      state.maxPrice = v === 'none' ? null : Number(v);
      renderAll();
    });
  });

  document.querySelectorAll('#minPriceGroup .pill-radio').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#minPriceGroup .pill-radio').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.minPrice = Number(btn.getAttribute('data-value'));
      renderAll();
    });
  });

  document.querySelectorAll('#scoreModeGroup .pill-radio').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#scoreModeGroup .pill-radio').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.scoreMode = btn.getAttribute('data-value');
      renderAll();
    });
  });

  // Refresh & scroll
  document.getElementById('refreshBtn')?.addEventListener('click', () => loadBondData(true));
  document.getElementById('tabRefreshBtn')?.addEventListener('click', () => loadBondData(true));

  const scrollToRules = () => document.getElementById('rulesSection')?.scrollIntoView({ behavior: 'smooth' });
  document.getElementById('scrollToRulesBtn')?.addEventListener('click', scrollToRules);
  document.getElementById('navRulesBtn')?.addEventListener('click', scrollToRules);
  document.getElementById('navRotationBtn')?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

  // Search
  document.getElementById('searchInput')?.addEventListener('input', e => {
    state.searchQuery = e.target.value.trim().toLowerCase();
    renderRankingTable();
  });

  // Sort headers
  document.querySelectorAll('#rankingTable thead th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const field = th.getAttribute('data-sort');
      if (state.sortField === field) {
        state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      } else {
        state.sortField = field;
        state.sortDir = 'desc';
      }
      renderRankingTable();
    });
  });

  // Show all toggle
  document.getElementById('toggleShowAllBtn')?.addEventListener('click', () => {
    state.showAll = !state.showAll;
    renderRankingTable();
  });

  // Holding input
  const holdingInput = document.getElementById('holdingInput');
  holdingInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
      e.preventDefault();
      if (holdingInput.value.trim()) {
        addHoldingsFromText(holdingInput.value);
        holdingInput.value = '';
      }
    }
  });

  // Remove holding chip (event delegation)
  document.getElementById('holdingTags')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-remove-idx]');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-remove-idx'));
    state.holdings.splice(idx, 1);
    renderHoldingTags();
  });

  // Rebalance action buttons
  document.getElementById('calcRebalanceBtn')?.addEventListener('click', () => runRebalance(true));

  document.getElementById('saveHoldingsBtn')?.addEventListener('click', () => {
    localStorage.setItem('v3_saved_holdings', JSON.stringify(state.holdings));
    showAlert(`已保存当前 ${state.holdings.length} 只持仓到本地浏览器`, 'success');
  });

  document.getElementById('applyRebalanceBtn')?.addEventListener('click', () => {
    if (!state.lastRebalance) {
      showAlert('请先点击「计算调仓」生成调仓结果', 'error');
      return;
    }
    state.holdings = [
      ...state.lastRebalance.holdList.map(b => b.name || b.bondName),
      ...state.lastRebalance.buyList.map(b => b.name || b.bondName)
    ].slice(0, 10);
    localStorage.setItem('v3_saved_holdings', JSON.stringify(state.holdings));
    renderHoldingTags();
    showAlert('已按调仓结果更新并保存当前持仓', 'success');
  });

  document.getElementById('clearHoldingsBtn')?.addEventListener('click', () => {
    state.holdings = [];
    state.lastRebalance = null;
    localStorage.removeItem('v3_saved_holdings');
    document.getElementById('rebalanceOutput')?.classList.add('hidden');
    renderHoldingTags();
    showAlert('已清空持仓记录', 'info');
  });

  document.getElementById('copyResultBtn')?.addEventListener('click', async () => {
    if (!state.lastRebalance) return;
    const buyNames = state.lastRebalance.buyList.map(b => `${b.name || b.bondName} ${b.code}`).join('、') || '无';
    const sellNames = state.lastRebalance.sellGroups
      .map(g => `[${g.reason}] ${g.bonds.map(b => b.name || b.bondName).join('、')}`)
      .join('；') || '无';
    const holdNames = state.lastRebalance.holdList.map(b => b.name || b.bondName).join('、') || '无';
    const text = `转债轮动V3调仓参考 (${state.updatedAt})\n轮入：${buyNames}\n轮出：${sellNames}\n持有：${holdNames}`;
    try {
      await navigator.clipboard.writeText(text);
      showAlert('已复制调仓名单到剪贴板', 'success');
    } catch (_) {
      showAlert('复制失败，请手动选中复制', 'error');
    }
  });

  // Modals open/close
  const openWeights = () => {
    renderWeightsForm();
    document.getElementById('weightsModal')?.classList.remove('hidden');
  };
  const openImport = () => document.getElementById('importModal')?.classList.remove('hidden');

  document.getElementById('openWeightsBtn')?.addEventListener('click', openWeights);
  document.getElementById('navWeightsBtn')?.addEventListener('click', openWeights);
  document.getElementById('openImportBtn')?.addEventListener('click', openImport);
  document.getElementById('navImportBtn')?.addEventListener('click', openImport);

  document.querySelectorAll('[data-close]').forEach(el => {
    el.addEventListener('click', () => {
      document.getElementById(el.getAttribute('data-close'))?.classList.add('hidden');
    });
  });

  document.getElementById('applyWeightsBtn')?.addEventListener('click', () => {
    Object.keys(WEIGHT_LABELS).forEach(key => {
      const slider = document.getElementById(`w_${key}`);
      if (slider) state.weights[key] = Number(slider.value);
    });
    localStorage.setItem('v3_custom_weights', JSON.stringify(state.weights));
    state.scoreMode = 'auto';
    document.querySelectorAll('#scoreModeGroup .pill-radio').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-value') === 'auto');
    });
    document.getElementById('weightsModal')?.classList.add('hidden');
    renderAll();
    showAlert('已应用自定义多因子权重并重新评分', 'success');
  });

  document.getElementById('resetWeightsBtn')?.addEventListener('click', () => {
    state.weights = { ...DEFAULT_WEIGHTS };
    localStorage.removeItem('v3_custom_weights');
    renderWeightsForm();
  });

  document.getElementById('fileInput')?.addEventListener('change', e => {
    handleFileImport(e.target.files?.[0]);
    e.target.value = '';
  });

  document.getElementById('restoreDefaultBtn')?.addEventListener('click', () => {
    document.getElementById('importModal')?.classList.add('hidden');
    loadBondData(true);
  });

  // Floating Back-to-Top
  const topBtn = document.getElementById('backToTopBtn');
  window.addEventListener('scroll', () => {
    topBtn?.classList.toggle('hidden', window.scrollY < 260);
  });
  topBtn?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

function formatScore(v) {
  if (!Number.isFinite(v)) return '--';
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function formatSignedPct(v) {
  if (!Number.isFinite(v)) return '--';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(2)}%`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

document.addEventListener('DOMContentLoaded', () => {
  initSavedState();
  bindEvents();
  loadBondData(false);
});
