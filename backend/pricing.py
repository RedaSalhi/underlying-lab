"""Structured product engine: simulate once per underlying, then solve any one term.

Every product is a payoff on the same risk-neutral paths (geometric Brownian motion,
flat volatility, live forward curve, trailing dividend yield). The user fixes every term
but one; the engine finds the value of that term which makes the note worth its issue
price net of fees:

    PV(x) = 100 * (1 - fees)

Coupon and participation enter the payoff linearly, so PV(x) = A + x * B and the solution
is exact. Barriers, protection levels and caps move PV monotonically and are solved by
bisection on the same paths (common random numbers keep PV(x) a deterministic step
function of x, so bisection is stable).

All terms arrive in interface units: percentages as numbers (60 means 60%).
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

FREQUENCIES = {"monthly": 12, "quarterly": 4, "semiannual": 2, "annual": 1}
BGK = 0.5826  # Broadie-Glasserman-Kou continuity correction for discretely sampled barriers

# --------------------------------------------------------------------------- product specs
# Parameters are rendered by the client from these specs; "unknowns" lists the terms the
# engine can solve for. better = the direction that favours the investor.

FREQ_OPTIONS = [["monthly", "Monthly"], ["quarterly", "Quarterly"], ["semiannual", "Semi-annual"], ["annual", "Annual"]]
MATURITIES = [[str(y), f"{y} year{'s' if y > 1 else ''}"] for y in (1, 2, 3, 4, 5, 6, 7, 8, 10)]

COMMON = [
    {"key": "fees", "label": "Fees & margin", "hint": "upfront", "unit": "%", "default": 2, "min": 0, "max": 10, "step": 0.25},
    {"key": "funding_spread_bp", "label": "Issuer funding spread", "unit": "bp", "default": 0, "min": -100, "max": 500, "step": 5},
]

PRODUCTS = {
    "athena": {
        "name": "Athena autocall",
        "family": "autocall",
        "summary": "Coupons accrue and are paid on early redemption or at maturity above the final barrier.",
        "params": [
            {"key": "coupon", "label": "Coupon", "unit": "% p.a.", "default": 8, "min": 0, "max": 60, "step": 0.25},
            {"key": "maturity", "label": "Maturity", "type": "select", "options": MATURITIES, "default": "5"},
            {"key": "frequency", "label": "Observations", "type": "select", "options": FREQ_OPTIONS, "default": "quarterly"},
            {"key": "first_call", "label": "First autocall", "type": "select", "default": "1",
             "options": [["0", "First observation"], ["1", "After 1 year"], ["2", "After 2 years"]]},
            {"key": "autocall_barrier", "label": "Autocall barrier", "unit": "%", "default": 100, "min": 50, "max": 150, "step": 5},
            {"key": "final_barrier", "label": "Final coupon barrier", "unit": "%", "default": 100, "min": 30, "max": 150, "step": 5},
            {"key": "protection_barrier", "label": "Capital protection", "hint": "European", "unit": "%", "default": 60, "min": 0, "max": 100, "step": 5},
        ],
        "unknowns": {
            "coupon": {"label": "Coupon", "unit": "% p.a.", "solve": "linear", "better": "higher", "band": 0.5},
            "protection_barrier": {"label": "Protection barrier", "unit": "%", "solve": "bisect", "lo": 0, "hi_param": "final_barrier", "better": "lower", "band": 2.5},
        },
    },
    "phoenix": {
        "name": "Phoenix autocall",
        "family": "autocall",
        "summary": "A conditional coupon each date the underlying is above the coupon barrier, with optional memory.",
        "params": [
            {"key": "coupon", "label": "Coupon", "unit": "% p.a.", "default": 8, "min": 0, "max": 60, "step": 0.25},
            {"key": "maturity", "label": "Maturity", "type": "select", "options": MATURITIES, "default": "5"},
            {"key": "frequency", "label": "Observations", "type": "select", "options": FREQ_OPTIONS, "default": "quarterly"},
            {"key": "first_call", "label": "First autocall", "type": "select", "default": "1",
             "options": [["0", "First observation"], ["1", "After 1 year"], ["2", "After 2 years"]]},
            {"key": "autocall_barrier", "label": "Autocall barrier", "unit": "%", "default": 100, "min": 50, "max": 150, "step": 5},
            {"key": "coupon_barrier", "label": "Coupon barrier", "unit": "%", "default": 70, "min": 0, "max": 150, "step": 5},
            {"key": "memory", "label": "Memory effect", "type": "select", "default": "yes", "options": [["yes", "Yes"], ["no", "No"]]},
            {"key": "protection_barrier", "label": "Capital protection", "hint": "European", "unit": "%", "default": 60, "min": 0, "max": 100, "step": 5},
        ],
        "unknowns": {
            "coupon": {"label": "Coupon", "unit": "% p.a.", "solve": "linear", "better": "higher", "band": 0.5},
            "coupon_barrier": {"label": "Coupon barrier", "unit": "%", "solve": "bisect", "lo": 0, "hi_param": "autocall_barrier", "better": "lower", "band": 2.5},
            "protection_barrier": {"label": "Protection barrier", "unit": "%", "solve": "bisect", "lo": 0, "hi": 100, "better": "lower", "band": 2.5},
        },
    },
    "brc": {
        "name": "Reverse convertible",
        "family": "brc",
        "summary": "Barrier reverse convertible: a guaranteed coupon; capital is at risk only if the knock-in barrier is breached and the stock ends below its initial level.",
        "params": [
            {"key": "coupon", "label": "Coupon", "unit": "% p.a.", "hint": "guaranteed", "default": 8, "min": 0, "max": 60, "step": 0.25},
            {"key": "maturity", "label": "Maturity", "type": "select", "options": MATURITIES[:5], "default": "1"},
            {"key": "frequency", "label": "Coupon payments", "type": "select", "options": FREQ_OPTIONS, "default": "quarterly"},
            {"key": "barrier", "label": "Knock-in barrier", "unit": "%", "default": 60, "min": 10, "max": 100, "step": 5},
            {"key": "monitoring", "label": "Barrier monitoring", "type": "select", "default": "continuous",
             "options": [["continuous", "Continuous"], ["european", "At maturity only"]]},
        ],
        "unknowns": {
            "coupon": {"label": "Coupon", "unit": "% p.a.", "solve": "linear", "better": "higher", "band": 0.5},
            "barrier": {"label": "Knock-in barrier", "unit": "%", "solve": "bisect", "lo": 1, "hi": 100, "better": "lower", "band": 2.5},
        },
    },
    "participation": {
        "name": "Participation note",
        "family": "participation",
        "summary": "Leveraged upside up to a cap, with a capital floor. At 100% protection it is capital guaranteed; at 0% it is a booster.",
        "params": [
            {"key": "maturity", "label": "Maturity", "type": "select", "options": MATURITIES, "default": "5"},
            {"key": "protection", "label": "Capital protection", "hint": "floor at maturity", "unit": "%", "default": 100, "min": 0, "max": 100, "step": 5},
            {"key": "participation", "label": "Participation", "hint": "leverage on the upside", "unit": "%", "default": 100, "min": 0, "max": 500, "step": 5},
            {"key": "cap", "label": "Cap", "hint": "0 means uncapped", "unit": "%", "default": 0, "min": 0, "max": 500, "step": 5},
        ],
        "unknowns": {
            "participation": {"label": "Participation", "unit": "%", "solve": "linear", "better": "higher", "band": 5},
            "protection": {"label": "Capital protection", "unit": "%", "solve": "bisect", "lo": 0, "hi": 100, "better": "higher", "band": 2.5},
            "cap": {"label": "Cap", "unit": "%", "solve": "bisect", "lo": 100.5, "hi": 600, "better": "higher", "band": 5},
        },
    },
    "twinwin": {
        "name": "Twin Win",
        "family": "twinwin",
        "summary": "Gains in both directions: leveraged upside, and falls paid back as gains while the knock-out barrier holds. Below it, the note tracks the stock one for one.",
        "params": [
            {"key": "maturity", "label": "Maturity", "type": "select", "options": MATURITIES[:7], "default": "3"},
            {"key": "participation", "label": "Upside participation", "unit": "%", "default": 100, "min": 0, "max": 500, "step": 5},
            {"key": "down_participation", "label": "Downside participation", "hint": "falls paid as gains", "unit": "%", "default": 100, "min": 0, "max": 300, "step": 5},
            {"key": "barrier", "label": "Knock-out barrier", "unit": "%", "default": 65, "min": 10, "max": 99, "step": 5},
            {"key": "monitoring", "label": "Barrier monitoring", "type": "select", "default": "european",
             "options": [["european", "At maturity only"], ["continuous", "Continuous"]]},
            {"key": "cap", "label": "Upside cap", "hint": "0 means uncapped", "unit": "%", "default": 0, "min": 0, "max": 500, "step": 5},
        ],
        "unknowns": {
            "participation": {"label": "Upside participation", "unit": "%", "solve": "linear", "better": "higher", "band": 5},
            "down_participation": {"label": "Downside participation", "unit": "%", "solve": "linear", "better": "higher", "band": 5},
            "barrier": {"label": "Knock-out barrier", "unit": "%", "solve": "bisect", "lo": 1, "hi": 99.5, "better": "lower", "band": 2.5},
            "cap": {"label": "Upside cap", "unit": "%", "solve": "bisect", "lo": 100.5, "hi": 600, "better": "higher", "band": 5},
        },
    },
}


def public_specs() -> dict:
    return {key: {**spec, "params": spec["params"] + COMMON} for key, spec in PRODUCTS.items()}


# --------------------------------------------------------------------------- simulation

@dataclass
class Paths:
    rel: np.ndarray        # S_t / S_0, shape (n_paths, n_steps)
    times: np.ndarray      # step times in years
    df: np.ndarray         # discount factors incl. funding spread at each step
    sigma: float
    dt: np.ndarray         # step lengths


class Simulator:
    """Common standard normals per grid size, shared by every underlying in a request."""

    def __init__(self, n_paths: int = 20000, seed: int = 7):
        self.n_paths = n_paths
        self.seed = seed
        self._z: dict[int, np.ndarray] = {}

    def normals(self, steps: int) -> np.ndarray:
        if steps not in self._z:
            half = self.n_paths // 2
            z = np.random.default_rng(self.seed).standard_normal((half, steps)).astype(np.float64)
            self._z[steps] = np.vstack([z, -z])
        return self._z[steps]

    def paths(self, times: np.ndarray, sigma: float, q: float, curve: dict, spread: float) -> Paths:
        r = np.interp(times, curve["tenors"], curve["rates"])
        dt = np.diff(np.concatenate([[0.0], times]))
        fwd = np.diff(np.concatenate([[0.0], r * times])) / dt
        drift = (fwd - q - 0.5 * sigma ** 2) * dt
        z = self.normals(len(times))
        rel = np.exp(np.cumsum(drift + sigma * np.sqrt(dt) * z, axis=1))
        df = np.exp(-(r + spread) * times)
        return Paths(rel=rel, times=times, df=df, sigma=sigma, dt=dt)


def num(p: dict, key: str) -> float:
    return float(p[key])


def obs_schedule(p: dict) -> tuple[np.ndarray, int]:
    per_year = FREQUENCIES[p["frequency"]]
    n = int(num(p, "maturity")) * per_year
    return np.arange(1, n + 1) / per_year, per_year


def grid_for(product: str, p: dict) -> tuple[np.ndarray, np.ndarray]:
    """Simulation times, and the indices of those times that are observation dates."""
    if product == "twinwin" and p.get("monitoring") == "continuous":
        steps = 52 * int(num(p, "maturity"))
        return np.arange(1, steps + 1) / 52, np.array([steps - 1])
    if PRODUCTS[product]["family"] in ("participation", "twinwin"):
        t = np.array([num(p, "maturity")])
        return t, np.array([0])
    obs, per_year = obs_schedule(p)
    if product == "brc" and p.get("monitoring") == "continuous":
        steps = 52 * int(num(p, "maturity"))   # weekly steps, BGK-corrected barrier
        weekly = np.arange(1, steps + 1) / 52
        times = np.unique(np.round(np.concatenate([weekly, obs]), 10))
        return times, np.searchsorted(times, np.round(obs, 10))
    return obs, np.arange(len(obs))


# --------------------------------------------------------------------------- payoffs
# Each returns per-path arrays: pv (discounted cash), principal (redemption, per 100),
# cash (undiscounted principal + coupons), life (years), and a category code.

def _autocall(paths: Paths, idx: np.ndarray, p: dict, phoenix: bool):
    rel = paths.rel[:, idx]
    times, df = paths.times[idx], paths.df[idx]
    per_year = FREQUENCIES[p["frequency"]]
    n_obs = len(times)
    non_call = max(0, int(p["first_call"]) * per_year - 1) if int(p["first_call"]) else 0
    ac = num(p, "autocall_barrier") / 100
    prot = num(p, "protection_barrier") / 100
    c = num(p, "coupon") / 100
    n = rel.shape[0]
    alive = np.ones(n, dtype=bool)
    pv = np.zeros(n)
    cash = np.zeros(n)
    principal = np.zeros(n)
    life = np.full(n, times[-1])
    category = np.zeros(n, dtype=np.int8)
    profile = np.zeros(n_obs)
    if phoenix:
        cb = num(p, "coupon_barrier") / 100
        memory = p.get("memory", "yes") == "yes"
        missed = np.zeros(n)
        dt = 1 / per_year

    for i in range(n_obs):
        s = rel[:, i]
        if phoenix:
            pay = alive & (s >= cb)
            paid = (100 * c * dt) * pay * (1 + missed) if memory else (100 * c * dt) * pay
            pv += paid * df[i]
            cash += paid
            if memory:
                missed = (missed + alive) * ~pay  # unpaid live dates accumulate; a payment clears them
        if i == n_obs - 1:
            break
        if i < non_call:
            continue
        hit = alive & (s >= ac)
        redeem = 100 if phoenix else 100 + 100 * c * times[i]
        pv[hit] += redeem * df[i]
        cash[hit] += redeem
        principal[hit] = 100
        life[hit] = times[i]
        category[hit] = 1
        profile[i] = hit.mean()
        alive &= ~hit

    s_t = rel[:, -1]
    if phoenix:
        safe = alive & (s_t >= prot)
        lost = alive & ~safe
        principal[safe] = 100
        category[safe] = 2
    else:
        fb = num(p, "final_barrier") / 100
        final_cpn = alive & (s_t >= fb)
        safe = alive & ~final_cpn & (s_t >= prot)
        lost = alive & (s_t < prot)
        pv[final_cpn] += 100 * c * times[-1] * df[-1]
        cash[final_cpn] += 100 * c * times[-1]
        principal[final_cpn | safe] = 100
        category[final_cpn] = 2
        category[safe] = 3
    principal[lost] = 100 * s_t[lost]
    category[lost] = 4
    pv[alive] += principal[alive] * df[-1]
    cash[alive] += principal[alive]
    profile[-1] = alive.mean()
    return {"pv": pv, "principal": principal, "cash": cash, "life": life, "category": category, "profile": profile}


def _brc(paths: Paths, idx: np.ndarray, p: dict):
    times, df = paths.times, paths.df
    c = num(p, "coupon") / 100
    barrier = num(p, "barrier") / 100
    per_year = FREQUENCIES[p["frequency"]]
    obs_t = times[idx]
    coupon_pv = 100 * c / per_year * df[idx].sum()
    s_t = paths.rel[:, -1]
    if p.get("monitoring") == "continuous":
        shifted = barrier * math.exp(BGK * paths.sigma * math.sqrt(1 / 52))
        knocked = paths.rel.min(axis=1) <= shifted
    else:
        knocked = s_t < barrier
    lost = knocked & (s_t < 1)
    principal = np.where(lost, 100 * s_t, 100.0)
    n = len(s_t)
    pv = coupon_pv + principal * df[-1]
    cash = principal + 100 * c / per_year * len(obs_t)
    category = np.where(lost, 4, np.where(knocked, 3, 1)).astype(np.int8)
    return {"pv": pv, "principal": principal, "cash": cash, "life": np.full(n, times[-1]), "category": category, "profile": None}


def _participation(paths: Paths, idx: np.ndarray, p: dict):
    s_t = paths.rel[:, -1]
    floor = num(p, "protection") / 100
    lev = num(p, "participation") / 100
    cap = num(p, "cap") / 100
    capped = np.minimum(s_t, cap) if cap > 1 else s_t
    principal = 100 * (np.maximum(floor, np.minimum(s_t, 1.0)) + lev * np.maximum(capped - 1, 0))
    pv = principal * paths.df[-1]
    category = np.where(s_t > 1, 1, np.where(principal >= 100 - 1e-9, 3, 4)).astype(np.int8)
    return {"pv": pv, "principal": principal, "cash": principal, "life": np.full(len(s_t), paths.times[-1]),
            "category": category, "profile": None}


def _twinwin(paths: Paths, idx: np.ndarray, p: dict):
    s_t = paths.rel[:, -1]
    up, down = num(p, "participation") / 100, num(p, "down_participation") / 100
    barrier, cap = num(p, "barrier") / 100, num(p, "cap") / 100
    if p.get("monitoring") == "continuous":
        knocked = paths.rel.min(axis=1) <= barrier * math.exp(BGK * paths.sigma * math.sqrt(1 / 52))
    else:
        knocked = s_t < barrier
    gain_up = up * np.maximum((np.minimum(s_t, cap) if cap > 1 else s_t) - 1, 0)
    below = s_t < 1
    principal = 100 * np.where(knocked & below, s_t, 1 + gain_up + down * np.maximum(1 - s_t, 0))
    pv = principal * paths.df[-1]
    category = np.where(~below, 1, np.where(knocked, 4, 2)).astype(np.int8)
    return {"pv": pv, "principal": principal, "cash": principal, "life": np.full(len(s_t), paths.times[-1]),
            "category": category, "profile": None}


def evaluate(product: str, paths: Paths, idx: np.ndarray, p: dict) -> dict:
    if product in ("athena", "phoenix"):
        return _autocall(paths, idx, p, phoenix=product == "phoenix")
    if product == "brc":
        return _brc(paths, idx, p)
    if product == "twinwin":
        return _twinwin(paths, idx, p)
    return _participation(paths, idx, p)


OUTCOME_LABELS = {
    "athena": {1: "Called early", 2: "Final coupon", 3: "Capital back", 4: "Loss"},
    "phoenix": {1: "Called early", 2: "Capital back at maturity", 4: "Loss"},
    "brc": {1: "Barrier never touched", 3: "Barrier hit, recovered", 4: "Loss"},
    "participation": {1: "Upside paid", 3: "Capital floor", 4: "Loss"},
    "twinwin": {1: "Upside paid", 2: "Fall paid as a gain", 4: "Barrier hit, loss"},
}
OUTCOME_KIND = {1: "call", 2: "final", 3: "prot", 4: "loss"}


# --------------------------------------------------------------------------- solver

def _bounds(product: str, unknown: str, p: dict) -> tuple[float, float]:
    spec = PRODUCTS[product]["unknowns"][unknown]
    lo = spec.get("lo", 0)
    hi = num(p, spec["hi_param"]) if "hi_param" in spec else spec["hi"]
    return lo, hi


def solve(product: str, unknown: str, paths: Paths, idx: np.ndarray, p: dict, target_pv: float,
          bracket: tuple[float, float] | None = None) -> dict:
    """Return {"value": x*, "error": MC std error on x*} or {"value": None, "reason": ...}."""
    spec = PRODUCTS[product]["unknowns"][unknown]
    n = paths.rel.shape[0]

    def pv_of(x):
        return evaluate(product, paths, idx, {**p, unknown: x})["pv"]

    if spec["solve"] == "linear":
        a, b = pv_of(0.0), pv_of(100.0) - pv_of(0.0)  # PV per 100 units of the term
        slope = b.mean() / 100
        x = (target_pv - a.mean()) / slope
        err = (a + b * x / 100).std(ddof=1) / math.sqrt(n) / abs(slope)
        if x < 0:
            return {"value": x, "error": err, "reason": "Negative: the other terms already cost more than the issue price."}
        return {"value": x, "error": err}

    lo, hi = bracket or _bounds(product, unknown, p)
    lo_full, hi_full = _bounds(product, unknown, p)
    lo, hi = max(lo, lo_full), min(hi, hi_full)
    f_lo, f_hi = pv_of(lo).mean() - target_pv, pv_of(hi).mean() - target_pv
    if f_lo * f_hi > 0:
        if bracket:  # warm-start bracket missed: retry on the full range
            return solve(product, unknown, paths, idx, p, target_pv)
        label = spec["label"].lower()
        reason = (f"Worth more than its price at every {label} in range: the other terms could be richer."
                  if f_lo > 0 else f"No {label} in range funds these terms on this underlying.")
        return {"value": None, "reason": reason}
    # Illinois regula falsi: bracketed like bisection, but converges in a handful of steps.
    side = 0
    x = 0.5 * (lo + hi)
    for _ in range(40):
        x = hi - f_hi * (hi - lo) / (f_hi - f_lo) if f_hi != f_lo else 0.5 * (lo + hi)
        f_x = pv_of(x).mean() - target_pv
        if f_x * f_hi > 0:
            hi, f_hi = x, f_x
            if side == -1:
                f_lo /= 2
            side = -1
        else:
            lo, f_lo = x, f_x
            if side == 1:
                f_hi /= 2
            side = 1
        if abs(f_x) < 1e-4 or hi - lo < 0.02:
            break
    # Error: PV standard error divided by the local slope dPV/dx (finite difference).
    h = max(1.0, (hi_full - lo_full) * 0.01)
    slope = (pv_of(min(x + h, hi_full)).mean() - pv_of(max(x - h, lo_full)).mean()) / (min(x + h, hi_full) - max(x - h, lo_full))
    err = pv_of(x).std(ddof=1) / math.sqrt(n) / abs(slope) if slope else None
    return {"value": x, "error": err}


def analyse(product: str, unknown: str, sim: Simulator, p: dict, sigma: float, q: float, curve: dict) -> dict:
    times, idx = grid_for(product, p)
    spread = num(p, "funding_spread_bp") / 10000
    target_pv = 100 * (1 - num(p, "fees") / 100)
    paths = sim.paths(times, sigma, q, curve, spread)
    sol = solve(product, unknown, paths, idx, p, target_pv)

    out = {"solved": sol["value"], "solve_error": sol.get("error"), "infeasible": sol.get("reason")}
    if sol["value"] is None:
        return out

    res = evaluate(product, paths, idx, {**p, unknown: sol["value"]})
    principal, cat = res["principal"], res["category"]
    loss = principal < 100 - 1e-9
    labels = OUTCOME_LABELS[product]
    out.update({
        "p_loss": float(loss.mean()),
        "loss_given_loss": float((1 - principal[loss] / 100).mean()) if loss.any() else 0.0,
        "expected_life": float(res["life"].mean()),
        "outcomes": [{"key": OUTCOME_KIND[k], "label": label, "p": float((cat == k).mean())} for k, label in labels.items()],
        "cash_hist": np.histogram(np.clip(res["cash"], 0, 199.99), bins=20, range=(0, 200))[0].tolist(),
        "mean_cash": float(res["cash"].mean()),
    })
    out["budget"] = budget(res, paths, num(p, "fees"))
    if res["profile"] is not None:
        out["call_profile"] = np.round(res["profile"], 5).tolist()
        out["p_early"] = float(res["profile"][:-1].sum())
    if product == "twinwin":
        out["p_upside"] = float((paths.rel[:, -1] >= 1).mean())
        out["p_twin"] = float((res["category"] == 2).mean())
    if product == "participation":
        out["p_upside"] = float((paths.rel[:, -1] > 1).mean())

    # Sensitivity: re-solve with volatility +1 point on fresh paths (same normals).
    bumped = sim.paths(times, sigma + 0.01, q, curve, spread)
    x = sol["value"]
    width = 15 if PRODUCTS[product]["unknowns"][unknown]["solve"] == "bisect" else None
    sol_b = solve(product, unknown, bumped, idx, p, target_pv, bracket=(x - width, x + width) if width else None)
    out["vega"] = (sol_b["value"] - x) if sol_b["value"] is not None else None
    return out


def budget(res: dict, paths: Paths, fees: float) -> dict:
    """Where the product's value goes, per 100 invested, all in present value.

    The investor pays 100. Discounting the 100 to each path's redemption date frees the
    funding value; the capital the investor can lose is an option sold to the issuer. With
    fees taken off, what is left is paid back as coupons or gains above par:

        returned = funding + option_sold - fees
    """
    df_life = np.interp(res["life"], paths.times, paths.df)
    par = float(np.mean(100 * df_life))
    capital = float(np.mean(np.minimum(res["principal"], 100) * df_life))
    pv = float(np.mean(res["pv"]))
    return {"funding": 100 - par, "option_sold": par - capital, "fees": fees, "returned": pv - capital,
            "pv": pv, "life": float(np.mean(res["life"]))}


def drivers(product: str, unknown: str, sim: Simulator, p: dict, sigma: float, q: float, curve: dict) -> dict:
    """Re-solve the term with one input moved at a time, on the same random paths."""
    times, idx = grid_for(product, p)

    def solved(sig=sigma, div=q, crv=curve, params=p):
        spread = num(params, "funding_spread_bp") / 10000
        paths = sim.paths(times, sig, div, crv, spread)
        return solve(product, unknown, paths, idx, params, 100 * (1 - num(params, "fees") / 100))["value"]

    base = solved()
    shifted = {"tenors": curve["tenors"], "rates": [r + 0.0025 for r in curve["rates"]]}
    bumps = [
        ("vol", "Volatility", "+1 pt", lambda: solved(sig=sigma + 0.01)),
        ("div", "Dividend yield", "+0.5 pt", lambda: solved(div=q + 0.005)),
        ("rate", "Interest rates", "+25 bp", lambda: solved(crv=shifted)),
        ("fees", "Fees", "+0.5 pt", lambda: solved(params={**p, "fees": num(p, "fees") + 0.5})),
    ]
    out = []
    for key, label, bump, fn in bumps:
        v = fn() if base is not None else None
        out.append({"key": key, "label": label, "bump": bump, "delta": None if v is None or base is None else v - base})
    T = float(times[-1])
    return {"base": base, "drivers": out,
            "inputs": {"sigma": sigma, "q": q, "rate": float(np.interp(T, curve["tenors"], curve["rates"])), "maturity": T}}


# --------------------------------------------------------------------------- process pool entry
_worker_sim: Simulator | None = None


def analyse_task(args: tuple) -> dict:
    """Picklable entry point for a process pool. Each worker keeps its own Simulator; the
    fixed seed gives every worker the same normals, so common random numbers still hold."""
    global _worker_sim
    if _worker_sim is None:
        _worker_sim = Simulator()
    if args[0] == "drivers":
        _, product, unknown, params, sigma, q, curve = args
        return drivers(product, unknown, _worker_sim, params, sigma, q, curve)
    product, unknown, params, sigma, q, curve = args
    return analyse(product, unknown, _worker_sim, params, sigma, q, curve)
