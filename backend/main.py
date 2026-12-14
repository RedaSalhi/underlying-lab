"""Underlying Lab API: live market data, structured product solving and grounded explanations.

Run:  .venv/bin/uvicorn backend.main:app --reload
"""
from __future__ import annotations

import logging
import os
import threading
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import assistant, market
from concurrent.futures import ProcessPoolExecutor

from .pricing import COMMON, PRODUCTS, Simulator, analyse_task, grid_for, public_specs
from .universe import UNIVERSE, UNIVERSE_BY_TICKER, UNIVERSE_INFO, ensure_universe

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"


def _load_env() -> None:
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_env()
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
log = logging.getLogger("underlying-lab")
app = FastAPI(title="Underlying Lab", version="0.3.0")
_executor: ProcessPoolExecutor | None = None


def _pool() -> ProcessPoolExecutor:
    """Pricing runs in worker processes: the payoff loops are many small numpy calls that
    threads cannot parallelise under the GIL."""
    global _executor
    if _executor is None:
        _executor = ProcessPoolExecutor(max_workers=max(2, min(8, (os.cpu_count() or 4) - 1)))
    return _executor


class FiltersIn(BaseModel):
    region: str = "Eurozone"
    sector: str = "All sectors"
    min_market_cap: float = 10      # EUR bn
    min_adv: float = 20             # EUR m traded per day
    max_vol: float = 45             # percent
    vol_source: str = "auto"        # auto | realized
    require_implied: bool = False   # keep only names with a market implied vol (listed or ADR)
    exclude: list[str] = []
    include: list[str] = []         # user-added tickers, always considered


class ScreenIn(BaseModel):
    product: str = "athena"
    solve: str = "coupon"
    target: float = 8.0
    params: dict = {}
    filters: FiltersIn = FiltersIn()


def _clean_params(product: str, solve_for: str, raw: dict) -> dict:
    """Fill defaults and validate every term against the product spec."""
    spec = PRODUCTS.get(product)
    if not spec:
        raise HTTPException(422, f"Unknown product {product}")
    if solve_for not in spec["unknowns"]:
        raise HTTPException(422, f"{spec['name']} cannot be solved for {solve_for}")
    params = {}
    for field in spec["params"] + COMMON:
        key = field["key"]
        value = raw.get(key, field["default"])
        if field.get("type") == "select":
            allowed = [o[0] for o in field["options"]]
            value = str(value)
            if value not in allowed:
                raise HTTPException(422, f"{field['label']}: {value} is not an option")
        else:
            try:
                value = float(value)
            except (TypeError, ValueError) as exc:
                raise HTTPException(422, f"{field['label']} must be a number") from exc
            if key != solve_for and not field["min"] <= value <= field["max"]:
                raise HTTPException(422, f"{field['label']} must be between {field['min']} and {field['max']}{field.get('unit', '')}")
        params[key] = value
    if spec["family"] == "autocall":
        if int(params["first_call"]) >= int(params["maturity"]):
            raise HTTPException(422, "The first autocall date must fall before maturity.")
    if product == "athena" and solve_for != "protection_barrier" and params["protection_barrier"] > params["final_barrier"]:
        raise HTTPException(422, "The protection barrier cannot sit above the final coupon barrier.")
    return params


def choose_vol(s: dict, f: "FiltersIn", premium: dict | None) -> tuple[float, str]:
    """Best available volatility: listed options, US listing options, index-scaled, realised."""
    iv = s.get("implied")
    if f.vol_source == "auto":
        if iv and iv.get("via") == "listed":
            return iv["atm"], "implied"
        if iv and iv.get("via") == "adr":
            return iv["atm"], "adr"
        if premium and s["currency"] == "EUR":
            return s["vol_1y"] * premium["ratio"], "scaled"
    return s["vol_1y"], "realized"


class LookupIn(BaseModel):
    ticker: str


class ExplainIn(BaseModel):
    question: str = Field(..., min_length=3, max_length=600)
    context: dict


def _status_curve(currency: str):
    try:
        c = market.curve_for(currency)
        return {k: c[k] for k in ("currency", "tenors", "rates", "as_of", "source")}
    except Exception as exc:  # noqa: BLE001
        return {"currency": currency, "error": str(exc)}


@app.get("/api/status")
def status():
    return {
        "curves": [_status_curve("EUR"), _status_curve("USD")],
        "assistant": {"available": assistant.available(), "model": assistant.model_name()},
        "universe_size": len(UNIVERSE),
        "universe_source": UNIVERSE_INFO["source"],
        "sectors": sorted({u["sector"] for u in UNIVERSE}),
    }


@app.post("/api/lookup")
def lookup(body: LookupIn):
    ticker = body.ticker.strip().upper()
    if not ticker or len(ticker) > 15:
        raise HTTPException(422, "Enter a Yahoo Finance ticker such as ASML.AS or NVDA.")
    if ticker in UNIVERSE_BY_TICKER:
        return UNIVERSE_BY_TICKER[ticker]
    try:
        return market.lookup_ticker(ticker)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.get("/api/products")
def products():
    return public_specs()


def _passes_screen(u: dict, f: FiltersIn) -> bool:
    """Cheap pre-filter on the screener's own size and liquidity, before any history is fetched.
    Loose on purpose: the exact test runs later on fresh data."""
    if u.get("screen_cap") is None:
        return True
    try:
        fx = market.fx_eur_per(u["currency"])
    except Exception:  # noqa: BLE001
        return True
    cap_bn = u["screen_cap"] * fx / 1e9
    adv_m = (u.get("screen_adv") or 0) * fx / 1e6
    return cap_bn >= 0.85 * f.min_market_cap and adv_m >= 0.6 * f.min_adv


@app.post("/api/screen")
def screen(body: ScreenIn):
    params = _clean_params(body.product, body.solve, body.params)
    spec = PRODUCTS[body.product]
    unknown = spec["unknowns"][body.solve]
    f = body.filters
    include = [t.strip().upper() for t in f.include if t.strip()]
    exclude = {t.strip().upper() for t in f.exclude if t.strip()}
    for t in include:
        if t not in UNIVERSE_BY_TICKER:
            try:
                market.lookup_ticker(t)
            except ValueError:
                continue

    ensure_universe()
    pool = [u for u in UNIVERSE
            if (f.region == "All" or u["region"] == f.region)
            and (f.sector == "All sectors" or u["sector"] == f.sector)]
    in_scope = len(pool)
    pool = [u for u in pool if u["ticker"] in include or _passes_screen(u, f)]
    pool_tickers = list(dict.fromkeys([u["ticker"] for u in pool] + [t for t in include if t in UNIVERSE_BY_TICKER]))

    snaps, errors = market.get_equities(pool_tickers)
    curves = {}
    for ccy in ("EUR", "USD"):
        try:
            curves[ccy] = market.curve_for(ccy)
        except Exception as exc:  # noqa: BLE001
            log.warning("curve %s unavailable: %s", ccy, exc)
    try:
        premium = market.eurozone_vol_premium()
    except Exception as exc:  # noqa: BLE001
        log.warning("eurozone vol premium unavailable: %s", exc)
        premium = None

    eligible, rejected = [], []
    for t in pool_tickers:
        meta = UNIVERSE_BY_TICKER.get(t, {"ticker": t, "name": t})
        if t in errors or t not in snaps:
            rejected.append({"ticker": t, "name": meta.get("name", t), "reason": "Market data unavailable",
                             "detail": errors.get(t, "")})
            continue
        s = dict(snaps[t])
        s.pop("_ts", None)
        sigma, source = choose_vol(s, f, premium)
        reasons = []
        if t in exclude:
            reasons.append("Excluded by user")
        if t not in include:
            cap = s.get("market_cap_eur_bn")
            if cap is not None and cap < f.min_market_cap:
                reasons.append(f"Market cap €{cap:.0f}bn below €{f.min_market_cap:.0f}bn")
            if s.get("adv_eur_m") is not None and s["adv_eur_m"] < f.min_adv:
                reasons.append(f"Daily value traded €{s['adv_eur_m']:.0f}m below €{f.min_adv:.0f}m")
            if sigma * 100 > f.max_vol:
                reasons.append(f"Volatility {sigma * 100:.0f}% above {f.max_vol:.0f}% cap")
            if f.require_implied and source not in ("implied", "adr"):
                reasons.append("No option market for an implied vol")
        if s["currency"] not in curves:
            reasons.append(f"No {s['currency']} discount curve")
        if reasons:
            rejected.append({"ticker": t, "name": s["name"], "reason": reasons[0], "detail": "; ".join(reasons[1:])})
            continue
        s.update({"sigma": sigma, "vol_source": source, "custom": bool(meta.get("custom"))})
        eligible.append(s)

    curve_min = {k: {"tenors": v["tenors"], "rates": v["rates"]} for k, v in curves.items()}
    jobs = [(body.product, body.solve, params, s["sigma"], s["dividend_yield"], curve_min[s["currency"]]) for s in eligible]
    results = list(_pool().map(analyse_task, jobs, chunksize=4)) if jobs else []

    candidates = []
    for s, model in zip(eligible, results):
        s["model"] = model
        s["gap"] = model["solved"] - body.target if model["solved"] is not None else None
        candidates.append(s)

    times, _ = grid_for(body.product, params)
    return {
        "as_of": market.now_iso(),
        "product": body.product,
        "solve": body.solve,
        "unknown": unknown,
        "target": body.target,
        "params": params,
        "filters": f.model_dump(),
        "paths": Simulator().n_paths,
        "steps": len(times),
        "vol_premium": premium and {k: premium[k] for k in ("ratio", "implied", "realised", "expiry", "proxy")},
        "curves": {k: {kk: v[kk] for kk in ("currency", "tenors", "rates", "as_of", "source")} for k, v in curves.items()},
        "candidates": candidates,
        "rejected": rejected,
        "universe": {"size": len(UNIVERSE), "in_scope": in_scope, "prefiltered": in_scope - len(pool),
                     "source": UNIVERSE_INFO["source"]},
    }


class DriversIn(BaseModel):
    product: str
    solve: str
    params: dict
    sigma: float = Field(gt=0.01, lt=3)
    q: float = Field(ge=0, le=0.2)
    currency: str


@app.post("/api/drivers")
def explain_drivers(body: DriversIn):
    """Sensitivity of the solved term to each market input, for one underlying."""
    params = _clean_params(body.product, body.solve, body.params)
    if body.currency not in ("EUR", "USD"):
        raise HTTPException(422, "Only EUR and USD underlyings are priced.")
    c = market.curve_for(body.currency)
    curve = {"tenors": c["tenors"], "rates": c["rates"]}
    return _pool().submit(analyse_task, ("drivers", body.product, body.solve, params, body.sigma, body.q, curve)).result()


@app.post("/api/explain")
def explain(body: ExplainIn):
    if not assistant.available():
        raise HTTPException(503, "The assistant needs a GROQ_API_KEY in .env. The pricing engine works without it.")
    try:
        return {"answer": assistant.explain(body.question, body.context), "model": assistant.model_name()}
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, str(exc)) from exc


@app.on_event("startup")
def warm_cache():
    def warm():
        try:
            ensure_universe()
            market.curve_for("EUR"), market.curve_for("USD")
            market.eurozone_vol_premium()
            defaults = FiltersIn()
            market.get_equities([u["ticker"] for u in UNIVERSE if _passes_screen(u, defaults)])
            log.info("market data cache warm")
        except Exception as exc:  # noqa: BLE001
            log.warning("cache warm-up failed: %s", exc)
    threading.Thread(target=warm, daemon=True).start()


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


class PublicFiles(StaticFiles):
    """Static files without dotfiles, so a stray .env in web/ can never be served."""

    async def get_response(self, path, scope):
        if any(part.startswith(".") for part in Path(path).parts):
            raise HTTPException(404)
        return await super().get_response(path, scope)


app.mount("/", PublicFiles(directory=WEB), name="web")
