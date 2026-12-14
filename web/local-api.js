/* The API the page talks to, answered in the browser.

   The site is static (GitHub Pages): market data arrives as one JSON file built on a schedule
   by GitHub Actions from the live sources, and pricing runs here, in Web Workers. Only two
   things leave the browser, through a Cloudflare Worker: questions to the Groq assistant (the
   key stays server-side) and price history for tickers the user adds by hand.

   Endpoints mirror backend/main.py, so app.js is the same against either. */

const CONFIG = globalThis.UNDERLYING_LAB_CONFIG || {};
export const EDGE = (CONFIG.edgeUrl || '').replace(/\/$/, '');
const MODEL = 'openai/gpt-oss-120b';

const FILTER_DEFAULTS = {
  region: 'Eurozone', sector: 'All sectors', min_market_cap: 10, min_adv: 20, max_vol: 45,
  vol_source: 'auto', require_implied: false, exclude: [], include: [],
};

class ApiError extends Error {}

// ------------------------------------------------------------------ data
let dataPromise = null;
function data() {
  dataPromise ||= fetch(new URL('data/market.json', document.baseURI), { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new ApiError(`Market data file unavailable (HTTP ${r.status}).`);
    return r.json();
  }).then((d) => {
    d.byTicker = new Map(d.equities.map((e) => [e.ticker, e]));
    return d;
  });
  return dataPromise;
}
const customs = new Map(); // ticker -> snapshot built from the edge chart proxy

// ------------------------------------------------------------------ worker pool
const POOL_SIZE = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
let pool = null;
let seq = 0;
function workers() {
  pool ||= Array.from({ length: POOL_SIZE }, () => ({ w: new Worker(new URL('engine-worker.js', import.meta.url), { type: 'module' }), specsSent: false }));
  return pool;
}

function runJobs(kind, jobs, specs, paths, signal) {
  return new Promise((resolve, reject) => {
    const results = new Array(jobs.length);
    const chunk = Math.max(1, Math.min(12, Math.ceil(jobs.length / (POOL_SIZE * 4))));
    let next = 0, pending = 0, failed = false;
    const ws = workers();
    const abort = () => { failed = true; reject(new DOMException('Aborted', 'AbortError')); };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    const feed = (slot) => {
      if (failed) return;
      if (next >= jobs.length) {
        if (pending === 0) { signal?.removeEventListener('abort', abort); resolve(results); }
        return;
      }
      const start = next;
      const batch = jobs.slice(start, start + chunk);
      next += batch.length;
      pending += 1;
      const id = ++seq;
      const onMessage = ({ data: msg }) => {
        if (msg.id !== id) return;
        slot.w.removeEventListener('message', onMessage);
        pending -= 1;
        if (msg.error) { failed = true; signal?.removeEventListener('abort', abort); reject(new ApiError(`Pricing failed: ${msg.error}`)); return; }
        msg.results.forEach((r, i) => { results[start + i] = r; });
        feed(slot);
      };
      slot.w.addEventListener('message', onMessage);
      slot.w.postMessage({ id, kind, jobs: batch, paths, specs: slot.specsSent ? undefined : specs });
      slot.specsSent = true;
    };
    if (!jobs.length) return resolve(results);
    ws.forEach(feed);
  });
}

// ------------------------------------------------------------------ validation (main.py _clean_params)
function cleanParams(specs, product, solveFor, raw) {
  const spec = specs[product];
  if (!spec) throw new ApiError(`Unknown product ${product}`);
  if (!spec.unknowns[solveFor]) throw new ApiError(`${spec.name} cannot be solved for ${solveFor}`);
  const params = {};
  for (const field of spec.params) {
    const key = field.key;
    let value = raw[key] ?? field.default;
    if (field.type === 'select') {
      value = String(value);
      if (!field.options.some(([k]) => k === value)) throw new ApiError(`${field.label}: ${value} is not an option`);
    } else {
      value = Number(value);
      if (!Number.isFinite(value)) throw new ApiError(`${field.label} must be a number`);
      if (key !== solveFor && !(field.min <= value && value <= field.max)) throw new ApiError(`${field.label} must be between ${field.min} and ${field.max}${field.unit || ''}`);
    }
    params[key] = value;
  }
  if (spec.family === 'autocall' && Number(params.first_call) >= Number(params.maturity)) throw new ApiError('The first autocall date must fall before maturity.');
  if (product === 'athena' && solveFor !== 'protection_barrier' && params.protection_barrier > params.final_barrier) throw new ApiError('The protection barrier cannot sit above the final coupon barrier.');
  return params;
}

function chooseVol(s, f, premium) {
  const iv = s.implied;
  if (f.vol_source === 'auto') {
    if (iv?.via === 'listed') return [iv.atm, 'implied'];
    if (iv?.via === 'adr') return [iv.atm, 'adr'];
    if (premium && s.currency === 'EUR') return [s.vol_1y * premium.ratio, 'scaled'];
  }
  return [s.vol_1y, 'realized'];
}

const curveMin = (c) => ({ tenors: c.tenors, rates: c.rates });

// ------------------------------------------------------------------ endpoints
async function status() {
  const d = await data();
  return {
    curves: ['EUR', 'USD'].map((ccy) => d.curves[ccy] || { currency: ccy, error: 'missing' }),
    assistant: { available: Boolean(EDGE), model: MODEL },
    universe_size: d.universe.size,
    universe_source: d.universe.source,
    data_as_of: d.as_of,
    sectors: [...new Set(d.equities.map((e) => e.sector))].sort(),
  };
}

async function screen(body, signal) {
  const d = await data();
  const specs = d.products;
  const params = cleanParams(specs, body.product, body.solve, body.params || {});
  const unknown = specs[body.product].unknowns[body.solve];
  const f = { ...FILTER_DEFAULTS, ...(body.filters || {}) };
  const include = (f.include || []).map((t) => t.trim().toUpperCase()).filter(Boolean);
  const exclude = new Set((f.exclude || []).map((t) => t.trim().toUpperCase()));
  await Promise.all(include.filter((t) => !d.byTicker.has(t) && !customs.has(t)).map((t) => lookup({ ticker: t }).catch(() => null)));

  const inScope = d.equities.filter((u) => (f.region === 'All' || u.region === f.region) && (f.sector === 'All sectors' || u.sector === f.sector));
  const poolSnaps = [...inScope];
  for (const t of include) {
    const s = d.byTicker.get(t) || customs.get(t);
    if (s && !poolSnaps.includes(s)) poolSnaps.push(s);
  }
  const includeSet = new Set(include);
  const premium = d.vol_premium;

  const eligible = [], rejected = [];
  for (const raw of poolSnaps) {
    const t = raw.ticker;
    const s = { ...raw };
    const [sigma, source] = chooseVol(s, f, premium);
    const reasons = [];
    if (exclude.has(t)) reasons.push('Excluded by user');
    if (!includeSet.has(t)) {
      const cap = s.market_cap_eur_bn;
      if (cap != null && cap < f.min_market_cap) reasons.push(`Market cap €${cap.toFixed(0)}bn below €${f.min_market_cap.toFixed(0)}bn`);
      if (s.adv_eur_m != null && s.adv_eur_m < f.min_adv) reasons.push(`Daily value traded €${s.adv_eur_m.toFixed(0)}m below €${f.min_adv.toFixed(0)}m`);
      if (sigma * 100 > f.max_vol) reasons.push(`Volatility ${(sigma * 100).toFixed(0)}% above ${f.max_vol.toFixed(0)}% cap`);
      if (f.require_implied && source !== 'implied' && source !== 'adr') reasons.push('No option market for an implied vol');
    }
    if (!d.curves[s.currency]) reasons.push(`No ${s.currency} discount curve`);
    if (reasons.length) { rejected.push({ ticker: t, name: s.name, reason: reasons[0], detail: reasons.slice(1).join('; ') }); continue; }
    Object.assign(s, { sigma, vol_source: source, custom: Boolean(raw.custom) });
    eligible.push(s);
  }
  // Names above the snapshot floor are all priced; below it they were never fetched.
  const paths = eligible.length > 250 ? 10000 : 20000;
  const jobs = eligible.map((s) => ({ product: body.product, unknown: body.solve, params, sigma: s.sigma, q: s.dividend_yield, curve: curveMin(d.curves[s.currency]) }));
  const models = await runJobs('analyse', jobs, specs, paths, signal);
  const candidates = eligible.map((s, i) => {
    s.model = models[i];
    s.gap = s.model.solved != null ? s.model.solved - body.target : null;
    return s;
  });

  const steps = (() => {
    const T = Number(params.maturity);
    const fam = specs[body.product].family;
    if (body.product === 'twinwin' && params.monitoring === 'continuous') return 52 * T;
    if (fam === 'participation' || fam === 'twinwin') return 1;
    const obs = T * ({ monthly: 12, quarterly: 4, semiannual: 2, annual: 1 }[params.frequency]);
    return body.product === 'brc' && params.monitoring === 'continuous' ? Math.max(52 * T, obs) : obs;
  })();

  return {
    as_of: new Date().toISOString(),
    data_as_of: d.as_of,
    product: body.product,
    solve: body.solve,
    unknown,
    target: body.target,
    params,
    filters: f,
    paths,
    steps,
    vol_premium: premium,
    curves: d.curves,
    candidates,
    rejected,
    universe: { size: d.universe.size, in_scope: inScope.length, prefiltered: 0, snapshot: d.universe.snapshot, floor: d.universe.floor, source: d.universe.source },
  };
}

async function driversEndpoint(body) {
  const d = await data();
  const params = cleanParams(d.products, body.product, body.solve, body.params || {});
  const curve = d.curves[body.currency];
  if (!curve) throw new ApiError('Only EUR and USD underlyings are priced.');
  const [res] = await runJobs('drivers', [{ product: body.product, unknown: body.solve, params, sigma: body.sigma, q: body.q, curve: curveMin(curve) }], d.products, 20000);
  return res;
}

// ------------------------------------------------------------------ hand-added tickers
function regularDividend(divs, lastTs) {
  const day = 86400;
  let pays = divs.filter(([ts]) => ts >= lastTs - 730 * day);
  if (pays.length >= 3) {
    const sorted = pays.map(([, v]) => v).sort((a, b) => a - b);
    const mid = sorted.length / 2;
    const median = sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
    pays = pays.filter(([, v]) => v <= 2.5 * median);
  }
  let win = pays.filter(([ts]) => ts >= lastTs - 365 * day);
  if (win.length >= 2 && (win[win.length - 1][0] - win[0][0]) / day >= 330) win = win.slice(1);
  return win.reduce((a, [, v]) => a + v, 0);
}

function annualVol(series) {
  const r = [];
  for (let i = 1; i < series.length; i++) r.push(Math.log(series[i] / series[i - 1]));
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1) * 252);
}

async function lookup({ ticker }) {
  ticker = String(ticker || '').trim().toUpperCase();
  if (!ticker || ticker.length > 15) throw new ApiError('Enter a Yahoo Finance ticker such as ASML.AS or NVDA.');
  const d = await data();
  if (d.byTicker.has(ticker)) return d.byTicker.get(ticker);
  if (customs.has(ticker)) return customs.get(ticker);
  if (!EDGE) throw new ApiError(`${ticker} is not in the published universe, and adding tickers needs the edge service.`);
  const res = await fetch(`${EDGE}/chart?symbol=${encodeURIComponent(ticker)}`);
  const body = await res.json().catch(() => ({}));
  const r = body?.chart?.result?.[0];
  if (!res.ok || !r) throw new ApiError(`${ticker} was not found on Yahoo Finance.`);
  const currency = r.meta?.currency;
  if (currency !== 'EUR' && currency !== 'USD') throw new ApiError(`${ticker} trades in ${currency || 'an unknown currency'}. Only EUR and USD listings can be priced for now.`);
  const ts = r.timestamp || [];
  const q = r.indicators?.quote?.[0] || {};
  const adjRaw = r.indicators?.adjclose?.[0]?.adjclose || q.close || [];
  const rows = ts.map((t, i) => [t, q.close?.[i], adjRaw[i], q.volume?.[i] || 0]).filter(([, c, a]) => c != null && a != null && c > 0 && a > 0);
  if (rows.length < 130) throw new ApiError(`${ticker}: not enough price history (${rows.length} days).`);
  const close = rows.map((x) => x[1]), adj = rows.map((x) => x[2]);
  const lastTs = rows[rows.length - 1][0];
  const spot = close[close.length - 1];
  const divs = Object.values(r.events?.dividends || {}).map((x) => [x.date, x.amount]).sort((a, b) => a[0] - b[0]);
  const win = adj.slice(-252);
  let peak = -Infinity, dd = 0;
  for (const v of win) { peak = Math.max(peak, v); dd = Math.min(dd, v / peak - 1); }
  const fx = d.fx[currency];
  const last63 = rows.slice(-63);
  const sparkRaw = adj.slice(-252).filter((_, i) => i % 5 === 0);
  const snap = {
    ticker, name: r.meta.longName || r.meta.shortName || ticker, sector: 'Other', country: '',
    region: currency === 'USD' ? 'United States' : 'Eurozone', currency, spot,
    price_date: new Date(lastTs * 1000).toISOString().slice(0, 10), history_days: rows.length,
    vol_1y: annualVol(adj.slice(-253)), vol_3m: annualVol(adj.slice(-64)),
    max_drawdown_1y: dd, return_1y: adj.length >= 252 ? adj[adj.length - 1] / adj[adj.length - 252] - 1 : null,
    dividend_yield: Math.min(regularDividend(divs, lastTs) / spot, 0.12),
    adv_eur_m: (last63.reduce((a, x) => a + x[1] * x[3], 0) / last63.length) * fx / 1e6,
    market_cap_eur_bn: null, implied: null, source: 'Yahoo Finance via edge proxy',
    spark: sparkRaw.map((v) => Math.round((v / sparkRaw[0]) * 1e4) / 1e4), custom: true,
  };
  customs.set(ticker, snap);
  return snap;
}

async function explain(body) {
  if (!EDGE) throw new ApiError('The assistant needs the edge service, which is not configured for this site.');
  const res = await fetch(`${EDGE}/explain`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(out.detail || `Assistant unavailable (HTTP ${res.status}).`);
  return out;
}

// ------------------------------------------------------------------ router
export async function request(path, body, signal) {
  switch (path) {
    case '/api/status': return status();
    case '/api/products': return (await data()).products;
    case '/api/screen': return screen(body, signal);
    case '/api/drivers': return driversEndpoint(body);
    case '/api/lookup': return lookup(body);
    case '/api/explain': return explain(body);
    default: throw new ApiError(`Unknown endpoint ${path}`);
  }
}
