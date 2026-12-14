const universe = [
  { name: 'ASML Holding', ticker: 'ASML NA', sector: 'Technology', region: 'Europe', country: 'Netherlands', cap: 286, volatility: 31, liquidity: 91, dividend: 0.8, baseCoupon: 5.18, recallBase: 61, lossBase: 21, monogram: 'AS' },
  { name: 'SAP SE', ticker: 'SAP GY', sector: 'Technology', region: 'Europe', country: 'Germany', cap: 268, volatility: 24, liquidity: 94, dividend: 1.1, baseCoupon: 4.72, recallBase: 68, lossBase: 14, monogram: 'SA' },
  { name: 'Schneider Electric', ticker: 'SU FP', sector: 'Industrials', region: 'Europe', country: 'France', cap: 132, volatility: 22, liquidity: 83, dividend: 1.7, baseCoupon: 4.56, recallBase: 70, lossBase: 12, monogram: 'SE' },
  { name: 'LVMH', ticker: 'MC FP', sector: 'Consumer', region: 'Europe', country: 'France', cap: 319, volatility: 27, liquidity: 89, dividend: 2.2, baseCoupon: 5.04, recallBase: 64, lossBase: 18, monogram: 'LV' },
  { name: 'Novo Nordisk', ticker: 'NOVO B DC', sector: 'Healthcare', region: 'Europe', country: 'Denmark', cap: 246, volatility: 35, liquidity: 88, dividend: 1.3, baseCoupon: 5.72, recallBase: 56, lossBase: 26, monogram: 'NN' },
  { name: 'Airbus SE', ticker: 'AIR FP', sector: 'Industrials', region: 'Europe', country: 'France', cap: 124, volatility: 26, liquidity: 80, dividend: 1.4, baseCoupon: 4.82, recallBase: 66, lossBase: 16, monogram: 'AI' },
  { name: 'Siemens AG', ticker: 'SIE GY', sector: 'Industrials', region: 'Europe', country: 'Germany', cap: 155, volatility: 23, liquidity: 86, dividend: 2.5, baseCoupon: 4.62, recallBase: 69, lossBase: 13, monogram: 'SI' },
  { name: "L'Oréal", ticker: 'OR FP', sector: 'Consumer', region: 'Europe', country: 'France', cap: 219, volatility: 21, liquidity: 84, dividend: 1.6, baseCoupon: 4.38, recallBase: 71, lossBase: 11, monogram: 'LO' },
  { name: 'Sanofi', ticker: 'SAN FP', sector: 'Healthcare', region: 'Europe', country: 'France', cap: 118, volatility: 20, liquidity: 81, dividend: 3.8, baseCoupon: 4.35, recallBase: 72, lossBase: 10, monogram: 'SA' },
  { name: 'Allianz SE', ticker: 'ALV GY', sector: 'Financials', region: 'Europe', country: 'Germany', cap: 131, volatility: 19, liquidity: 82, dividend: 4.6, baseCoupon: 4.21, recallBase: 73, lossBase: 9, monogram: 'AL' },
  { name: 'Rheinmetall', ticker: 'RHM GY', sector: 'Industrials', region: 'Europe', country: 'Germany', cap: 49, volatility: 43, liquidity: 74, dividend: 1.0, baseCoupon: 6.43, recallBase: 48, lossBase: 36, monogram: 'RH' },
  { name: 'Stellantis', ticker: 'STLAM IM', sector: 'Consumer', region: 'Europe', country: 'Netherlands', cap: 38, volatility: 37, liquidity: 78, dividend: 7.4, baseCoupon: 5.91, recallBase: 53, lossBase: 29, monogram: 'ST' },
  { name: 'NVIDIA', ticker: 'NVDA UW', sector: 'Technology', region: 'United States', country: 'United States', cap: 4120, volatility: 48, liquidity: 98, dividend: 0.03, baseCoupon: 7.02, recallBase: 42, lossBase: 43, monogram: 'NV' },
  { name: 'Microsoft', ticker: 'MSFT UW', sector: 'Technology', region: 'United States', country: 'United States', cap: 3610, volatility: 25, liquidity: 99, dividend: 0.7, baseCoupon: 4.78, recallBase: 67, lossBase: 15, monogram: 'MS' },
  { name: 'Apple', ticker: 'AAPL UW', sector: 'Technology', region: 'United States', country: 'United States', cap: 3290, volatility: 29, liquidity: 99, dividend: 0.5, baseCoupon: 5.11, recallBase: 63, lossBase: 19, monogram: 'AP' },
  { name: 'JPMorgan Chase', ticker: 'JPM UN', sector: 'Financials', region: 'United States', country: 'United States', cap: 811, volatility: 25, liquidity: 95, dividend: 2.0, baseCoupon: 4.75, recallBase: 67, lossBase: 15, monogram: 'JP' }
];

const state = {
  target: 5,
  maturity: 5,
  frequency: 'quarterly',
  autocallBarrier: 100,
  couponBarrier: 60,
  region: 'Europe',
  sector: 'All sectors',
  minCap: 10,
  maxVol: 40,
  minLiquidity: 55,
  search: '',
  sort: 'score',
  sortDirection: 'asc',
  rankingMode: 'closest',
  selected: [],
  lastRun: Date.now()
};

const $ = (selector) => document.querySelector(selector);
const rowsEl = $('#candidate-rows');
const toastEl = $('#toast');
let toastTimer;
let activeDetail = null;

function estimate(stock) {
  const frequencyAdjustment = state.frequency === 'monthly' ? 0.12 : state.frequency === 'semiannual' ? -0.10 : 0;
  const coupon = stock.baseCoupon + (state.maturity - 5) * 0.09 + (100 - state.autocallBarrier) * 0.018 + (60 - state.couponBarrier) * 0.016 + frequencyAdjustment;
  const recall = clamp(stock.recallBase - (state.autocallBarrier - 100) * 0.42 - (state.maturity - 5) * 2.2 + (state.frequency === 'monthly' ? 2 : 0), 8, 92);
  const loss = clamp(stock.lossBase + (state.maturity - 5) * 2.2 + (state.couponBarrier - 60) * 0.11 + (state.autocallBarrier - 100) * 0.17, 3, 70);
  const gap = coupon - state.target;
  const score = Math.abs(gap) + loss * 0.023 + stock.volatility * 0.006 - stock.liquidity * 0.0025;
  return { ...stock, coupon, recall, loss, gap, score };
}

function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function formatPct(value, digits = 1) { return `${value.toFixed(digits)}%`; }
function formatGap(value) { const sign = value > 0 ? '+' : ''; return `${sign}${value.toFixed(1)} pp`; }

function eligibleRows() {
  const query = state.search.trim().toLowerCase();
  return universe
    .filter((stock) => state.region === 'Global' || stock.region === state.region)
    .filter((stock) => state.sector === 'All sectors' || stock.sector === state.sector)
    .filter((stock) => stock.cap >= state.minCap)
    .filter((stock) => stock.volatility <= state.maxVol)
    .filter((stock) => stock.liquidity >= state.minLiquidity)
    .filter((stock) => !query || `${stock.name} ${stock.ticker} ${stock.sector}`.toLowerCase().includes(query))
    .map(estimate)
    .sort((a, b) => {
      if (state.sort === 'score') {
        if (state.rankingMode === 'economics') return b.coupon - a.coupon;
        if (state.rankingMode === 'risk') return (a.loss + a.volatility * 0.35) - (b.loss + b.volatility * 0.35);
        if (state.rankingMode === 'liquidity') return b.liquidity - a.liquidity;
        if (state.rankingMode === 'adjusted') return a.score - b.score;
        return Math.abs(a.gap) - Math.abs(b.gap) || a.score - b.score;
      }
      const direction = state.sortDirection === 'asc' ? 1 : -1;
      if (state.sort === 'score') return a.score - b.score;
      const left = state.sort === 'name' ? a.name.toLowerCase() : a[state.sort];
      const right = state.sort === 'name' ? b.name.toLowerCase() : b[state.sort];
      return (left > right ? 1 : left < right ? -1 : 0) * direction;
    });
}

function riskClass(value) {
  if (value >= 30) return 'high';
  if (value >= 20) return 'elevated';
  return 'low';
}

function recallClass(value) {
  if (value >= 65) return 'low';
  if (value >= 52) return 'elevated';
  return 'high';
}

function fitBadgeLabel() {
  return ({ closest: 'closest fit', economics: 'highest coupon', risk: 'lowest risk', liquidity: 'most liquid', adjusted: 'risk-adjusted' })[state.rankingMode];
}

function renderRows() {
  const candidates = eligibleRows();
  const targetMet = candidates.filter((item) => Math.abs(item.gap) <= 0.5).length;
  rowsEl.innerHTML = candidates.map((item, index) => {
    const selected = state.selected.includes(item.ticker);
    const gapClass = Math.abs(item.gap) <= 0.5 ? 'close' : item.gap < -0.5 ? 'under' : 'over';
    const callClass = recallClass(item.recall);
    const lossClass = riskClass(item.loss);
    return `<tr class="${selected ? 'is-selected ' : ''}${index === 0 ? 'top-candidate' : ''}" data-ticker="${item.ticker}">
      <td><input class="select-checkbox" type="checkbox" aria-label="Add ${item.name} to shortlist" data-select="${item.ticker}" ${selected ? 'checked' : ''} ${!selected && state.selected.length >= 3 ? 'disabled' : ''}></td>
      <td><div class="company-cell"><span class="company-monogram">${item.monogram}</span><span class="company-name"><strong>${item.name}${index === 0 ? `<span class="rank-badge"><i></i>${fitBadgeLabel()}</span>` : ''}</strong><small>${item.ticker} · ${item.sector}</small></span></div></td>
      <td><span class="coupon-value">${formatPct(item.coupon)}</span><div class="coupon-meter"><span style="width:${clamp(item.coupon / 8 * 100, 8, 100)}%"></span></div></td>
      <td><span class="gap-value ${gapClass}">${formatGap(item.gap)}</span></td>
      <td><span class="risk-cell ${callClass}"><i></i>${formatPct(item.recall, 0)}</span></td>
      <td><span class="risk-cell ${lossClass}"><i></i>${formatPct(item.loss, 0)}</span></td>
      <td><span class="metric-cell">${formatPct(item.volatility, 0)}</span></td>
      <td><span class="metric-cell">${item.liquidity}<span class="liquidity-track"><i style="width:${item.liquidity}%"></i></span></span></td>
      <td><button class="detail-button" type="button" data-detail="${item.ticker}" aria-label="View ${item.name} details"><svg viewBox="0 0 16 16"><path d="M3 8s1.8-3.5 5-3.5S13 8 13 8s-1.8 3.5-5 3.5S3 8 3 8Z"/><circle cx="8" cy="8" r="1.4"/></svg></button></td>
    </tr>`;
  }).join('');

  const empty = candidates.length === 0;
  $('#empty-state').hidden = !empty;
  $('.candidate-table').hidden = empty;
  $('#result-count').textContent = `${candidates.length} ${candidates.length === 1 ? 'name' : 'names'}`;
  $('#showing-count').textContent = `Showing ${candidates.length} of ${universe.filter((item) => state.region === 'Global' || item.region === state.region).length} synthetic names`;
  $('#results-subtitle').textContent = `Ranked for a ${state.target.toFixed(1)}% target coupon · ${state.region === 'Global' ? 'Global developed' : state.region} · ${state.sector}`;
  if (empty) $('#showing-count').textContent = 'No eligible names';
  if (targetMet) $('#result-count').setAttribute('title', `${targetMet} candidate${targetMet === 1 ? '' : 's'} within 0.5 percentage points of target`);
  attachRowActions();
  renderComparison();
}

function attachRowActions() {
  rowsEl.querySelectorAll('[data-select]').forEach((input) => input.addEventListener('change', () => {
    const ticker = input.dataset.select;
    if (input.checked && !state.selected.includes(ticker) && state.selected.length < 3) state.selected.push(ticker);
    else if (!input.checked) state.selected = state.selected.filter((item) => item !== ticker);
    else input.checked = false;
    renderRows();
  }));
  rowsEl.querySelectorAll('[data-detail]').forEach((button) => button.addEventListener('click', () => openDetail(button.dataset.detail)));
}

function renderComparison() {
  const panel = $('#comparison-content');
  const candidates = state.selected.map((ticker) => universe.find((item) => item.ticker === ticker)).filter(Boolean).map(estimate);
  $('#nav-shortlist-count').textContent = String(state.selected.length);
  $('#comparison-status').textContent = candidates.length ? `${candidates.length} of 3 names selected` : 'Select up to 3 names to compare';
  $('#clear-selection').hidden = candidates.length === 0;
  $('#comparison-title').textContent = candidates.length ? 'Compare payoff feasibility' : 'Target economics at a glance';
  if (!candidates.length) {
    panel.innerHTML = '<div class="comparison-route" id="comparison-route"></div><div class="comparison-placeholder"><span class="placeholder-route" aria-hidden="true"><i></i><i></i><i></i></span><span>Shortlist names in the table to compare their payoff profiles.</span></div>';
    return;
  }
  const periods = observationPeriods();
  const cards = candidates.map((item) => `<article class="compare-item"><div class="compare-item-top"><strong>${item.name}</strong><span>${formatPct(item.coupon)} modelled</span></div><div class="compare-track" aria-label="${periods.length} ${state.frequency} observations over ${state.maturity} years"><span>${periods.map((_, index) => `<i title="Observation ${index + 1}"></i>`).join('')}</span></div><div class="compare-caption"><span>Issue · 100%</span><span>Coupon barrier · ${state.couponBarrier}%</span><span>Maturity</span></div></article>`).join('');
  panel.innerHTML = `<div class="comparison-route has-items" id="comparison-route" style="--selected-count:${candidates.length}">${cards}</div><div class="compare-metrics"><span><b>Target coupon</b>${state.target.toFixed(1)}% p.a.</span><span><b>Modelled recall</b>${formatPct(candidates.reduce((sum, item) => sum + item.recall, 0) / candidates.length, 0)} avg.</span><span><b>Modelled loss</b>${formatPct(candidates.reduce((sum, item) => sum + item.loss, 0) / candidates.length, 0)} avg.</span></div><div class="comparison-footnote">The route shows observation dates, not a forecast of the underlying's path. All metrics are synthetic estimates.</div>`;
}

function observationPeriods() {
  const frequencyFactor = state.frequency === 'monthly' ? 12 : state.frequency === 'semiannual' ? 2 : 4;
  return Array.from({ length: state.maturity * frequencyFactor }, (_, index) => index + 1);
}

function renderJourney() {
  const countPerYear = state.frequency === 'monthly' ? 12 : state.frequency === 'semiannual' ? 2 : 4;
  const count = state.maturity * countPerYear;
  $('#observation-count').textContent = `${count} ${count === 1 ? 'date' : 'dates'}`;
  const observationStops = Array.from({ length: count }, (_, index) => {
    const annualMark = (index + 1) % countPerYear === 0;
    const yearLabel = annualMark ? `Y${Math.ceil((index + 1) / countPerYear)}` : '';
    return `<span class="route-stop ${index === 0 ? 'start' : 'call'}"><i></i><small>${yearLabel}</small></span>`;
  }).join('');
  $('#route-stops').innerHTML = `${observationStops}<span class="route-stop end"><i></i><small>MAT</small></span>`;
  $('#journey-route').setAttribute('aria-label', `${count} ${state.frequency} observation markers plus maturity across ${state.maturity} years`);
}

function updateState() {
  state.target = clamp(parseFloat($('#target-coupon').value) || 0, 0, 20);
  state.maturity = Number($('#maturity').value);
  state.frequency = $('#frequency').value;
  state.autocallBarrier = Number($('#autocall-barrier').value) || 100;
  state.couponBarrier = Number($('#coupon-barrier').value) || 60;
  state.region = $('#region').value;
  state.sector = $('#sector').value;
  state.minCap = Number($('#min-cap').value);
  state.maxVol = Number($('#max-vol').value);
  state.minLiquidity = Number($('#min-liquidity').value);
  state.search = $('#search').value;
  const currentTickers = new Set(eligibleRows().map((item) => item.ticker));
  state.selected = state.selected.filter((ticker) => currentTickers.has(ticker));
  $('#cap-value').textContent = state.minCap === 0 ? 'Any size' : `€${state.minCap}bn`;
  renderJourney();
  renderRows();
}

function runScreen() {
  updateState();
  state.lastRun = Date.now();
  $('#last-run').textContent = 'Model run · just now';
  const button = $('#run-button');
  button.disabled = true;
  button.innerHTML = '<span class="run-spinner" aria-hidden="true"></span>Running screen';
  window.setTimeout(() => {
    button.disabled = false;
    button.innerHTML = '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2.5v13M2.5 9h13M4.4 4.4l9.2 9.2M13.6 4.4l-9.2 9.2" /></svg>Run screen <span class="button-shortcut">↵</span>';
    toast(`${eligibleRows().length} synthetic candidates screened against your criteria.`);
  }, 420);
}

function resetFilters() {
  $('#target-coupon').value = '5.0';
  $('#maturity').value = '5';
  $('#frequency').value = 'quarterly';
  $('#autocall-barrier').value = '100';
  $('#coupon-barrier').value = '60';
  $('#region').value = 'Europe';
  $('#sector').value = 'All sectors';
  $('#min-cap').value = '10';
  $('#max-vol').value = '40';
  $('#min-liquidity').value = '55';
  $('#search').value = '';
  $('#ranking-mode').value = 'closest';
  state.rankingMode = 'closest';
  state.sort = 'score';
  state.selected = [];
  updateState();
  toast('Product settings and screen criteria reset.');
}

function openDetail(ticker) {
  const stock = estimate(universe.find((item) => item.ticker === ticker));
  const fitText = Math.abs(stock.gap) <= 0.5
    ? `Its modelled coupon is within ${Math.abs(stock.gap).toFixed(1)} percentage points of your target.`
    : `Its modelled coupon is ${Math.abs(stock.gap).toFixed(1)} percentage points ${stock.gap < 0 ? 'below' : 'above'} your target.`;
  const riskText = stock.loss >= 25 ? 'The simplified loss estimate is elevated; review the downside profile before shortlisting.' : 'The simplified loss estimate sits below 25% in this synthetic scenario.';
  activeDetail = ticker;
  $('#detail-title').textContent = stock.name;
  $('#detail-content').innerHTML = `<p class="dialog-intro">${stock.ticker} · ${stock.country} · ${stock.sector}<br>All company metrics and model outputs are synthetic demonstration values.</p><div class="detail-stats"><div class="detail-stat"><span>Modelled coupon</span><strong>${formatPct(stock.coupon)}</strong></div><div class="detail-stat"><span>Difference vs target</span><strong>${formatGap(stock.gap)}</strong></div><div class="detail-stat"><span>Modelled recall probability</span><strong>${formatPct(stock.recall, 0)}</strong></div><div class="detail-stat"><span>Modelled loss probability</span><strong>${formatPct(stock.loss, 0)}</strong></div><div class="detail-stat"><span>Assumed market cap</span><strong>€${stock.cap.toLocaleString('en-US')}bn</strong></div><div class="detail-stat"><span>Assumed volatility</span><strong>${formatPct(stock.volatility, 0)}</strong></div><div class="detail-stat"><span>Liquidity score</span><strong>${stock.liquidity} / 100</strong></div><div class="detail-stat"><span>Assumed dividend yield</span><strong>${formatPct(stock.dividend)}</strong></div></div><p class="detail-note"><strong>Screen explanation</strong><br>${fitText} ${riskText}</p><p class="detail-note">Indicative proxy only. Coupon is not a quote and excludes issuer funding, distribution margin, hedging costs, and live volatility-surface calibration.</p>`;
  $('#detail-shortlist').disabled = state.selected.includes(ticker) || state.selected.length >= 3;
  $('#detail-shortlist').textContent = state.selected.includes(ticker) ? 'Already shortlisted' : state.selected.length >= 3 ? 'Shortlist full' : 'Add to shortlist';
  $('#detail-dialog').showModal();
}

function exportShortlist() {
  const selected = state.selected.length ? state.selected.map((ticker) => universe.find((item) => item.ticker === ticker)).filter(Boolean).map(estimate) : eligibleRows();
  if (!selected.length) { toast('There are no candidates to export. Widen your criteria and try again.'); return; }
  const headers = ['Name', 'Ticker', 'Sector', 'Region', 'Market cap (synthetic EUR bn)', 'Modelled coupon (indicative %)', 'Gap vs target (pp)', 'Modelled recall (%)', 'Modelled loss (%)', 'Volatility (synthetic %)', 'Liquidity (synthetic score)'];
  const lines = selected.map((item) => [item.name, item.ticker, item.sector, item.region, item.cap, item.coupon.toFixed(2), item.gap.toFixed(2), item.recall.toFixed(1), item.loss.toFixed(1), item.volatility, item.liquidity].map(csvCell).join(','));
  const csv = [headers.join(','), ...lines, '', `Assumptions,"Synthetic inputs; simplified illustrative model; not a quote."`].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'underlying-lab-shortlist.csv';
  anchor.click();
  URL.revokeObjectURL(url);
  toast(`${selected.length} ${selected.length === 1 ? 'candidate' : 'candidates'} exported as a synthetic indicative CSV.`);
}

function csvCell(value) { return `"${String(value).replaceAll('"', '""')}"`; }
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('visible'), 3000);
}

$('#target-coupon').addEventListener('input', updateState);
$('#maturity').addEventListener('change', updateState);
$('#frequency').addEventListener('change', updateState);
$('#autocall-barrier').addEventListener('input', updateState);
$('#coupon-barrier').addEventListener('input', updateState);
$('#region').addEventListener('change', updateState);
$('#sector').addEventListener('change', updateState);
$('#min-cap').addEventListener('input', updateState);
$('#max-vol').addEventListener('change', updateState);
$('#min-liquidity').addEventListener('change', updateState);
$('#search').addEventListener('input', updateState);
$('#run-button').addEventListener('click', runScreen);
$('#reset-button').addEventListener('click', resetFilters);
$('#clear-filters').addEventListener('click', () => {
  $('#region').value = 'Europe'; $('#sector').value = 'All sectors'; $('#min-cap').value = '0'; $('#max-vol').value = '100'; $('#min-liquidity').value = '0'; $('#search').value = '';
  updateState(); toast('Universe filters cleared.');
});
$('#empty-reset').addEventListener('click', () => { $('#search').value = ''; $('#min-cap').value = '0'; $('#max-vol').value = '100'; $('#min-liquidity').value = '0'; updateState(); });
$('#clear-selection').addEventListener('click', () => { state.selected = []; renderRows(); });
$('#export-button').addEventListener('click', exportShortlist);
$('#search').addEventListener('keydown', (event) => { if (event.key === 'Enter') runScreen(); });
$('#min-cap').addEventListener('change', () => { state.minCap = Number($('#min-cap').value); updateState(); });
document.querySelectorAll('.sort-button').forEach((button) => button.addEventListener('click', () => {
  const sort = button.dataset.sort;
  if (state.sort === sort) state.sortDirection = state.sortDirection === 'asc' ? 'desc' : 'asc';
  else { state.sort = sort; state.sortDirection = sort === 'name' || sort === 'gap' || sort === 'loss' || sort === 'volatility' ? 'asc' : 'desc'; }
  $('#ranking-mode').value = 'closest'; state.rankingMode = 'closest';
  document.querySelectorAll('.sort-button').forEach((item) => item.classList.toggle('sorted', item === button));
  renderRows();
}));
$('#ranking-mode').addEventListener('change', () => {
  state.rankingMode = $('#ranking-mode').value;
  state.sort = 'score';
  document.querySelectorAll('.sort-button').forEach((item) => item.classList.remove('sorted'));
  renderRows();
});
$('#assumptions-open').addEventListener('click', () => $('#assumptions-dialog').showModal());
$('#methodology-nav').addEventListener('click', () => $('#assumptions-dialog').showModal());
$('#dismiss-notice').addEventListener('click', () => $('.notice-banner').remove());
document.querySelectorAll('.dialog-close').forEach((button) => button.addEventListener('click', () => button.closest('dialog').close()));
document.querySelectorAll('dialog').forEach((dialog) => dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); }));
$('#detail-shortlist').addEventListener('click', () => {
  if (!activeDetail || state.selected.includes(activeDetail) || state.selected.length >= 3) return;
  state.selected.push(activeDetail);
  $('#detail-dialog').close();
  renderRows();
  toast(`${universe.find((item) => item.ticker === activeDetail).name} added to shortlist.`);
});
document.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !['INPUT', 'SELECT', 'BUTTON'].includes(document.activeElement.tagName) && !document.querySelector('dialog[open]')) runScreen(); });

renderJourney();
renderRows();
