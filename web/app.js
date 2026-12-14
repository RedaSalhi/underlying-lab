import { request as localRequest } from './local-api.js';
// Underlying Lab — client. Every figure comes from the /api engine; the client only
// renders product specs, sorts and draws.

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const STORE_KEY = 'underlying-lab.v3';
const PER_YEAR = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1 };
const MAX_PICKS = 4;
const DEFAULT_TARGETS = { coupon: 8, protection_barrier: 60, coupon_barrier: 70, barrier: 60, participation: 100, down_participation: 100, protection: 90, cap: 130 };
const SHORT = { athena: 'Athena', phoenix: 'Phoenix', brc: 'reverse convertible', participation: 'participation note', twinwin: 'Twin Win' };
const FILTER_DEFAULTS = { region: 'Eurozone', sector: 'All sectors', min_market_cap: 10, min_adv: 20, max_vol: 45, vol_source: 'auto', require_implied: false, include: [], exclude: [] };
const VOL_TAG = {
  implied: ['IV', 'iv', 'Implied, solved from the stock\'s own listed options'],
  adr: ['ADR', 'iv', 'Implied from the US listing\'s options, rescaled to the local line'],
  scaled: ['IVx', 'ivx', 'Realised 1y × Euro Stoxx 50 implied/realised ratio (no options on this name)'],
  realized: ['HV', 'hv', 'Realised 1y, no implied vol available'],
};

const state = {
  specs: null,
  form: loadForm(),
  result: null,
  rank: 'closest',
  column: null,
  search: '',
  picks: [],
  focus: null,
  status: null,
  controller: null,
  lastFocusEl: null,
};

// ------------------------------------------------------------------ utilities
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pct = (v, d = 1) => (v == null || Number.isNaN(v) ? '—' : `${(v * 100).toFixed(d)}%`);
const num = (v, d = 0) => (v == null ? '—' : v.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }));
const signed = (v, d = 2) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d)}`;
const fmtDate = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const byTicker = (t) => state.result?.candidates.find((c) => c.ticker === t);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const spec = () => state.specs[state.form.product];
const isCoupon = (u) => u.unit === '% p.a.';
const unitShort = (u) => (isCoupon(u) ? '%' : u.unit);
const fmtSolved = (v, u, d = 2) => (v == null ? 'n/a' : `${v.toFixed(isCoupon(u) ? d : 1)}${unitShort(u)}`);
const fmtGap = (g, u) => `${signed(g, isCoupon(u) ? 2 : 1)} ${isCoupon(u) ? 'pp' : 'pts'}`;

function loadForm() {
  const base = { product: 'athena', solve: 'coupon', params: {}, targets: {}, ...FILTER_DEFAULTS };
  try { return { ...base, ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') }; } catch { return base; }
}
const saveForm = () => localStorage.setItem(STORE_KEY, JSON.stringify(state.form));

let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3400);
}

// Static by default: data from web/data/market.json, pricing in Web Workers (local-api.js).
// Set mode: 'server' in config.js to talk to the FastAPI backend instead.
const SERVER_MODE = (globalThis.UNDERLYING_LAB_CONFIG || {}).mode === 'server';

async function api(path, body, signal) {
  if (!SERVER_MODE) return localRequest(path, body, signal);
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET', signal,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data.detail;
    throw new Error(typeof d === 'string' ? d : Array.isArray(d) ? d.map((x) => x.msg).join('; ') : `Request failed (${res.status})`);
  }
  return data;
}

function universeNote(r) {
  const u = r.universe;
  if (!u) return '';
  const n = (v) => v.toLocaleString('en-GB');
  if (u.snapshot != null) {
    return ` Universe: ${n(u.size)} US and euro area listings (${u.source}); the ${n(u.snapshot)} above €${u.floor.min_market_cap_eur_bn}bn cap and €${u.floor.min_adv_eur_m}m daily value traded are published, ${n(u.in_scope)} of them in this region and sector. Market data ${new Date(r.data_as_of).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.`;
  }
  return ` Universe: ${n(u.size)} US and euro area listings (${u.source}); ${n(u.in_scope)} in this region and sector, ${n(u.prefiltered)} below the size or liquidity floor before any download.`;
}

// ------------------------------------------------------------------ product form
function params() {
  const p = state.form.params[state.form.product] ||= {};
  for (const f of spec().params) if (!(f.key in p)) p[f.key] = f.default;
  return p;
}
function target() {
  const key = `${state.form.product}.${state.form.solve}`;
  if (!(key in state.form.targets)) state.form.targets[key] = DEFAULT_TARGETS[state.form.solve] ?? 0;
  return state.form.targets[key];
}

// ------------------------------------------------------------------ product picker
// A listbox rather than a native <select>: the options carry a one-line description and are
// grouped by payoff family, which the OS-drawn select menu cannot show.
const PRODUCT_GROUPS = { autocall: 'Autocalls', brc: 'Yield', participation: 'Participation', twinwin: 'Participation' };
const TAGLINE = {
  athena: 'Coupons accrue, paid on early call or at maturity',
  phoenix: 'Conditional coupon on each date, with memory',
  brc: 'Guaranteed coupon against a knock-in put',
  participation: 'Capital floor, leveraged upside, optional cap',
  twinwin: 'Gains whichever way the stock moves, above a barrier',
};
const CHECK = '<svg class="opt-check" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.4 2.9 2.8 6.1-6.4"/></svg>';

function renderProductPicker() {
  $('#product-name').textContent = spec().name;
  const groups = [];
  for (const [key, s] of Object.entries(state.specs)) {
    const label = PRODUCT_GROUPS[s.family] || 'Other';
    let g = groups.find((x) => x.label === label);
    if (!g) groups.push(g = { label, items: [] });
    g.items.push([key, s]);
  }
  $('#product-menu').innerHTML = groups.map((g, gi) => `
    <li role="presentation" class="opt-group" id="grp-${gi}">${esc(g.label)}</li>
    ${g.items.map(([key, s]) => `<li role="option" class="opt" id="opt-${key}" data-value="${key}" aria-selected="${key === state.form.product}">
      <span class="opt-name">${esc(s.name)}</span><span class="opt-desc">${esc(TAGLINE[key] || '')}</span>${CHECK}</li>`).join('')}`).join('');
}

const pickerOpen = () => $('#product-menu').dataset.open === 'true';

function openPicker() {
  $('#product-menu').dataset.open = 'true';
  $('#product-trigger').setAttribute('aria-expanded', 'true');
  setActiveOption($(`#opt-${state.form.product}`));
  $('#product-menu').focus({ preventScroll: true });
}

function closePicker({ restoreFocus = true } = {}) {
  if (!pickerOpen()) return;
  $('#product-menu').dataset.open = 'false';
  $('#product-trigger').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('#product-trigger').focus({ preventScroll: true });
}

function setActiveOption(li) {
  if (!li) return;
  $$('#product-menu .opt').forEach((o) => o.classList.toggle('active', o === li));
  $('#product-menu').setAttribute('aria-activedescendant', li.id);
  li.scrollIntoView({ block: 'nearest' });
}

function selectProduct(key) {
  closePicker();
  if (key === state.form.product) return;
  state.form.product = key;
  state.picks = [];
  renderProductPicker(); renderTermSheet(); saveForm(); runScreen({ quiet: true });
}

function bindPicker() {
  const trigger = $('#product-trigger'), menu = $('#product-menu');
  trigger.addEventListener('click', () => (pickerOpen() ? closePicker() : openPicker()));
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openPicker(); }
  });
  menu.addEventListener('click', (e) => { const li = e.target.closest('.opt'); if (li) selectProduct(li.dataset.value); });
  menu.addEventListener('pointermove', (e) => { const li = e.target.closest('.opt'); if (li && !li.classList.contains('active')) setActiveOption(li); });
  menu.addEventListener('keydown', (e) => {
    const opts = $$('#product-menu .opt');
    const i = opts.findIndex((o) => o.classList.contains('active'));
    const go = (j) => { e.preventDefault(); setActiveOption(opts[(j + opts.length) % opts.length]); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(opts.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (opts[i]) selectProduct(opts[i].dataset.value); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePicker(); }
    else if (e.key === 'Tab') closePicker({ restoreFocus: false });
  });
  document.addEventListener('pointerdown', (e) => {
    if (pickerOpen() && !e.target.closest('#product-picker')) closePicker({ restoreFocus: false });
  });
}

function renderTermSheet() {
  const s = spec();
  if (!s.unknowns[state.form.solve]) state.form.solve = Object.keys(s.unknowns)[0];
  const p = params();
  const u = s.unknowns[state.form.solve];
  $('#product-summary').textContent = s.summary;
  { const k = Object.keys(s.unknowns).length; $('#solve-group').style.setProperty('--n', k === 4 ? 2 : k); }
  $('#solve-group').innerHTML = Object.entries(s.unknowns).map(([key, x]) => `
    <label><input type="radio" name="solve" value="${key}" ${key === state.form.solve ? 'checked' : ''}><span>${esc(x.label)}</span></label>`).join('');
  $('#target-label').textContent = `Target ${u.label.toLowerCase()}`;
  $('#target-unit').textContent = u.unit;
  const t = $('#target');
  t.step = isCoupon(u) ? 0.25 : 5;
  t.value = isCoupon(u) ? Number(target()).toFixed(2) : target();

  $('#product-terms').innerHTML = s.params.filter((f) => f.key !== state.form.solve).map((f) => {
    const id = `p-${f.key}`;
    const label = `<dt><label for="${id}">${esc(f.label)}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</label></dt>`;
    if (f.type === 'select') {
      return `<div class="term">${label}<dd><select id="${id}" data-param="${f.key}">${f.options.map(([v, l]) => `<option value="${v}" ${String(p[f.key]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></dd></div>`;
    }
    return `<div class="term">${label}<dd class="unit"><input id="${id}" data-param="${f.key}" type="number" step="${f.step}" min="${f.min}" max="${f.max}" value="${p[f.key]}"><i>${esc(f.unit === '% p.a.' ? '%' : f.unit)}</i></dd></div>`;
  }).join('');
  renderPayoff();
  renderHeadline();
}

function readFilters() {
  const f = state.form;
  f.sector = $('#sector').value;
  f.min_market_cap = Number($('#min-cap').value);
  f.min_adv = Number($('#min-adv').value);
  f.max_vol = Number($('#max-vol').value);
  f.vol_source = $('#vol-source').value;
  f.require_implied = $('#require-implied').checked;
  f.region = $('input[name="region"]:checked').value;
}

function writeFilters() {
  const f = state.form;
  $('#sector').value = f.sector; $('#min-cap').value = f.min_market_cap; $('#min-adv').value = f.min_adv;
  $('#max-vol').value = f.max_vol; $('#vol-source').value = f.vol_source; $('#require-implied').checked = !!f.require_implied;
  $(`input[name="region"][value="${f.region}"]`).checked = true;
  renderChips();
}

/** Values the engine will see, with the solved term set to its target for display. */
function effectiveParams() {
  return { ...params(), [state.form.solve]: Number(target()) };
}

function validate() {
  const p = params();
  const fam = spec().family;
  if (fam === 'autocall' && Number(p.first_call) >= Number(p.maturity)) return 'The first autocall date must fall before maturity.';
  for (const f of spec().params) {
    if (f.type === 'select' || f.key === state.form.solve) continue;
    const v = Number(p[f.key]);
    if (p[f.key] === '' || !(v >= f.min && v <= f.max)) return `${f.label} must be between ${f.min} and ${f.max}${f.unit === '% p.a.' ? '%' : f.unit}.`;
  }
  if (target() === '' || !Number.isFinite(Number(target()))) return 'Enter a target value.';
  return null;
}

function payload() {
  const f = state.form;
  return {
    product: f.product, solve: f.solve, target: Number(target()), params: params(),
    filters: { region: f.region, sector: f.sector, min_market_cap: f.min_market_cap, min_adv: f.min_adv, max_vol: f.max_vol,
      vol_source: f.vol_source, require_implied: !!f.require_implied, include: f.include, exclude: f.exclude },
  };
}

// ------------------------------------------------------------------ headline + payoff
function renderHeadline() {
  const s = spec();
  const u = s.unknowns[state.form.solve];
  const t = Number(target());
  const v = `<em>${isCoupon(u) ? t.toFixed(2) : t}%</em>`;
  const short = SHORT[state.form.product];
  const q = {
    coupon: `Which underlying funds a ${v} coupon on this ${short}?`,
    participation: `Which underlying gives ${v} participation on this ${short}?`,
    down_participation: `Which underlying pays back falls at ${v} on this ${short}?`,
    protection: `Which underlying allows ${v} capital protection on this ${short}?`,
    cap: `Which underlying allows a ${v} cap on this ${short}?`,
  }[state.form.solve] || `Which underlying allows a ${v} ${u.label.toLowerCase().replace(/-/g, '\u2011')} on this ${short}?`;
  $('#question').innerHTML = q;
  $('#results-eyebrow').textContent = `${s.name} · solving for ${u.label.toLowerCase()}`;

  const p = params();
  const parts = s.params.filter((f) => f.key !== state.form.solve).map((f) => {
    const val = p[f.key];
    if (f.type === 'select') {
      const label = f.options.find(([k]) => k === String(val))?.[1] ?? val;
      return f.key === 'maturity' ? `<b>${esc(label)}</b>` : `${esc(f.label.toLowerCase())} <b>${esc(String(label).toLowerCase())}</b>`;
    }
    if (f.key === 'cap' && Number(val) === 0) return 'uncapped';
    return `${esc(f.label.toLowerCase())} <b>${val}${f.unit === '% p.a.' ? '% p.a.' : esc(f.unit)}</b>`;
  });
  const fees = Number(p.fees ?? 2), spread = Number(p.funding_spread_bp ?? 0);
  parts.push(`priced at <b>${(100 - fees).toFixed(2)}</b> after ${fees.toFixed(2)}% fees${spread ? `, funding ${spread > 0 ? '+' : ''}${spread} bp` : ''}`);
  $('#terms-line').innerHTML = parts.join(' · ');
}

function payoffSeries() {
  const p = effectiveParams();
  const n = (k) => Number(p[k]) / 100;
  switch (state.form.product) {
    case 'athena': {
      const c = n('coupon') * Number(p.maturity);
      return { caption: 'Redemption at maturity if never called, per 100', lines: [{ f: (s) => (s >= n('final_barrier') ? 100 * (1 + c) : s >= n('protection_barrier') ? 100 : 100 * s) }], marks: [n('protection_barrier'), n('final_barrier')] };
    }
    case 'phoenix':
      return { caption: 'Capital at maturity if never called, per 100. Coupons are paid along the way above the coupon barrier.', lines: [{ f: (s) => (s >= n('protection_barrier') ? 100 : 100 * s) }], marks: [n('protection_barrier'), n('coupon_barrier')] };
    case 'brc':
      return { caption: `Capital at maturity per 100, plus ${Number(p.coupon).toFixed(2)}% p.a. coupons in every case`, lines: [{ f: () => 100 }, { f: (s) => 100 * Math.min(s, 1), cls: 'curve alt' }], marks: [n('barrier'), 1], legend: ['barrier never hit', 'barrier hit'] };
    case 'twinwin': {
      const up = n('participation'), dn = n('down_participation'), b = n('barrier'), cap = n('cap');
      const gainUp = (s) => up * Math.max((cap > 1 ? Math.min(s, cap) : s) - 1, 0);
      return {
        caption: `Redemption at maturity per 100. Above the ${Math.round(b * 100)}% barrier a fall is paid as a gain; below it the note follows the stock.`,
        lines: [
          { f: (s) => 100 * (s >= 1 ? 1 + gainUp(s) : s >= b ? 1 + dn * (1 - s) : s) },
          ...(p.monitoring === 'continuous' ? [{ f: (s) => 100 * (s >= 1 ? 1 + gainUp(s) : s), cls: 'curve alt' }] : []),
        ],
        marks: cap > 1 ? [b, 1, cap] : [b, 1],
        legend: p.monitoring === 'continuous' ? ['barrier never hit', 'barrier hit'] : null,
      };
    }
    default: {
      const floor = n('protection'), lev = n('participation'), cap = n('cap');
      return { caption: 'Redemption at maturity per 100', lines: [{ f: (s) => 100 * (Math.max(floor, Math.min(s, 1)) + lev * Math.max((cap > 1 ? Math.min(s, cap) : s) - 1, 0)) }], marks: cap > 1 ? [1, cap] : [1] };
    }
  }
}

function renderPayoff() {
  const svg = $('#payoff-svg');
  const W = 320, H = 150, L = 30, R = 8, T = 14, B = 26, X = 1.6;
  const { lines, marks, caption, legend } = payoffSeries();
  const xs = Array.from({ length: 321 }, (_, i) => (i / 320) * X);
  const top = Math.max(...lines.flatMap((l) => xs.map(l.f)));
  const maxY = Math.max(130, top) * 1.06;
  const x = (v) => L + (v / X) * (W - L - R);
  const y = (v) => T + (1 - v / maxY) * (H - T - B);
  const path = (f) => xs.map((s, i) => `${i ? 'L' : 'M'}${x(s).toFixed(1)},${y(f(s)).toFixed(1)}`).join('');
  svg.innerHTML = `
    <line class="axis" x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}"/>
    <line class="guide" x1="${L}" x2="${W - R}" y1="${y(100)}" y2="${y(100)}"/>
    ${marks.filter((m) => m > 0 && m < X).map((m) => `<line class="guide" x1="${x(m)}" x2="${x(m)}" y1="${T}" y2="${y(0)}"/><text x="${x(m)}" y="${H - 8}" text-anchor="middle">${Math.round(m * 100)}%</text>`).join('')}
    ${lines.map((l) => `<path class="${l.cls || 'curve'}" d="${path(l.f)}"/>`).join('')}
    <text x="${L - 6}" y="${y(100) + 3}" text-anchor="end">100</text>
    ${top > 104 ? `<text x="${L - 6}" y="${y(top) + 3}" text-anchor="end" class="strong">${Math.round(top)}</text>` : ''}
    <text x="${x(X)}" y="${H - 8}" text-anchor="end">final level</text>
    ${legend ? `<text x="${L + 4}" y="${T - 2}" class="strong">— ${legend[0]}</text><text x="${L + 4}" y="${T + 10}" class="alt-label">– – ${legend[1]}</text>` : ''}`;
  $('#payoff-caption').textContent = caption;
}

// ------------------------------------------------------------------ status
async function loadStatus() {
  try {
    const s = await api('/api/status');
    state.status = s;
    $('#sector').innerHTML = ['All sectors', ...s.sectors].map((o) => `<option>${esc(o)}</option>`).join('');
    $('#sector').value = state.form.sector;
    const curves = s.curves.filter((c) => !c.error).map((c) => `${c.currency} curve ${fmtDate(c.as_of)}`);
    setFeed('live', `${s.data_as_of ? `Market data ${new Date(s.data_as_of).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Live'} · Yahoo Finance prices & options · ${curves.join(' · ')}`);
    $('#ask-note').textContent = s.assistant.available
      ? `Answers come from ${s.assistant.model} via Groq, constrained to the engine output on this page.`
      : 'The assistant is off: add GROQ_API_KEY to .env and restart the server. Pricing does not depend on it.';
    $('#ask-button').disabled = !s.assistant.available;
    $('#ask-input').disabled = !s.assistant.available;
  } catch (err) {
    setFeed('error', `Market data service unreachable — ${err.message}`);
  }
}
function setFeed(kind, text) { $('.feed-dot').dataset.state = kind; $('#feed-text').textContent = text; }

// ------------------------------------------------------------------ screening
async function runScreen({ quiet = false } = {}) {
  readFilters();
  saveForm();
  renderHeadline();
  renderPayoff();
  const problem = validate();
  if (problem) { toast(problem); return; }
  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;
  const button = $('#run-button');
  button.classList.add('busy');
  $('.run-label').textContent = 'Solving…';
  if (!state.result) renderSkeleton(); else $('#grid').style.opacity = '.55';
  const started = performance.now();
  try {
    const result = await api('/api/screen', payload(), controller.signal);
    const changedShape = !state.result || state.result.product !== result.product || state.result.solve !== result.solve;
    state.result = result;
    if (changedShape) state.column = null;
    const live = new Set(result.candidates.filter((c) => c.model.solved != null).map((c) => c.ticker));
    state.picks = state.picks.filter((t) => live.has(t));
    renderResults();
    if (state.focus && $('#drawer').classList.contains('open')) {
      if (byTicker(state.focus)) renderDrawer(state.focus); else closeDrawer();
    }
    if (!quiet) toast(`${result.candidates.length} underlyings solved in ${((performance.now() - started) / 1000).toFixed(1)} s.`);
  } catch (err) {
    if (err.name === 'AbortError') return;
    state.result = null;
    renderError(err.message);
  } finally {
    if (state.controller === controller) {
      button.classList.remove('busy');
      $('.run-label').textContent = 'Solve universe';
      $('#grid').style.opacity = '';
    }
  }
}

let debounce;
function scheduleRun() { clearTimeout(debounce); debounce = setTimeout(() => { if (!validate()) runScreen({ quiet: true }); }, 650); }

function renderSkeleton() {
  $('#empty').hidden = true; $('#grid').hidden = false;
  $('#grid-head').innerHTML = '<th>&nbsp;</th>';
  $('#rows').innerHTML = Array.from({ length: 9 }, () => `<tr class="skeleton">${'<td><i></i></td>'.repeat(11)}</tr>`).join('');
  $('#summary').textContent = 'Fetching prices, options and curves…';
  $('#ladder-svg').innerHTML = '';
}

function renderError(message) {
  $('#rows').innerHTML = ''; $('#grid').hidden = true; $('#empty').hidden = false;
  $('#empty').innerHTML = `<strong>The screen could not run.</strong>${esc(message)}<br><br><button class="button ghost" type="button" id="retry">Try again</button>`;
  $('#retry').addEventListener('click', () => runScreen());
  $('#summary').textContent = ''; $('#ladder-svg').innerHTML = '';
  $('#export-button').disabled = true;
}

// ------------------------------------------------------------------ ranking + columns
const better = (r = state.result) => r.unknown.better;
const solvedOf = (c) => c.model.solved;
function gapClass(c) {
  if (c.gap == null) return 'na';
  const u = state.result.unknown;
  if (Math.abs(c.gap) <= u.band) return 'near';
  const favourable = u.better === 'higher' ? c.gap > 0 : c.gap < 0;
  return favourable ? 'over' : 'under';
}
const reaches = (c) => c.gap != null && gapClass(c) !== 'under';
const knockIn = (c) => (c.model.outcomes || []).filter((o) => o.key === 'prot' || o.key === 'loss').reduce((a, o) => a + o.p, 0);

function columns() {
  const r = state.result;
  const u = r.unknown;
  const fam = state.specs[r.product].family;
  const cols = [
    { key: 'name', label: 'Underlying', cls: 'col-name', val: (c) => c.name.toLowerCase(), dir: 1,
      cell: (c) => `<div class="name"><strong>${esc(c.name)}${c.custom ? '<span class="flag added">added</span>' : ''}</strong><small>${esc(c.ticker)} <span>· ${esc(c.sector)}</span></small></div>` },
    { key: 'spark', label: '1y', cls: 'col-spark', cell: (c) => spark(c.spark) },
    { key: 'sigma', label: 'Vol.', num: true, val: (c) => c.sigma, dir: 1,
      cell: (c) => { const [t, k, title] = VOL_TAG[c.vol_source]; return `${pct(c.sigma, 1)}<span class="vol-src ${k}" title="${esc(title)}">${t}</span>`; } },
    { key: 'solved', label: u.label, num: true, val: solvedOf, dir: u.better === 'higher' ? -1 : 1,
      cell: (c) => (c.model.solved == null ? `<span class="na" title="${esc(c.model.infeasible)}">not feasible</span>` : `<span class="coupon">${fmtSolved(c.model.solved, u)}</span>`) },
    { key: 'gap', label: 'vs target', num: true, val: (c) => c.gap, dir: u.better === 'higher' ? -1 : 1,
      cell: (c) => (c.gap == null ? '' : `<span class="gap ${gapClass(c)}">${fmtGap(c.gap, u)}</span>`) },
  ];
  if (fam === 'autocall') {
    cols.push({ key: 'p_early', label: 'P(call)', title: 'Risk-neutral probability of early redemption', num: true, val: (c) => c.model.p_early, dir: -1, cell: (c) => pct(c.model.p_early, 0) });
    cols.push({ key: 'expected_life', label: 'Life', title: 'Expected life in years', num: true, val: (c) => c.model.expected_life, dir: 1, cell: (c) => `${c.model.expected_life.toFixed(1)}y` });
  } else if (fam === 'brc') {
    cols.push({ key: 'p_ki', label: 'P(KI)', title: 'Risk-neutral probability the barrier is hit', num: true, val: knockIn, dir: 1, cell: (c) => pct(knockIn(c), 0) });
  } else if (fam === 'twinwin') {
    cols.push({ key: 'p_twin', label: 'P(twin)', title: 'Risk-neutral probability the stock falls but stays above the barrier, so the fall is paid as a gain', num: true, val: (c) => c.model.p_twin, dir: -1, cell: (c) => pct(c.model.p_twin, 0) });
    cols.push({ key: 'p_upside', label: 'P(up)', title: 'Risk-neutral probability the stock ends above its initial level', num: true, val: (c) => c.model.p_upside, dir: -1, cell: (c) => pct(c.model.p_upside, 0) });
  } else {
    cols.push({ key: 'p_upside', label: 'P(upside)', title: 'Risk-neutral probability the stock ends above its initial level', num: true, val: (c) => c.model.p_upside, dir: -1, cell: (c) => pct(c.model.p_upside, 0) });
  }
  cols.push(
    { key: 'p_loss', label: 'P(loss)', title: 'Risk-neutral probability of a capital loss at maturity', num: true, val: (c) => c.model.p_loss, dir: 1,
      cell: (c) => `<span class="${c.model.p_loss >= 0.2 ? 'risk-hi' : ''}">${pct(c.model.p_loss, 1)}</span>` },
    { key: 'dividend_yield', label: 'Div.', num: true, val: (c) => c.dividend_yield, dir: -1, cell: (c) => `<span class="muted-num">${pct(c.dividend_yield, 1)}</span>` },
    { key: 'adv_eur_m', label: 'ADV €m', title: 'Average daily value traded, last 3 months', num: true, val: (c) => c.adv_eur_m, dir: -1, cell: (c) => num(c.adv_eur_m) },
    { key: 'market_cap_eur_bn', label: 'Cap €bn', num: true, val: (c) => c.market_cap_eur_bn, dir: -1, cell: (c) => `<span class="muted-num">${num(c.market_cap_eur_bn)}</span>` },
  );
  return cols;
}

const RANKS = {
  closest: { label: 'closest to target', fn: (a, b) => Math.abs(a.gap) - Math.abs(b.gap) },
  best: { label: 'best terms for the investor', fn: (a, b) => (better() === 'higher' ? solvedOf(b) - solvedOf(a) : solvedOf(a) - solvedOf(b)) },
  risk: { label: 'lowest loss probability', fn: (a, b) => a.model.p_loss - b.model.p_loss },
  liquidity: { label: 'deepest liquidity', fn: (a, b) => (b.adv_eur_m ?? 0) - (a.adv_eur_m ?? 0) },
};

function visibleCandidates() {
  if (!state.result) return [];
  const q = state.search.trim().toLowerCase();
  const list = state.result.candidates.filter((c) => !q || `${c.name} ${c.ticker} ${c.sector}`.toLowerCase().includes(q));
  const ok = list.filter((c) => c.model.solved != null);
  const na = list.filter((c) => c.model.solved == null);
  if (state.column) {
    const col = columns().find((c) => c.key === state.column.key);
    const v = (c) => col.val(c) ?? -Infinity;
    ok.sort((a, b) => (v(a) > v(b) ? 1 : v(a) < v(b) ? -1 : 0) * state.column.dir);
  } else ok.sort(RANKS[state.rank].fn);
  return [...ok, ...na];
}

function renderResults() {
  const r = state.result;
  const u = r.unknown;
  const solved = r.candidates.filter((c) => c.model.solved != null);
  const near = solved.filter((c) => Math.abs(c.gap) <= u.band).length;
  const ok = solved.filter(reaches).length;
  const na = r.candidates.length - solved.length;
  const band = isCoupon(u) ? `±${u.band.toFixed(2)} pp` : `±${u.band} pts`;
  $('#summary').innerHTML = r.candidates.length
    ? `<b>${solved.length}</b> solved · <b>${near}</b> within ${band} · <b>${ok}</b> meet the target${na ? ` · ${na} not feasible` : ''} · ${r.rejected.length} screened out`
    : `No underlying passes the screen · ${r.rejected.length} screened out`;
  $('#ladder-title').textContent = `${u.label} by underlying`;
  $('#rank-best').textContent = u.better === 'higher' ? `Highest ${u.label.toLowerCase()}` : `Lowest ${u.label.toLowerCase()}`;
  $('#export-button').disabled = !solved.length;
  renderLadder(); renderTable(); renderCompare(); renderRejected();
}

// ------------------------------------------------------------------ ladder
function niceStep(range) {
  const raw = range / 6;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
}

function renderLadder() {
  const svg = $('#ladder-svg');
  const r = state.result;
  const list = r?.candidates.filter((c) => c.model.solved != null) ?? [];
  const W = svg.clientWidth || 800;
  if (!list.length) { svg.innerHTML = ''; return; }
  const u = r.unknown, tgt = r.target;
  const vals = list.map(solvedOf);
  let lo = Math.min(...vals, tgt), hi = Math.max(...vals, tgt);
  if (isCoupon(u)) lo = Math.min(0, lo);
  const step = niceStep(Math.max(hi - lo, isCoupon(u) ? 2 : 10));
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const L = 8, R = 8;
  const x = (v) => L + ((v - lo) / (hi - lo)) * (W - L - R);
  const ticks = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);
  // Beeswarm: dots shrink as the universe grows, then the strip grows, so no two dots overlap.
  const sorted = [...list].sort((a, b) => solvedOf(a) - solvedOf(b));
  const stack = (gap) => {
    const lanes = [];
    const out = sorted.map((c) => {
      const cx = x(solvedOf(c));
      let lane = lanes.findIndex((last) => cx - last >= gap);
      if (lane === -1) { lane = lanes.length; lanes.push(cx); } else lanes[lane] = cx;
      return { c, cx, lane };
    });
    return { out, n: lanes.length };
  };
  let dot = 5, layout = stack(13);
  for (const rad of [4.2, 3.6, 3.1, 2.7]) {
    if (layout.n * (2 * dot + 3) <= 104) break;
    dot = rad; layout = stack(2 * rad + 2.6);
  }
  const pitch = 2 * dot + (dot < 5 ? 2.2 : 3);
  const H = Math.min(260, Math.max(150, 46 + layout.n * pitch + 10));
  svg.style.height = `${H}px`;
  const base = H - 28;
  const placed = layout.out.map(({ c, cx, lane }) => ({ c, cx, cy: base - dot - 5 - Math.min(lane, Math.floor((base - 26) / pitch)) * pitch }));
  const picked = new Set(state.picks);
  const right = x(tgt) > W - 140;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = `
    <rect class="band" x="${x(tgt - u.band)}" y="8" width="${Math.max(2, x(tgt + u.band) - x(tgt - u.band))}" height="${base - 8}" rx="2"/>
    ${ticks.map((v) => `<g class="tick"><line x1="${x(v)}" x2="${x(v)}" y1="${base}" y2="${base + 5}"/><text x="${x(v)}" y="${base + 19}" text-anchor="middle">${+v.toFixed(2)}%</text></g>`).join('')}
    <line class="baseline" x1="${L}" x2="${W - R}" y1="${base}" y2="${base}"/>
    <line class="target" x1="${x(tgt)}" x2="${x(tgt)}" y1="2" y2="${base}"/>
    <text class="target-label" x="${x(tgt) + (right ? -6 : 6)}" y="12" text-anchor="${right ? 'end' : 'start'}">Target ${fmtSolved(tgt, u)}</text>
    ${placed.map(({ c, cx, cy }) => `<circle class="dot${gapClass(c) === 'near' ? ' in-band' : ''}${picked.has(c.ticker) ? ' picked' : ''}" data-ticker="${esc(c.ticker)}" cx="${cx}" cy="${cy}" r="${dot}"/>`).join('')}
    ${placed.filter(({ c }) => picked.has(c.ticker)).map(({ c, cx, cy }) => `<text class="dot-label" x="${cx}" y="${cy - 10}" text-anchor="middle">${esc(c.name)}</text>`).join('')}`;
}

function bindLadder() {
  const svg = $('#ladder-svg');
  const tip = $('#ladder-tip');
  svg.addEventListener('mousemove', (e) => {
    const dot = e.target.closest('.dot');
    $$('.dot.hover', svg).forEach((d) => d !== dot && d.classList.remove('hover'));
    if (!dot) { tip.hidden = true; highlightRow(null); return; }
    const c = byTicker(dot.dataset.ticker);
    const u = state.result.unknown;
    dot.classList.add('hover');
    tip.innerHTML = `<b>${esc(c.name)}</b> ${fmtSolved(c.model.solved, u)}<br><span>${fmtGap(c.gap, u)} vs target · vol ${pct(c.sigma, 0)} ${VOL_TAG[c.vol_source][0]}</span>`;
    tip.style.left = `${dot.cx.baseVal.value}px`; tip.style.top = `${dot.cy.baseVal.value}px`;
    tip.hidden = false;
    highlightRow(c.ticker);
  });
  svg.addEventListener('mouseleave', () => { tip.hidden = true; highlightRow(null); });
  svg.addEventListener('click', (e) => { const dot = e.target.closest('.dot'); if (dot) openDrawer(dot.dataset.ticker); });
}

function highlightRow(ticker) {
  $$('#rows tr.focused').forEach((r) => r.classList.remove('focused'));
  if (ticker) $(`#rows tr[data-ticker="${CSS.escape(ticker)}"]`)?.classList.add('focused');
}

// ------------------------------------------------------------------ table
function spark(values) {
  if (!values?.length) return '';
  const w = 64, h = 22, min = Math.min(...values), max = Math.max(...values);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / (max - min || 1)) * (h - 4)).toFixed(1)}`);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path class="${values.at(-1) >= values[0] ? 'up' : 'down'}" d="M${pts.join('L')}"/></svg>`;
}

const ALWAYS = new Set(['name', 'spark', 'sigma', 'solved', 'dividend_yield', 'adv_eur_m', 'market_cap_eur_bn']);

function renderTable() {
  const cols = columns();
  const rows = visibleCandidates();
  const full = state.picks.length >= MAX_PICKS;
  $('#grid-head').innerHTML = `<th class="col-pick"><span class="visually-hidden">Shortlist</span></th><th class="col-rank">#</th>${cols.map((c) => {
    const sort = state.column?.key === c.key ? ` aria-sort="${state.column.dir > 0 ? 'ascending' : 'descending'}"` : '';
    return `<th${c.val ? ` data-sort="${c.key}"` : ''} class="${c.num ? 'num ' : ''}${c.cls || ''} k-${c.key}"${c.title ? ` title="${esc(c.title)}"` : ''}${sort}>${esc(c.label)}</th>`;
  }).join('')}`;
  $('#grid').hidden = !rows.length;
  $('#empty').hidden = !!rows.length;
  if (!rows.length) {
    $('#empty').innerHTML = state.search
      ? `<strong>No name matches “${esc(state.search)}”.</strong>Clear the filter to see every solved underlying.`
      : '<strong>Nothing passes this screen.</strong>Lower the market cap or liquidity floors, raise the volatility cap, or switch region.';
  }
  let rank = 0;
  $('#rows').innerHTML = rows.map((c) => {
    const feasible = c.model.solved != null;
    const picked = state.picks.includes(c.ticker);
    return `<tr data-ticker="${esc(c.ticker)}" tabindex="0" class="${picked ? 'picked' : ''}${feasible ? '' : ' infeasible'}">
      <td class="col-pick"><label class="pick"><input type="checkbox" data-pick="${esc(c.ticker)}" ${picked ? 'checked' : ''} ${(!picked && full) || !feasible ? 'disabled' : ''} aria-label="Shortlist ${esc(c.name)}"><span></span></label></td>
      <td class="rank">${feasible ? ++rank : ''}</td>
      ${cols.map((col) => `<td class="${col.num ? 'num ' : ''}k-${col.key}">${feasible || ALWAYS.has(col.key) ? col.cell(c) : ''}</td>`).join('')}
    </tr>`;
  }).join('');
  $$('#ranking-tabs button').forEach((b) => b.setAttribute('aria-selected', String(!state.column && b.dataset.rank === state.rank)));

  const r = state.result;
  const counts = r.candidates.reduce((a, c) => ({ ...a, [c.vol_source]: (a[c.vol_source] || 0) + 1 }), {});
  const mix = Object.entries(counts).map(([k, n]) => `${n} ${VOL_TAG[k][0]}`).join(', ');
  const prem = r.vol_premium && counts.scaled ? ` IVx uses a Euro Stoxx 50 implied/realised ratio of ${r.vol_premium.ratio.toFixed(2)}.` : '';
  $('#table-foot').textContent = `Ranked by ${state.column ? 'column' : RANKS[state.rank].label}. Volatility: ${mix}.${prem} ${r.paths.toLocaleString('en-GB')} paths, ${r.steps === 1 ? 'one step to maturity' : `${r.steps} time steps`}. Run ${new Date(r.as_of).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.${universeNote(r)}`;
}

function togglePick(ticker, on) {
  if (on && !state.picks.includes(ticker)) {
    if (state.picks.length >= MAX_PICKS) { toast(`The shortlist holds ${MAX_PICKS} names. Remove one first.`); return false; }
    state.picks.push(ticker);
  } else if (!on) state.picks = state.picks.filter((t) => t !== ticker);
  renderTable(); renderLadder(); renderCompare();
  if ($('#drawer').classList.contains('open') && state.focus) renderDrawer(state.focus);
  return true;
}

// ------------------------------------------------------------------ outcomes + compare
function outcomeBar(m) {
  const o = m.outcomes || [];
  return `<div class="outcome" role="img" aria-label="${o.map((x) => `${x.label} ${pct(x.p, 0)}`).join(', ')}">${o.map((x) => `<i class="o-${x.key}" style="width:${(x.p * 100).toFixed(2)}%"></i>`).join('')}</div>`;
}
function legend(m) {
  return `<div class="legend">${(m.outcomes || []).map((x) => `<span><i class="o-${x.key}"></i>${esc(x.label)} ${pct(x.p, 0)}</span>`).join('')}</div>`;
}
function vegaText(m, u) {
  if (m.vega == null) return '—';
  return isCoupon(u) ? `${signed(m.vega * 100, 0)} bp` : `${signed(m.vega, 1)} pts`;
}

function renderCompare() {
  const r = state.result;
  const picks = state.picks.map(byTicker).filter(Boolean);
  $('#shortlist-title').textContent = picks.length ? `Shortlist · ${picks.length} of ${MAX_PICKS}` : 'Shortlist';
  $('#shortlist-summary').textContent = picks.length
    ? 'Same terms, same simulated shocks. Differences come from volatility, dividends and rates.'
    : 'Tick up to four names in the table to compare them side by side.';
  const u = r?.unknown;
  $('#compare').innerHTML = picks.map((c) => {
    const m = c.model;
    return `<article class="compare-col">
      <header><h3>${esc(c.name)}<small>${esc(c.ticker)}</small></h3>
        <button class="icon-button" type="button" data-unpick="${esc(c.ticker)}" aria-label="Remove ${esc(c.name)} from shortlist"><svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></header>
      <p class="compare-coupon">${fmtSolved(m.solved, u)}<small>${fmtGap(c.gap, u)}</small></p>
      ${outcomeBar(m)}${legend(m)}
      <dl>
        <dt>Volatility</dt><dd>${pct(c.sigma, 1)} ${VOL_TAG[c.vol_source][0]}</dd>
        <dt>Dividend yield</dt><dd>${pct(c.dividend_yield, 2)}</dd>
        ${m.p_early != null ? `<dt>Expected life</dt><dd>${m.expected_life.toFixed(2)} y</dd>` : ''}
        <dt>P(loss)</dt><dd>${pct(m.p_loss, 1)}</dd>
        <dt>Avg. loss if hit</dt><dd>${pct(m.loss_given_loss, 0)}</dd>
        <dt>Vol +1 pt</dt><dd>${vegaText(m, u)}</dd>
        <dt>ADV</dt><dd>€${num(c.adv_eur_m)}m</dd>
      </dl>
    </article>`;
  }).join('');
  renderSuggestions();
}

function renderRejected() {
  const list = state.result.rejected;
  $('#rejected').hidden = !list.length;
  $('#rejected-title').textContent = `${list.length} name${list.length === 1 ? '' : 's'} screened out, with reasons`;
  $('#rejected-list').innerHTML = list.map((r) => `<li><b>${esc(r.name)}</b><span>${esc(r.reason)}${r.reason === 'Excluded by user' ? ` · <button type="button" data-restore="${esc(r.ticker)}">restore</button>` : ''}</span></li>`).join('');
}

// ------------------------------------------------------------------ why this value
// Two views of one solve. The budget: what the investor's 100 buys, in present value, so the
// solved term is visibly the residual of funding + option sold - fees. The drivers: the same
// solve re-run with one input moved at a time (fetched on demand, one name only).
const driverCache = new Map();

function whyTitle(u) {
  return u.solve === 'linear' && /coupon/i.test(u.label) ? 'How the fair coupon is justified' : `How the ${u.label.toLowerCase()} is justified`;
}

function budgetRows(c, r) {
  const b = c.model.budget;
  const fam = state.specs[r.product].family;
  const life = b.life;
  const curve = r.curves[c.currency];
  const rate = curve ? interp(life, curve.tenors, curve.rates) : null;
  const paidAs = { autocall: 'coupons', brc: 'coupons', participation: 'upside', twinwin: 'upside and gains' }[fam] || 'coupons';
  const rows = [
    { k: 'fund', label: 'Interest on your 100', note: `${c.currency} ${rate != null ? pct(rate, 2) : ''} over the expected life of ${life.toFixed(1)} years`, v: b.funding },
    { k: 'opt', label: 'Option you sell', note: fam === 'participation' ? 'capital below the floor that you can lose' : 'value of the capital you can lose below the barrier', v: b.option_sold },
    { k: 'fee', label: 'Fees & margin', note: 'kept by the issuer upfront', v: -b.fees },
  ].filter((x) => x.k !== 'opt' || x.v > 0.05);
  const total = { label: `Paid back as ${paidAs}`, v: b.returned };
  return { rows, total, paidAs };
}

function budgetHtml(c, r) {
  const { rows, total, paidAs } = budgetRows(c, r);
  const u = r.unknown;
  const top = Math.max(rows.filter((x) => x.v > 0).reduce((a, x) => a + x.v, 0), total.v, 1);
  let run = 0;
  const bar = (from, to, cls) => {
    const l = (Math.min(from, to) / top) * 100, w = (Math.abs(to - from) / top) * 100;
    return `<span class="wf-track"><i class="wf-bar ${cls}" style="left:${l.toFixed(2)}%;width:${Math.max(w, 0.6).toFixed(2)}%"></i></span>`;
  };
  const lines = rows.map((x) => {
    const from = run; run += x.v;
    return `<li><span class="wf-label">${esc(x.label)}<small>${esc(x.note)}</small></span>${bar(from, run, x.v < 0 ? 'neg' : x.k)}<span class="wf-val">${signed(x.v, 2)}</span></li>`;
  }).join('');
  const share = c.model.budget.option_sold / Math.max(c.model.budget.funding + c.model.budget.option_sold, 1e-9);
  return `
    <p class="note">Per 100 invested, in today's money. The issuer must hand back exactly what it receives net of fees, so the ${esc(u.label.toLowerCase())} is the value that balances this budget.</p>
    <ol class="waterfall">${lines}
      <li class="wf-total"><span class="wf-label">${esc(total.label)}<small>funds the ${fmtSolved(c.model.solved, u)} ${esc(u.label.toLowerCase())}</small></span>${bar(0, total.v, 'tot')}<span class="wf-val">${num(total.v, 2)}</span></li>
    </ol>
    <p class="why-read">${share >= 0.5
      ? `<b>${Math.round(share * 100)}%</b> of the budget comes from the option you sell: the ${esc(paidAs)} are mostly pay for taking this stock's downside.`
      : `<b>${Math.round((1 - share) * 100)}%</b> of the budget comes from interest: rates, more than this stock's risk, pay for the ${esc(paidAs)}.`}</p>`;
}

function driversHtml(d, u) {
  if (!d) return '<p class="note drivers-loading">Re-solving with each input moved…</p>';
  if (d.error) return `<p class="note">${esc(d.error)}</p>`;
  const rows = d.drivers.filter((x) => x.delta != null);
  if (!rows.length) return '<p class="note">No sensitivities: the term has no solution in range.</p>';
  const max = Math.max(...rows.map((x) => Math.abs(x.delta)), 1e-9);
  const lead = rows.reduce((a, x) => (Math.abs(x.delta) > Math.abs(a.delta) ? x : a));
  const good = (x) => (u.better === 'higher' ? x.delta > 0 : x.delta < 0);
  const i = d.inputs;
  return `
    <p class="note">The same solve, repeated with one input moved at a time on identical paths. Inputs: vol ${pct(i.sigma, 1)} · dividend ${pct(i.q, 2)} · rate ${pct(i.rate, 2)} at ${+i.maturity.toFixed(2)}y.</p>
    <ul class="drivers">${rows.map((x) => {
      const w = (Math.abs(x.delta) / max) * 50;
      return `<li class="${x === lead ? 'lead' : ''}"><span class="dr-label">${esc(x.label)} <small>${esc(x.bump)}</small></span>
        <span class="dr-track"><i class="dr-bar ${good(x) ? 'good' : 'bad'}" style="${x.delta >= 0 ? `left:50%` : `right:50%`};width:${w.toFixed(2)}%"></i></span>
        <span class="dr-val">${fmtGap(x.delta, u)}</span></li>`;
    }).join('')}</ul>
    <p class="why-read"><b>${esc(lead.label)}</b> moves it most: ${esc(lead.bump)} shifts the ${esc(u.label.toLowerCase())} by ${fmtGap(lead.delta, u)}${good(lead) ? ', in the investor’s favour' : ', against the investor'}.</p>`;
}

function driverKey(c, r) { return JSON.stringify([c.ticker, r.product, r.solve, r.params, c.sigma, c.dividend_yield]); }

async function loadDrivers(c, r) {
  const key = driverKey(c, r);
  if (driverCache.has(key)) return;
  driverCache.set(key, null);
  try {
    const d = await api('/api/drivers', { product: r.product, solve: r.solve, params: r.params, sigma: c.sigma, q: c.dividend_yield, currency: c.currency });
    driverCache.set(key, d);
  } catch (err) {
    driverCache.set(key, { error: `Sensitivities unavailable: ${err.message}` });
  }
  const slot = $('#drivers-slot');
  if (slot && state.focus === c.ticker && state.result === r) slot.innerHTML = driversHtml(driverCache.get(key), r.unknown);
}

function whySection(c, r) {
  if (c.model.solved == null || !c.model.budget) return '';
  loadDrivers(c, r);
  return `<section class="why">
      <h3>${esc(whyTitle(r.unknown))}</h3>
      ${budgetHtml(c, r)}
      <h4>What moves it</h4>
      <div id="drivers-slot">${driversHtml(driverCache.get(driverKey(c, r)), r.unknown)}</div>
    </section>`;
}

// ------------------------------------------------------------------ drawer
function routeSvg(c) {
  const r = state.result;
  const prof = c.model.call_profile;
  const n = prof.length;
  const perYear = PER_YEAR[r.params.frequency];
  const W = 496, H = 150, L = 6, R = 10, base = 108;
  const x = (i) => L + (i / n) * (W - L - R);
  const maxP = Math.max(...prof, 0.05);
  const bh = (p) => (p / maxP) * 72;
  const nonCall = Number(r.params.first_call) ? Number(r.params.first_call) * perYear - 1 : 0;
  const bars = prof.map((p, i) => {
    const last = i === n - 1;
    const w = Math.min(10, (W / n) * 0.64);
    const label = p >= 0.04 || last ? `<text class="val" x="${x(i + 1)}" y="${base - bh(p) - 5}" text-anchor="middle">${Math.round(p * 100)}</text>` : '';
    return `<rect class="bar${last ? ' final' : ''}" x="${x(i + 1) - w / 2}" width="${w}" y="${base - bh(p)}" height="${bh(p)}" rx="1"/>${label}`;
  }).join('');
  const stops = prof.map((_, i) => `<circle class="stop${i < nonCall ? ' locked' : ''}${i === n - 1 ? ' end' : ''}" cx="${x(i + 1)}" cy="${base}" r="${n > 30 ? 2.2 : 3.2}"/>`).join('');
  const years = Array.from({ length: Number(r.params.maturity) }, (_, k) => `<text class="year" x="${x((k + 1) * perYear)}" y="${base + 22}" text-anchor="middle">Y${k + 1}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Probability of redemption at each observation date">
    <line class="rail" x1="${x(0)}" x2="${x(n)}" y1="${base}" y2="${base}"/><circle class="stop end" cx="${x(0)}" cy="${base}" r="3"/>
    ${bars}${stops}${years}<text class="year" x="${x(0)}" y="${base + 22}">Issue</text></svg>`;
}

function histSvg(c) {
  const h = c.model.cash_hist;
  const total = h.reduce((a, b) => a + b, 0) || 1;
  const W = 496, H = 124, L = 6, R = 6, base = 100;
  const bw = (W - L - R) / h.length;
  const max = Math.max(...h) / total;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Distribution of total cash returned per 100 invested">
    ${h.map((v, i) => { const p = v / total; const hh = (p / max) * 80; return `<rect class="hbar${i < 10 ? ' below' : ''}" x="${L + i * bw + 1}" y="${base - hh}" width="${bw - 2}" height="${hh}" rx="1"/>${p >= 0.03 ? `<text class="val" x="${L + i * bw + bw / 2}" y="${base - hh - 4}" text-anchor="middle">${Math.round(p * 100)}</text>` : ''}`; }).join('')}
    <line class="rail" x1="${L}" x2="${W - R}" y1="${base}" y2="${base}"/>
    ${[0, 50, 100, 150, 200].map((v) => `<text class="year" x="${L + (v / 200) * (W - L - R)}" y="${base + 18}" text-anchor="${v === 0 ? 'start' : v === 200 ? 'end' : 'middle'}">${v}</text>`).join('')}
    <line class="mark100" x1="${L + (W - L - R) / 2}" x2="${L + (W - L - R) / 2}" y1="8" y2="${base}"/></svg>`;
}

function volDescription(c, r) {
  const iv = c.implied;
  switch (c.vol_source) {
    case 'implied': return `implied ATM from listed options, ${fmtDate(iv.expiry)} expiry`;
    case 'adr': return `${pct(iv.raw_atm, 1)} implied on US line ${iv.listing} × ${iv.scale.toFixed(2)} local/US realised ratio`;
    case 'scaled': return `realised 1y ${pct(c.vol_1y, 1)} × ${r.vol_premium.ratio.toFixed(2)} Euro Stoxx 50 implied/realised`;
    default: return 'realised, last 252 sessions';
  }
}

function interp(t, xs, ys) {
  if (t <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (t <= xs[i]) return ys[i - 1] + ((t - xs[i - 1]) / (xs[i] - xs[i - 1])) * (ys[i] - ys[i - 1]);
  return ys.at(-1);
}

function renderDrawer(ticker) {
  const c = byTicker(ticker);
  if (!c) return;
  const r = state.result;
  const m = c.model;
  const u = r.unknown;
  const curve = r.curves[c.currency];
  const T = Number(r.params.maturity);
  const rateAtT = curve ? interp(T, curve.tenors, curve.rates) : null;
  const picked = state.picks.includes(c.ticker);
  const feasible = m.solved != null;
  const warnings = [];
  if (m.infeasible) warnings.push(m.infeasible);
  if (c.vol_source === 'realized') warnings.push('No implied vol is available for this name: realised 1y is used. Check against desk vol before relying on the result.');
  if (c.vol_source === 'scaled') warnings.push('No options on this name: the vol is its realised 1y lifted by the market-wide implied/realised premium, a proxy for its own implied vol.');
  if (c.implied?.skew_90 > 0.03) warnings.push(`Put skew is steep (+${(c.implied.skew_90 * 100).toFixed(1)} vol pts at 90%). A flat-vol model understates the downside, so this result is likely generous to the investor.`);
  const stale = (Date.now() - new Date(`${c.price_date}T18:00:00`)) / 864e5;
  if (stale > 5) warnings.push(`Last close is ${Math.floor(stale)} days old (${fmtDate(c.price_date)}).`);
  const gapColor = gapClass(c) === 'under' ? 'var(--neg)' : 'var(--pos)';

  $('#drawer-inner').innerHTML = `
    <div class="drawer-top"><p class="eyebrow">${esc(c.sector)} · ${esc(c.country || c.region)}</p>
      <button class="icon-button" type="button" id="drawer-close" aria-label="Close"><svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></div>
    <h2 id="drawer-title">${esc(c.name)}</h2>
    <p class="sub"><code>${esc(c.ticker)}</code> · ${esc(c.currency)} ${num(c.spot, 2)} · close ${fmtDate(c.price_date)} · ${esc(state.specs[r.product].name)}</p>
    <dl class="headline-figs">
      <div><dt>${esc(u.label)}</dt><dd>${fmtSolved(m.solved, u)}${m.solve_error != null && feasible ? `<small>± ${isCoupon(u) ? `${(m.solve_error * 100).toFixed(0)} bp` : m.solve_error.toFixed(1)}</small>` : ''}</dd></div>
      <div><dt>vs target</dt><dd style="color:${gapColor}">${c.gap == null ? '—' : fmtGap(c.gap, u).replace(/ (pp|pts)$/, '')}<small>${isCoupon(u) ? 'pp' : 'pts'}</small></dd></div>
      <div><dt>P(capital loss)</dt><dd>${feasible ? pct(m.p_loss, 1) : '—'}</dd></div>
    </dl>

    ${whySection(c, r)}

    ${feasible && m.call_profile ? `<section>
      <h3>Where the note ends</h3>
      <p class="note">Probability (%) of redemption at each date; the last bar is reaching maturity. Expected life ${m.expected_life.toFixed(2)} years.${Number(r.params.first_call) ? ' Hollow stops are non-call dates.' : ''}</p>
      <div class="route">${routeSvg(c)}</div>
    </section>` : ''}

    ${feasible ? `<section>
      <h3>What the investor gets back</h3>
      <p class="note">Distribution (%) of total cash paid per 100 invested, coupons included, undiscounted. Bars left of the line lose money. Average ${num(m.mean_cash, 1)}.</p>
      <div class="route">${histSvg(c)}</div>
      ${outcomeBar(m)}${legend(m)}
    </section>` : ''}

    <section>
      <h3>Market inputs</h3>
      <dl class="kv">
        <dt>Volatility used<small>${esc(volDescription(c, r))}</small></dt><dd>${pct(c.sigma, 1)}</dd>
        ${c.implied ? `<dt>90% put skew<small>reported, not used in pricing</small></dt><dd>${c.implied.skew_90 == null ? '—' : `${signed(c.implied.skew_90 * 100, 1)} pts`}</dd><dt>Option quotes used<small>${c.implied.stale_points ? `${c.implied.stale_points} from recent trades, re-based to that day's close` : 'live bid/ask mids'}</small></dt><dd>${c.implied.points}</dd>` : ''}
        <dt>Realised vol<small>1 year · 3 months</small></dt><dd>${pct(c.vol_1y, 1)} · ${pct(c.vol_3m, 1)}</dd>
        <dt>Dividend yield<small>trailing 12 months</small></dt><dd>${pct(c.dividend_yield, 2)}</dd>
        <dt>${esc(c.currency)} rate at ${T}y<small>${curve ? `${esc(curve.source.split('(')[0].trim())}, ${fmtDate(curve.as_of)}` : ''}</small></dt><dd>${pct(rateAtT, 2)}</dd>
        <dt>1y return · max drawdown</dt><dd>${pct(c.return_1y, 1)} · ${pct(c.max_drawdown_1y, 1)}</dd>
        <dt>Value traded<small>daily average, 3 months</small></dt><dd>€${num(c.adv_eur_m)}m</dd>
        <dt>Market cap</dt><dd>€${num(c.market_cap_eur_bn)}bn</dd>
      </dl>
    </section>

    <section>
      <h3>Model</h3>
      ${feasible ? `<dl class="kv">
        <dt>${esc(u.label)} sensitivity<small>volatility +1 pt</small></dt><dd>${vegaText(m, u)}</dd>
        <dt>Avg. loss if capital is hit</dt><dd>${pct(m.loss_given_loss, 1)}</dd>
        ${m.p_upside != null ? `<dt>P(stock ends above initial)</dt><dd>${pct(m.p_upside, 1)}</dd>` : ''}
        ${m.p_twin != null ? `<dt>P(fall paid as a gain)</dt><dd>${pct(m.p_twin, 1)}</dd>` : ''}
      </dl>` : ''}
      ${warnings.length ? `<ul class="warnings">${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    </section>

    <div class="drawer-actions">
      <button class="button ${picked ? 'ghost' : 'primary'}" type="button" id="drawer-pick" ${(!picked && state.picks.length >= MAX_PICKS) || !feasible ? 'disabled' : ''}>${picked ? 'Remove from shortlist' : state.picks.length >= MAX_PICKS ? 'Shortlist full' : 'Add to shortlist'}</button>
      <button class="button ghost" type="button" id="drawer-exclude">Exclude from universe</button>
    </div>`;
  $('#drawer-close').addEventListener('click', closeDrawer);
  $('#drawer-pick').addEventListener('click', () => togglePick(c.ticker, !picked));
  $('#drawer-exclude').addEventListener('click', () => { closeDrawer(); excludeTicker(c.ticker); });
}

function openDrawer(ticker) {
  state.focus = ticker;
  state.lastFocusEl = document.activeElement;
  renderDrawer(ticker);
  const drawer = $('#drawer'), scrim = $('#scrim');
  drawer.hidden = false; scrim.hidden = false;
  requestAnimationFrame(() => { drawer.classList.add('open'); scrim.classList.add('open'); $('#drawer-close').focus({ preventScroll: true }); });
  drawer.scrollTop = 0;
  document.body.style.overflow = 'hidden';
}

function closeDrawer() {
  const drawer = $('#drawer'), scrim = $('#scrim');
  if (drawer.hidden) return;
  drawer.classList.remove('open'); scrim.classList.remove('open');
  const done = () => { drawer.hidden = true; scrim.hidden = true; };
  reduceMotion ? done() : setTimeout(done, 320);
  document.body.style.overflow = '';
  state.lastFocusEl?.focus?.({ preventScroll: true });
}

// ------------------------------------------------------------------ universe edits
function renderChips() {
  const x = '<svg viewBox="0 0 10 10"><path d="m2.5 2.5 5 5M7.5 2.5l-5 5"/></svg>';
  $('#include-chips').innerHTML = state.form.include.map((t) => `<li class="chip">${esc(t)}<button type="button" data-uninclude="${esc(t)}" aria-label="Remove ${esc(t)}">${x}</button></li>`).join('');
  $('#exclude-chips').innerHTML = state.form.exclude.map((t) => `<li class="chip" title="Excluded">${esc(t)}<button type="button" data-restore="${esc(t)}" aria-label="Restore ${esc(t)}">${x}</button></li>`).join('');
}

async function addTicker() {
  const input = $('#add-ticker'), msg = $('#ticker-message');
  const ticker = input.value.trim().toUpperCase();
  if (!ticker) return;
  msg.className = 'field-message'; msg.textContent = `Looking up ${ticker}…`;
  try {
    const meta = await api('/api/lookup', { ticker });
    if (!state.form.include.includes(meta.ticker)) state.form.include.push(meta.ticker);
    state.form.exclude = state.form.exclude.filter((t) => t !== meta.ticker);
    saveForm(); renderChips();
    input.value = '';
    msg.textContent = `${meta.name} added (${meta.currency}). It is priced regardless of the size and liquidity filters.`;
    runScreen({ quiet: true });
  } catch (err) { msg.className = 'field-message error'; msg.textContent = err.message; }
}

function excludeTicker(ticker) {
  if (!state.form.exclude.includes(ticker)) state.form.exclude.push(ticker);
  state.form.include = state.form.include.filter((t) => t !== ticker);
  state.picks = state.picks.filter((t) => t !== ticker);
  saveForm(); renderChips(); runScreen({ quiet: true });
  toast(`${ticker} excluded. Restore it from the chips under the universe settings.`);
}
function restoreTicker(ticker) {
  state.form.exclude = state.form.exclude.filter((t) => t !== ticker);
  saveForm(); renderChips(); runScreen({ quiet: true });
}

// ------------------------------------------------------------------ assistant
function askContext() {
  const r = state.result;
  const s = state.specs[r.product];
  const u = r.unknown;
  const picked = state.picks.map(byTicker).filter(Boolean);
  const ranked = visibleCandidates().filter((c) => c.model.solved != null);
  const chosen = [...new Map([...picked, ...ranked.slice(0, Math.max(0, 6 - picked.length))].map((c) => [c.ticker, c])).values()];
  const unitTag = (unit) => (unit ? `_${unit.replace('% p.a.', 'pct_pa').replace('%', 'pct')}` : '');
  const fixed = Object.fromEntries(s.params.filter((f) => f.key !== r.solve).map((f) => [`${f.key}${unitTag(f.unit)}`, r.params[f.key]]));
  const solvedKey = `solved_${u.label.toLowerCase().replace(/ /g, '_')}${unitTag(u.unit)}`;
  return {
    product: { name: s.name, description: s.summary, fixed_terms: fixed },
    solved_term: { name: u.label, unit: u.unit, target: r.target, better_for_investor: u.better },
    ranking: state.column ? 'by column' : RANKS[state.rank].label,
    universe_solved: r.candidates.length,
    candidates: chosen.map((c) => ({
      name: c.name, ticker: c.ticker, sector: c.sector, currency: c.currency,
      [solvedKey]: +c.model.solved.toFixed(2), gap_vs_target: +c.gap.toFixed(2),
      mc_error: c.model.solve_error != null ? +c.model.solve_error.toFixed(2) : null,
      vol_pct: +(c.sigma * 100).toFixed(1),
      vol_source: { implied: 'listed options', adr: 'US listing options, rescaled', scaled: 'realised x market implied/realised ratio', realized: 'realised only' }[c.vol_source],
      put_skew_90_pts: c.implied?.skew_90 != null ? +(c.implied.skew_90 * 100).toFixed(1) : null,
      dividend_yield_pct: +(c.dividend_yield * 100).toFixed(2),
      discount_rate_at_maturity_pct: r.curves[c.currency] ? +(interp(Number(r.params.maturity), r.curves[c.currency].tenors, r.curves[c.currency].rates) * 100).toFixed(2) : null,
      p_loss_pct: +(c.model.p_loss * 100).toFixed(1), avg_loss_if_hit_pct: +(c.model.loss_given_loss * 100).toFixed(1),
      expected_life_years: +c.model.expected_life.toFixed(2),
      outcomes_pct: Object.fromEntries((c.model.outcomes || []).map((o) => [o.label, +(o.p * 100).toFixed(1)])),
      solved_change_per_vol_pt: c.model.vega != null ? +c.model.vega.toFixed(2) : null,
      adv_eur_m: Math.round(c.adv_eur_m ?? 0), market_cap_eur_bn: Math.round(c.market_cap_eur_bn ?? 0),
    })),
    data: { prices: 'Yahoo Finance', curves: Object.values(r.curves).map((x) => `${x.currency}: ${x.source}, ${x.as_of}`), model: 'GBM, flat vol, 20k antithetic paths, exact or regula-falsi solve on common random numbers' },
  };
}

function renderSuggestions() {
  const box = $('#suggestions');
  const r = state.result;
  if (!r?.candidates.some((c) => c.model.solved != null)) { box.innerHTML = ''; return; }
  const u = r.unknown;
  const ranked = visibleCandidates().filter((c) => c.model.solved != null);
  const picks = state.picks.map(byTicker).filter(Boolean);
  const [a, b] = picks.length >= 2 ? picks : picks.length === 1 ? [picks[0], ranked.find((c) => c.ticker !== picks[0].ticker)] : [ranked[0], ranked[1]];
  const lbl = u.label.toLowerCase();
  const qs = [];
  if (a && b) qs.push(`Why does ${a.name} get a ${a.model.solved > b.model.solved ? 'higher' : 'lower'} ${lbl} than ${b.name}?`);
  if (a) qs.push(`What would it take to bring ${a.name} to the target ${lbl}?`);
  qs.push(picks.length ? 'Which shortlisted name has the best risk for its terms?' : 'Which of these names would you shortlist, and why?');
  box.innerHTML = qs.map((q) => `<button type="button">${esc(q)}</button>`).join('');
}

function renderAnswer(text) {
  return esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\n]+?)\*(?=[\s.,;:)!?]|$)/g, '$1<em>$2</em>').split(/\n{2,}/).map((block) => {
    const lines = block.split('\n');
    if (lines.every((l) => /^\s*[-•*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${l.replace(/^\s*[-•*]\s+/, '')}</li>`).join('')}</ul>`;
    return `<p>${lines.join('<br>')}</p>`;
  }).join('');
}

async function ask(question) {
  if (!state.result?.candidates.some((c) => c.model.solved != null)) { toast('Run a screen first.'); return; }
  const answer = $('#answer'), button = $('#ask-button');
  button.disabled = true; button.textContent = 'Thinking…';
  answer.hidden = false; answer.className = 'answer'; answer.innerHTML = '<p class="meta">Reading the engine output…</p>';
  try {
    const context = askContext();
    const res = await api('/api/explain', { question, context });
    answer.innerHTML = `${renderAnswer(res.answer)}<p class="meta">${esc(res.model)} via Groq · grounded on: ${esc(context.candidates.map((c) => c.name).join(', '))}</p>`;
  } catch (err) {
    answer.className = 'answer error'; answer.innerHTML = `<p>${esc(err.message)}</p>`;
  } finally {
    button.disabled = !state.status?.assistant.available; button.textContent = 'Ask';
  }
}

// ------------------------------------------------------------------ export
function exportCsv() {
  const r = state.result;
  const u = r.unknown;
  const s = state.specs[r.product];
  const list = (state.picks.length ? state.picks.map(byTicker) : visibleCandidates()).filter((c) => c && c.model.solved != null);
  const head = ['Name', 'Ticker', 'Sector', 'Currency', 'Spot', 'Price date', 'Vol used %', 'Vol source', 'Realised vol 1y %', 'Dividend yield %',
    `Solved ${u.label} (${u.unit})`, 'MC error', 'Gap vs target', 'P(loss) %', 'Avg loss if hit %', 'Expected life y', `${u.label} change per +1 vol pt`, 'ADV EUR m', 'Market cap EUR bn',
    ...(list[0]?.model.outcomes || []).map((o) => `P(${o.label}) %`)];
  const rows = list.map((c) => [c.name, c.ticker, c.sector, c.currency, c.spot.toFixed(2), c.price_date, (c.sigma * 100).toFixed(2), c.vol_source, (c.vol_1y * 100).toFixed(2),
    (c.dividend_yield * 100).toFixed(2), c.model.solved.toFixed(3), c.model.solve_error?.toFixed(3) ?? '', c.gap.toFixed(3), (c.model.p_loss * 100).toFixed(2),
    (c.model.loss_given_loss * 100).toFixed(2), c.model.expected_life.toFixed(3), c.model.vega?.toFixed(3) ?? '', (c.adv_eur_m ?? 0).toFixed(1), (c.market_cap_eur_bn ?? 0).toFixed(1),
    ...(c.model.outcomes || []).map((o) => (o.p * 100).toFixed(2))]);
  const terms = s.params.filter((f) => f.key !== r.solve).map((f) => `${f.label} ${r.params[f.key]}${f.unit || ''}`).join(', ');
  const meta = [
    ['Underlying Lab export', r.as_of],
    ['Product', `${s.name}: ${terms}`],
    [`Target ${u.label}`, `${r.target} ${u.unit}`],
    ['Curves', Object.values(r.curves).map((c) => `${c.currency} ${c.source} ${c.as_of}`).join(' | ')],
    ['Note', 'Indicative fair values from a flat-vol Monte Carlo model; not quotes. Probabilities are risk-neutral.'],
    [],
  ];
  const csv = [...meta, head, ...rows].map((line) => line.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `underlying-lab-${r.product}-${r.solve}-${r.as_of.slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`Exported ${list.length} ${state.picks.length ? 'shortlisted' : 'ranked'} names.`);
}

// ------------------------------------------------------------------ wiring
function bind() {
  const form = $('#terms-form');
  form.addEventListener('submit', (e) => { e.preventDefault(); runScreen(); });
  form.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'solve') { state.form.solve = t.value; state.picks = []; renderTermSheet(); saveForm(); runScreen({ quiet: true }); return; }
    if (t.id === 'add-ticker' || t.dataset.param || t.id === 'target') return; // handled on input
    scheduleRun();
  });
  form.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.param) {
      const f = spec().params.find((x) => x.key === t.dataset.param);
      params()[f.key] = f.type === 'select' ? t.value : t.value === '' ? '' : Number(t.value);
      if (f.key === 'maturity' && spec().family === 'autocall' && Number(params().first_call) >= Number(t.value)) {
        params().first_call = '0';
        const fc = $('#p-first_call'); if (fc) fc.value = '0';
      }
    } else if (t.id === 'target') {
      state.form.targets[`${state.form.product}.${state.form.solve}`] = t.value === '' ? '' : Number(t.value);
    } else return;
    saveForm(); renderHeadline(); renderPayoff();
    scheduleRun();
  });
  $('#reset-button').addEventListener('click', () => {
    state.form = { product: state.form.product, solve: state.form.solve, params: {}, targets: {}, ...FILTER_DEFAULTS, include: [], exclude: [] };
    state.picks = []; state.column = null; state.rank = 'closest';
    writeFilters(); renderTermSheet(); saveForm(); runScreen(); toast('Terms and universe reset.');
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); runScreen(); }
    if (e.key === 'Escape') closeDrawer();
  });

  $('#add-ticker-button').addEventListener('click', addTicker);
  $('#add-ticker').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTicker(); } });
  document.addEventListener('click', (e) => {
    const un = e.target.closest('[data-uninclude]');
    if (un) { state.form.include = state.form.include.filter((t) => t !== un.dataset.uninclude); saveForm(); renderChips(); runScreen({ quiet: true }); }
    const rs = e.target.closest('[data-restore]');
    if (rs) restoreTicker(rs.dataset.restore);
    const up = e.target.closest('[data-unpick]');
    if (up) togglePick(up.dataset.unpick, false);
  });

  $('#ranking-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-rank]');
    if (!b) return;
    state.rank = b.dataset.rank; state.column = null;
    if (state.result) { renderTable(); renderSuggestions(); }
  });
  $('#grid').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (!th || !state.result) return;
    const col = columns().find((c) => c.key === th.dataset.sort);
    state.column = state.column?.key === col.key ? { key: col.key, dir: -state.column.dir } : { key: col.key, dir: col.dir ?? -1 };
    renderTable();
  });
  $('#search').addEventListener('input', (e) => { state.search = e.target.value; if (state.result) renderTable(); });

  const rows = $('#rows');
  rows.addEventListener('change', (e) => {
    const box = e.target.closest('[data-pick]');
    if (box && !togglePick(box.dataset.pick, box.checked)) box.checked = false;
  });
  rows.addEventListener('click', (e) => {
    if (e.target.closest('.pick')) return;
    const tr = e.target.closest('tr[data-ticker]');
    if (tr) openDrawer(tr.dataset.ticker);
  });
  rows.addEventListener('keydown', (e) => {
    const tr = e.target.closest('tr[data-ticker]');
    if (!tr) return;
    if (e.key === 'Enter') openDrawer(tr.dataset.ticker);
    if (e.key === ' ') { e.preventDefault(); if (!tr.classList.contains('infeasible')) togglePick(tr.dataset.ticker, !state.picks.includes(tr.dataset.ticker)); $(`#rows tr[data-ticker="${CSS.escape(tr.dataset.ticker)}"]`)?.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); (e.key === 'ArrowDown' ? tr.nextElementSibling : tr.previousElementSibling)?.focus(); }
  });
  $('#scrim').addEventListener('click', closeDrawer);
  $('#drawer').addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const items = $$('button:not(:disabled), [href], input, select, [tabindex]:not([tabindex="-1"])', $('#drawer'));
    if (!items.length) return;
    const [first, last] = [items[0], items.at(-1)];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  $('#ask-form').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#ask-input').value.trim(); if (q.length >= 3) ask(q); });
  $('#suggestions').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $('#ask-input').value = b.textContent;
    if (state.status?.assistant.available) ask(b.textContent); else toast('Add GROQ_API_KEY to .env to enable the assistant.');
  });

  $('#export-button').addEventListener('click', exportCsv);
  $('#open-method').addEventListener('click', () => $('#method').showModal());
  $('#method').addEventListener('click', (e) => { if (e.target.id === 'method') e.target.close(); });

  new ResizeObserver(() => { if (state.result) renderLadder(); }).observe($('#ladder'));
  bindLadder();
}

async function init() {
  try {
    state.specs = await api('/api/products');
  } catch (err) {
    setFeed('error', `Engine unreachable — ${err.message}`);
    renderError(err.message);
    return;
  }
  if (!state.specs[state.form.product]) state.form.product = 'athena';
  renderProductPicker();
  bindPicker();
  renderTermSheet();
  writeFilters();
  bind();
  await loadStatus();
  runScreen({ quiet: true });
}

init();
