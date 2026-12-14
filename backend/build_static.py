"""Build the static market data file the browser engine prices from.

    python -m backend.build_static [--out web/data/market.json]

Run on a schedule by GitHub Actions; the site on GitHub Pages reads the result. Every
figure comes from the same live sources as the API server (Yahoo Finance screener, prices,
dividends and option chains; ECB and US Treasury curves). Only the pricing moves to the
browser, so a static host is enough.
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import time
from pathlib import Path

from . import market
from .pricing import public_specs
from .universe import UNIVERSE, UNIVERSE_INFO, ensure_universe

log = logging.getLogger("underlying-lab.build")

# Snapshot floor: names below it are never fetched, so the site's size filter starts here.
MIN_CAP_EUR_BN = 5.0
MIN_ADV_EUR_M = 5.0
CURVE_KEYS = ("currency", "tenors", "rates", "as_of", "source")


def _round(obj, nd=6):
    """Shrink the file: floats to 6 significant decimals, recursively."""
    if isinstance(obj, float):
        return None if math.isnan(obj) or math.isinf(obj) else round(obj, nd)
    if isinstance(obj, dict):
        return {k: _round(v, nd) for k, v in obj.items() if not k.startswith("_")}
    if isinstance(obj, list):
        return [_round(v, nd) for v in obj]
    return obj


def _in_scope(u: dict, fx_usd: float) -> bool:
    if u.get("screen_cap") is None:
        return True
    fx = 1.0 if u["currency"] == "EUR" else fx_usd
    return u["screen_cap"] * fx / 1e9 >= MIN_CAP_EUR_BN and (u.get("screen_adv") or 0) * fx / 1e6 >= MIN_ADV_EUR_M


def build(out: Path) -> dict:
    started = time.time()
    ensure_universe()
    curves = {ccy: {k: market.curve_for(ccy)[k] for k in CURVE_KEYS} for ccy in ("EUR", "USD")}
    fx_usd = market.fx_eur_per("USD")
    try:
        premium = market.eurozone_vol_premium()
    except Exception as exc:  # noqa: BLE001
        log.warning("vol premium unavailable: %s", exc)
        premium = None

    scope = [u for u in UNIVERSE if _in_scope(u, fx_usd)]
    log.info("universe %d names, %d above the snapshot floor", len(UNIVERSE), len(scope))
    snaps, errors = market.get_equities([u["ticker"] for u in scope])
    by_ticker = {u["ticker"]: u for u in scope}
    equities = []
    for t, s in snaps.items():
        s = {k: v for k, v in s.items() if not k.startswith("_") and k != "iv_retry"}
        s["us_listing"] = by_ticker.get(t, {}).get("us_listing")
        equities.append(s)
    equities.sort(key=lambda s: -(s.get("market_cap_eur_bn") or 0))

    data = {
        "as_of": market.now_iso(),
        "build_seconds": round(time.time() - started, 1),
        "universe": {"size": len(UNIVERSE), "snapshot": len(equities), "source": UNIVERSE_INFO["source"],
                     "floor": {"min_market_cap_eur_bn": MIN_CAP_EUR_BN, "min_adv_eur_m": MIN_ADV_EUR_M}},
        "fx": {"EUR": 1.0, "USD": fx_usd},
        "curves": curves,
        "vol_premium": premium and {k: premium[k] for k in ("ratio", "implied", "realised", "expiry", "proxy")},
        "products": public_specs(),
        "equities": equities,
        "errors": {t: e for t, e in errors.items()},
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(_round(data), separators=(",", ":")))
    log.info("wrote %s: %d names, %d errors, %.0f kB in %.0fs", out, len(equities), len(errors),
             out.stat().st_size / 1024, time.time() - started)
    return data


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "web" / "data" / "market.json"))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    build(Path(args.out))


if __name__ == "__main__":
    main()
