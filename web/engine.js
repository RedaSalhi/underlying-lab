/* Underlying Lab: structured product engine, in the browser.
   A line-for-line port of backend/pricing.py, so the static site and the API server give the
   same answers up to Monte Carlo noise.

   Every product is a payoff on the same risk-neutral paths: geometric Brownian motion, flat
   volatility, the live forward curve and the dividend yield. The user fixes every term but
   one, and the engine finds the value of that term that makes the note worth its issue price
   net of fees: PV(x) = 100 * (1 - fees).

   Linear terms (coupon, participation) are solved exactly from PV(0) and PV(100). Barriers,
   protection and caps move PV monotonically and are solved by Illinois regula falsi on the
   same paths (common random numbers make PV(x) a deterministic function of x). */

export const FREQUENCIES = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1 };
const BGK = 0.5826; // Broadie-Glasserman-Kou continuity correction for discretely sampled barriers

export const OUTCOME_LABELS = {
  athena: { 1: 'Called early', 2: 'Final coupon', 3: 'Capital back', 4: 'Loss' },
  phoenix: { 1: 'Called early', 2: 'Capital back at maturity', 4: 'Loss' },
  brc: { 1: 'Barrier never touched', 3: 'Barrier hit, recovered', 4: 'Loss' },
  participation: { 1: 'Upside paid', 3: 'Capital floor', 4: 'Loss' },
  twinwin: { 1: 'Upside paid', 2: 'Fall paid as a gain', 4: 'Barrier hit, loss' },
};
const OUTCOME_KIND = { 1: 'call', 2: 'final', 3: 'prot', 4: 'loss' };

// ------------------------------------------------------------------ random numbers
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Simulator {
  /** Common standard normals per grid size, shared by every underlying: antithetic halves. */
  constructor(nPaths = 20000, seed = 7) {
    this.nPaths = nPaths - (nPaths % 2);
    this.seed = seed;
    this.cache = new Map();
  }

  normals(steps) {
    if (!this.cache.has(steps)) {
      // Only the first half is drawn: path p + n/2 is path p with every shock negated.
      const size = (this.nPaths / 2) * steps;
      const z = new Float64Array(size);
      const rnd = mulberry32(this.seed * 1000003 + steps);
      for (let k = 0; k < size; k += 2) {
        const u1 = Math.max(rnd(), 1e-300), u2 = rnd();
        const r = Math.sqrt(-2 * Math.log(u1));
        z[k] = r * Math.cos(2 * Math.PI * u2);
        if (k + 1 < size) z[k + 1] = r * Math.sin(2 * Math.PI * u2);
      }
      this.cache.set(steps, z);
    }
    return this.cache.get(steps);
  }

  /** Paths reduced to what the payoffs read: the level at each observation, and the running
      minimum when a continuous barrier needs it. */
  paths(grid, sigma, q, curve, spread) {
    const { times, idx, needMin } = grid;
    const steps = times.length, n = this.nPaths, nObs = idx.length;
    const z = this.normals(steps);
    const drift = new Float64Array(steps), vol = new Float64Array(steps), df = new Float64Array(steps);
    let prevRt = 0, prevT = 0;
    for (let i = 0; i < steps; i++) {
      const t = times[i], r = interp(t, curve.tenors, curve.rates), dt = t - prevT;
      const fwd = (r * t - prevRt) / dt;
      drift[i] = (fwd - q - 0.5 * sigma * sigma) * dt;
      vol[i] = sigma * Math.sqrt(dt);
      df[i] = Math.exp(-(r + spread) * t);
      prevRt = r * t; prevT = t;
    }
    const obs = new Float64Array(n * nObs);
    const minRel = needMin ? new Float64Array(n) : null;
    const isObs = new Int32Array(steps).fill(-1);
    idx.forEach((s, j) => { isObs[s] = j; });
    for (let p = 0; p < n; p++) {
      let x = 0, m = Infinity;
      const half = n / 2, base = (p < half ? p : p - half) * steps, sign = p < half ? 1 : -1;
      for (let i = 0; i < steps; i++) {
        x += drift[i] + vol[i] * sign * z[base + i];
        const s = Math.exp(x);
        if (s < m) m = s;
        if (isObs[i] >= 0) obs[p * nObs + isObs[i]] = s;
      }
      if (minRel) minRel[p] = m;
    }
    return { n, nObs, obs, minRel, sigma, tObs: idx.map((s) => times[s]), dfObs: idx.map((s) => df[s]) };
  }
}

export function interp(t, xs, ys) {
  if (t <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (t <= xs[i]) return ys[i - 1] + ((t - xs[i - 1]) / (xs[i] - xs[i - 1])) * (ys[i] - ys[i - 1]);
  return ys[ys.length - 1];
}

// ------------------------------------------------------------------ grids
export function gridFor(specs, product, p) {
  const T = Number(p.maturity);
  const family = specs[product].family;
  if (product === 'twinwin' && p.monitoring === 'continuous') {
    const steps = 52 * Math.round(T);
    return { times: Array.from({ length: steps }, (_, i) => (i + 1) / 52), idx: [steps - 1], needMin: true };
  }
  if (family === 'participation' || family === 'twinwin') return { times: [T], idx: [0], needMin: false };
  const perYear = FREQUENCIES[p.frequency];
  const nObs = Math.round(T) * perYear;
  const obs = Array.from({ length: nObs }, (_, i) => (i + 1) / perYear);
  if (product === 'brc' && p.monitoring === 'continuous') {
    const key = (v) => Math.round(v * 1e10) / 1e10;
    const all = new Map();
    for (let i = 1; i <= 52 * Math.round(T); i++) all.set(key(i / 52), i / 52);
    for (const t of obs) all.set(key(t), t);
    const times = [...all.keys()].sort((a, b) => a - b);
    const pos = new Map(times.map((t, i) => [t, i]));
    return { times, idx: obs.map((t) => pos.get(key(t))), needMin: true };
  }
  return { times: obs, idx: obs.map((_, i) => i), needMin: false };
}

// ------------------------------------------------------------------ payoffs
// Each returns per-path arrays: pv (discounted cash), principal (per 100), cash (undiscounted
// principal + coupons), lifeIdx (observation of redemption), category; plus the call profile.

function autocall(ps, p, phoenix, detail) {
  const { n, nObs, obs, tObs, dfObs } = ps;
  const perYear = FREQUENCIES[p.frequency];
  const fc = Number(p.first_call);
  const nonCall = fc ? Math.max(0, fc * perYear - 1) : 0;
  const ac = Number(p.autocall_barrier) / 100, prot = Number(p.protection_barrier) / 100, c = Number(p.coupon) / 100;
  const cb = phoenix ? Number(p.coupon_barrier) / 100 : 0;
  const memory = phoenix && (p.memory ?? 'yes') === 'yes';
  const fb = phoenix ? 0 : Number(p.final_barrier) / 100;
  const dt = 1 / perYear, last = nObs - 1;
  const pv = new Float64Array(n);
  const out = detail ? { principal: new Float64Array(n), cash: new Float64Array(n), lifeIdx: new Int32Array(n), category: new Int8Array(n), profile: new Float64Array(nObs) } : null;
  for (let k = 0; k < n; k++) {
    const row = k * nObs;
    let v = 0, cash = 0, missed = 0, called = false;
    for (let i = 0; i < nObs; i++) {
      const s = obs[row + i];
      if (phoenix) {
        if (s >= cb) {
          const paid = 100 * c * dt * (memory ? 1 + missed : 1);
          v += paid * dfObs[i]; cash += paid; missed = 0;
        } else if (memory) missed += 1;
      }
      if (i === last) break;
      if (i < nonCall) continue;
      if (s >= ac) {
        const redeem = phoenix ? 100 : 100 + 100 * c * tObs[i];
        v += redeem * dfObs[i]; cash += redeem; called = true;
        if (out) { out.principal[k] = 100; out.lifeIdx[k] = i; out.category[k] = 1; out.profile[i] += 1; }
        break;
      }
    }
    if (!called) {
      const sT = obs[row + last];
      let principal, cat;
      if (phoenix) {
        if (sT >= prot) { principal = 100; cat = 2; } else { principal = 100 * sT; cat = 4; }
      } else if (sT >= fb) {
        const cpn = 100 * c * tObs[last];
        v += cpn * dfObs[last]; cash += cpn; principal = 100; cat = 2;
      } else if (sT >= prot) { principal = 100; cat = 3; } else { principal = 100 * sT; cat = 4; }
      v += principal * dfObs[last]; cash += principal;
      if (out) { out.principal[k] = principal; out.lifeIdx[k] = last; out.category[k] = cat; out.profile[last] += 1; }
    }
    pv[k] = v;
    if (out) out.cash[k] = cash;
  }
  if (out) for (let i = 0; i < nObs; i++) out.profile[i] /= n;
  return { pv, ...out };
}

function brc(ps, p, detail) {
  const { n, nObs, obs, minRel, dfObs, sigma } = ps;
  const c = Number(p.coupon) / 100, barrier = Number(p.barrier) / 100, perYear = FREQUENCIES[p.frequency];
  let dfSum = 0;
  for (const d of dfObs) dfSum += d;
  const couponPv = (100 * c / perYear) * dfSum, couponCash = (100 * c / perYear) * nObs;
  const continuous = p.monitoring === 'continuous';
  const shifted = barrier * Math.exp(BGK * sigma * Math.sqrt(1 / 52));
  const dfT = dfObs[nObs - 1];
  const pv = new Float64Array(n);
  const out = detail ? { principal: new Float64Array(n), cash: new Float64Array(n), lifeIdx: new Int32Array(n).fill(nObs - 1), category: new Int8Array(n), profile: null } : null;
  for (let k = 0; k < n; k++) {
    const sT = obs[k * nObs + nObs - 1];
    const knocked = continuous ? minRel[k] <= shifted : sT < barrier;
    const lost = knocked && sT < 1;
    const principal = lost ? 100 * sT : 100;
    pv[k] = couponPv + principal * dfT;
    if (out) { out.principal[k] = principal; out.cash[k] = principal + couponCash; out.category[k] = lost ? 4 : knocked ? 3 : 1; }
  }
  return { pv, ...out };
}

function participation(ps, p, detail) {
  const { n, nObs, obs, dfObs } = ps;
  const floor = Number(p.protection) / 100, lev = Number(p.participation) / 100, cap = Number(p.cap) / 100;
  const dfT = dfObs[nObs - 1];
  const pv = new Float64Array(n);
  const out = detail ? { principal: new Float64Array(n), cash: new Float64Array(n), lifeIdx: new Int32Array(n).fill(nObs - 1), category: new Int8Array(n), profile: null } : null;
  for (let k = 0; k < n; k++) {
    const s = obs[k * nObs + nObs - 1];
    const capped = cap > 1 ? Math.min(s, cap) : s;
    const principal = 100 * (Math.max(floor, Math.min(s, 1)) + lev * Math.max(capped - 1, 0));
    pv[k] = principal * dfT;
    if (out) { out.principal[k] = principal; out.cash[k] = principal; out.category[k] = s > 1 ? 1 : principal >= 100 - 1e-9 ? 3 : 4; }
  }
  return { pv, ...out };
}

function twinwin(ps, p, detail) {
  const { n, nObs, obs, minRel, dfObs, sigma } = ps;
  const up = Number(p.participation) / 100, down = Number(p.down_participation) / 100;
  const barrier = Number(p.barrier) / 100, cap = Number(p.cap) / 100;
  const continuous = p.monitoring === 'continuous';
  const shifted = barrier * Math.exp(BGK * sigma * Math.sqrt(1 / 52));
  const dfT = dfObs[nObs - 1];
  const pv = new Float64Array(n);
  const out = detail ? { principal: new Float64Array(n), cash: new Float64Array(n), lifeIdx: new Int32Array(n).fill(nObs - 1), category: new Int8Array(n), profile: null } : null;
  for (let k = 0; k < n; k++) {
    const s = obs[k * nObs + nObs - 1];
    const knocked = continuous ? minRel[k] <= shifted : s < barrier;
    const below = s < 1;
    const gainUp = up * Math.max((cap > 1 ? Math.min(s, cap) : s) - 1, 0);
    const principal = 100 * (knocked && below ? s : 1 + gainUp + down * Math.max(1 - s, 0));
    pv[k] = principal * dfT;
    if (out) { out.principal[k] = principal; out.cash[k] = principal; out.category[k] = !below ? 1 : knocked ? 4 : 2; }
  }
  return { pv, ...out };
}

export function evaluate(product, ps, p, detail = false) {
  if (product === 'athena' || product === 'phoenix') return autocall(ps, p, product === 'phoenix', detail);
  if (product === 'brc') return brc(ps, p, detail);
  if (product === 'twinwin') return twinwin(ps, p, detail);
  return participation(ps, p, detail);
}

// ------------------------------------------------------------------ solver
const mean = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; };
function std(a) {
  const m = mean(a);
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2;
  return Math.sqrt(s / (a.length - 1));
}

function bounds(specs, product, unknown, p) {
  const spec = specs[product].unknowns[unknown];
  return [spec.lo ?? 0, spec.hi_param ? Number(p[spec.hi_param]) : spec.hi];
}

export function solve(specs, product, unknown, ps, p, targetPv, bracket = null) {
  const spec = specs[product].unknowns[unknown];
  const n = ps.n;
  const pvOf = (x) => evaluate(product, ps, { ...p, [unknown]: x }).pv;

  if (spec.solve === 'linear') {
    const a = pvOf(0), b100 = pvOf(100);
    const ma = mean(a), slope = (mean(b100) - ma) / 100;
    const x = (targetPv - ma) / slope;
    const mix = new Float64Array(n);
    for (let i = 0; i < n; i++) mix[i] = a[i] + (b100[i] - a[i]) * x / 100;
    const error = std(mix) / Math.sqrt(n) / Math.abs(slope);
    if (x < 0) return { value: x, error, reason: 'Negative: the other terms already cost more than the issue price.' };
    return { value: x, error };
  }

  const [loFull, hiFull] = bounds(specs, product, unknown, p);
  let [lo, hi] = bracket || [loFull, hiFull];
  lo = Math.max(lo, loFull); hi = Math.min(hi, hiFull);
  let fLo = mean(pvOf(lo)) - targetPv, fHi = mean(pvOf(hi)) - targetPv;
  if (fLo * fHi > 0) {
    if (bracket) return solve(specs, product, unknown, ps, p, targetPv);
    const label = spec.label.toLowerCase();
    return { value: null, reason: fLo > 0 ? `Worth more than its price at every ${label} in range: the other terms could be richer.` : `No ${label} in range funds these terms on this underlying.` };
  }
  let side = 0, x = 0.5 * (lo + hi);
  for (let it = 0; it < 40; it++) {
    x = fHi !== fLo ? hi - fHi * (hi - lo) / (fHi - fLo) : 0.5 * (lo + hi);
    const fX = mean(pvOf(x)) - targetPv;
    if (fX * fHi > 0) { hi = x; fHi = fX; if (side === -1) fLo /= 2; side = -1; }
    else { lo = x; fLo = fX; if (side === 1) fHi /= 2; side = 1; }
    if (Math.abs(fX) < 1e-4 || hi - lo < 0.02) break;
  }
  const h = Math.max(1, (hiFull - loFull) * 0.01);
  const up = Math.min(x + h, hiFull), dn = Math.max(x - h, loFull);
  const slope = (mean(pvOf(up)) - mean(pvOf(dn))) / (up - dn);
  return { value: x, error: slope ? std(pvOf(x)) / Math.sqrt(n) / Math.abs(slope) : null };
}

// ------------------------------------------------------------------ analysis
export function analyse(specs, sim, { product, unknown, params: p, sigma, q, curve }) {
  const grid = gridFor(specs, product, p);
  const spread = Number(p.funding_spread_bp) / 10000;
  const fees = Number(p.fees);
  const targetPv = 100 * (1 - fees / 100);
  const ps = sim.paths(grid, sigma, q, curve, spread);
  const sol = solve(specs, product, unknown, ps, p, targetPv);
  const out = { solved: sol.value, solve_error: sol.error ?? null, infeasible: sol.reason ?? null };
  if (sol.value == null) return out;

  const res = evaluate(product, ps, { ...p, [unknown]: sol.value }, true);
  const { principal, category, cash, lifeIdx } = res;
  const n = ps.n;
  let losses = 0, lossSum = 0, lifeSum = 0, cashSum = 0, par = 0, capital = 0;
  const hist = new Array(20).fill(0);
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (let k = 0; k < n; k++) {
    const pr = principal[k];
    if (pr < 100 - 1e-9) { losses += 1; lossSum += 1 - pr / 100; }
    lifeSum += ps.tObs[lifeIdx[k]];
    cashSum += cash[k];
    hist[Math.min(19, Math.max(0, Math.floor(Math.min(Math.max(cash[k], 0), 199.99) / 10)))] += 1;
    counts[category[k]] += 1;
    const d = ps.dfObs[lifeIdx[k]];
    par += 100 * d;
    capital += Math.min(pr, 100) * d;
  }
  const pv = mean(res.pv);
  par /= n; capital /= n;
  const labels = OUTCOME_LABELS[product];
  Object.assign(out, {
    p_loss: losses / n,
    loss_given_loss: losses ? lossSum / losses : 0,
    expected_life: lifeSum / n,
    outcomes: Object.entries(labels).map(([k, label]) => ({ key: OUTCOME_KIND[k], label, p: counts[k] / n })),
    cash_hist: hist,
    mean_cash: cashSum / n,
    budget: { funding: 100 - par, option_sold: par - capital, fees, returned: pv - capital, pv, life: lifeSum / n },
  });
  if (res.profile) {
    out.call_profile = Array.from(res.profile, (v) => Math.round(v * 1e5) / 1e5);
    out.p_early = res.profile.slice(0, -1).reduce((a, b) => a + b, 0);
  }
  if (product === 'twinwin' || product === 'participation') {
    let up = 0;
    for (let k = 0; k < n; k++) { const s = ps.obs[k * ps.nObs + ps.nObs - 1]; if (product === 'twinwin' ? s >= 1 : s > 1) up += 1; }
    out.p_upside = up / n;
    if (product === 'twinwin') out.p_twin = counts[2] / n;
  }

  // Sensitivity: re-solve with volatility +1 point on fresh paths (same normals).
  const bumped = sim.paths(grid, sigma + 0.01, q, curve, spread);
  const x = sol.value;
  const width = specs[product].unknowns[unknown].solve === 'bisect' ? 15 : null;
  const solB = solve(specs, product, unknown, bumped, p, targetPv, width ? [x - width, x + width] : null);
  out.vega = solB.value != null ? solB.value - x : null;
  return out;
}

export function drivers(specs, sim, { product, unknown, params: p, sigma, q, curve }) {
  const grid = gridFor(specs, product, p);
  const solved = (sig = sigma, div = q, crv = curve, params = p) => {
    const ps = sim.paths(grid, sig, div, crv, Number(params.funding_spread_bp) / 10000);
    return solve(specs, product, unknown, ps, params, 100 * (1 - Number(params.fees) / 100)).value;
  };
  const base = solved();
  const shifted = { tenors: curve.tenors, rates: curve.rates.map((r) => r + 0.0025) };
  const bumps = [
    ['vol', 'Volatility', '+1 pt', () => solved(sigma + 0.01)],
    ['div', 'Dividend yield', '+0.5 pt', () => solved(sigma, q + 0.005)],
    ['rate', 'Interest rates', '+25 bp', () => solved(sigma, q, shifted)],
    ['fees', 'Fees', '+0.5 pt', () => solved(sigma, q, curve, { ...p, fees: Number(p.fees) + 0.5 })],
  ];
  const T = grid.times[grid.times.length - 1];
  return {
    base,
    drivers: bumps.map(([key, label, bump, fn]) => {
      const v = base != null ? fn() : null;
      return { key, label, bump, delta: v == null || base == null ? null : v - base };
    }),
    inputs: { sigma, q, rate: interp(T, curve.tenors, curve.rates), maturity: T },
  };
}
