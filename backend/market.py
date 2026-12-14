"""Live market data: Yahoo Finance (prices, dividends, options), ECB and US Treasury curves.

Everything is cached on disk so a screen does not hammer the providers. Each figure
carries its source and as-of date so the interface can show data quality.
"""
from __future__ import annotations

import csv
import io
import json
import logging
import math
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path

import httpx
import numpy as np
import yfinance as yf

from .universe import UNIVERSE_BY_TICKER

log = logging.getLogger("underlying-lab.market")

CACHE_DIR = Path(__file__).resolve().parent.parent / ".cache"
CACHE_DIR.mkdir(exist_ok=True)
MARKET_TTL = 6 * 3600
CURVE_TTL = 12 * 3600
USER_AGENT = {"User-Agent": "Mozilla/5.0 (Macintosh) underlying-lab/0.2"}

_lock = threading.Lock()
_memory: dict[str, dict] = {}


def _cache_path(key: str) -> Path:
    return CACHE_DIR / f"{key.replace('/', '_').replace('^', '_')}.json"


def _cached(key: str, ttl: int):
    with _lock:
        hit = _memory.get(key)
    if hit and time.time() - hit["_ts"] < ttl:
        return hit
    path = _cache_path(key)
    if path.exists():
        try:
            data = json.loads(path.read_text())
            if time.time() - data["_ts"] < ttl:
                with _lock:
                    _memory[key] = data
                return data
        except (ValueError, KeyError):
            pass
    return None


def _store(key: str, data: dict) -> dict:
    data["_ts"] = time.time()
    with _lock:
        _memory[key] = data
    # Atomic write: concurrent screens can store the same key; readers never see half a file.
    path = _cache_path(key)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_text(json.dumps(data))
    os.replace(tmp, path)
    return data


# --------------------------------------------------------------------------- curves

ECB_TENORS = ["3M", "6M", "1Y", "2Y", "3Y", "4Y", "5Y", "6Y", "7Y", "8Y", "9Y", "10Y"]


def _tenor_years(label: str) -> float:
    return int(label[:-1]) / 12 if label.endswith("M") else float(label[:-1])


def eur_curve() -> dict:
    hit = _cached("curve_EUR", CURVE_TTL)
    if hit:
        return hit
    keys = "+".join(f"SR_{t}" for t in ECB_TENORS)
    url = f"https://data-api.ecb.europa.eu/service/data/YC/B.U2.EUR.4F.G_N_A.SV_C_YM.{keys}"
    resp = httpx.get(url, params={"lastNObservations": 1, "format": "csvdata"}, timeout=20)
    resp.raise_for_status()
    points, as_of = {}, None
    for row in csv.DictReader(io.StringIO(resp.text)):
        tenor = row["DATA_TYPE_FM"].removeprefix("SR_")
        points[_tenor_years(tenor)] = float(row["OBS_VALUE"]) / 100
        as_of = row["TIME_PERIOD"]
    tenors = sorted(points)
    return _store("curve_EUR", {
        "currency": "EUR", "tenors": tenors, "rates": [points[t] for t in tenors], "as_of": as_of,
        "source": "ECB euro area AAA government yield curve (spot, continuous)",
    })


TREASURY_COLUMNS = {"1 Mo": 1 / 12, "3 Mo": 0.25, "6 Mo": 0.5, "1 Yr": 1, "2 Yr": 2, "3 Yr": 3,
                    "5 Yr": 5, "7 Yr": 7, "10 Yr": 10, "20 Yr": 20}


def usd_curve() -> dict:
    hit = _cached("curve_USD", CURVE_TTL)
    if hit:
        return hit
    year = date.today().year
    rows = []
    for y in (year, year - 1):
        url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
               f"daily-treasury-rates.csv/{y}/all")
        resp = httpx.get(url, params={"type": "daily_treasury_yield_curve", "field_tdr_date_value": y},
                         headers=USER_AGENT, timeout=20)
        resp.raise_for_status()
        rows = list(csv.DictReader(io.StringIO(resp.text)))
        if rows:
            break
    latest = rows[0]  # file is sorted newest first
    tenors, rates = [], []
    for col, years in TREASURY_COLUMNS.items():
        value = latest.get(col)
        if value:
            par = float(value) / 100
            tenors.append(years)
            # Par (bond-equivalent, semi-annual) yield converted to a continuous rate.
            rates.append(2 * math.log1p(par / 2))
    as_of = datetime.strptime(latest["Date"], "%m/%d/%Y").date().isoformat()
    return _store("curve_USD", {
        "currency": "USD", "tenors": tenors, "rates": rates, "as_of": as_of,
        "source": "US Treasury par yield curve (CMT), converted to continuous",
    })


def curve_for(currency: str) -> dict:
    return eur_curve() if currency == "EUR" else usd_curve()


def fx_eur_per(currency: str) -> float:
    if currency == "EUR":
        return 1.0
    hit = _cached(f"fx_{currency}", MARKET_TTL)
    if hit:
        return hit["value"]
    price = float(yf.Ticker(f"EUR{currency}=X").fast_info.last_price)
    return _store(f"fx_{currency}", {"value": 1 / price})["value"]


# --------------------------------------------------------------------------- equities

def _bs_price(kind: str, s: float, k: float, t: float, r: float, q: float, vol: float) -> float:
    if vol <= 0 or t <= 0:
        return max(0.0, (s - k) if kind == "call" else (k - s))
    d1 = (math.log(s / k) + (r - q + 0.5 * vol * vol) * t) / (vol * math.sqrt(t))
    d2 = d1 - vol * math.sqrt(t)
    n = lambda x: 0.5 * (1 + math.erf(x / math.sqrt(2)))  # noqa: E731
    if kind == "call":
        return s * math.exp(-q * t) * n(d1) - k * math.exp(-r * t) * n(d2)
    return k * math.exp(-r * t) * n(-d2) - s * math.exp(-q * t) * n(-d1)


def _solve_iv(kind, price, s, k, t, r, q):
    lo, hi = 0.01, 3.0
    if not (_bs_price(kind, s, k, t, r, q, lo) < price < _bs_price(kind, s, k, t, r, q, hi)):
        return None
    for _ in range(60):
        mid = 0.5 * (lo + hi)
        if _bs_price(kind, s, k, t, r, q, mid) > price:
            hi = mid
        else:
            lo = mid
    return 0.5 * (lo + hi)


def _implied_vol(tk: yf.Ticker, spot: float, price_date: date, q: float, curve: dict,
                 closes=None) -> dict | None:
    """ATM implied vol and 90% put skew, solved from listed option prices.

    Yahoo's own implied-vol field is unreliable outside trading hours, so the vol is backed
    out with Black-Scholes from the bid/ask mid or, failing that, from a recent last trade.
    A last trade is inverted against the underlying's close on the day it printed (from
    `closes`, a date-indexed series), so a quote a few days old still gives a sound vol.
    Expiries between 4 months and 2 years are tried, closest to one year first.
    """
    try:
        expiries = tk.options
    except Exception as exc:  # noqa: BLE001 - Yahoo raises a variety of errors
        if "RateLimit" in type(exc).__name__:
            raise
        return None
    if not expiries:
        return None
    dated = sorted((abs((date.fromisoformat(e) - price_date).days - 365), e) for e in expiries
                   if 120 <= (date.fromisoformat(e) - price_date).days <= 760)
    close_by_day = {}
    if closes is not None:
        close_by_day = {d.date(): float(v) for d, v in closes.items()}

    for _, expiry in dated[:4]:
        t = (date.fromisoformat(expiry) - price_date).days / 365
        r = float(np.interp(t, curve["tenors"], curve["rates"]))
        chain = tk.option_chain(expiry)
        stale = 0

        def quotes(frame, kind):
            nonlocal stale
            out = []
            for row in frame.itertuples():
                bid, ask = (row.bid or 0), (row.ask or 0)
                ref, tt = spot, t
                if bid > 0 and ask > 0:
                    px = 0.5 * (bid + ask)
                else:
                    traded = getattr(row, "lastTradeDate", None)
                    if traded is None:
                        continue
                    day = traded.date()
                    age = (price_date - day).days
                    if age > 10:
                        continue
                    if age > 0:
                        if day not in close_by_day:
                            continue
                        ref = close_by_day[day]
                        tt = t + age / 365
                        stale += 1
                    px = row.lastPrice
                vol = _solve_iv(kind, px, ref, row.strike, tt, r, q)
                if vol:
                    out.append((row.strike / ref, vol))
            return out

        calls = quotes(chain.calls[(chain.calls.strike >= spot * 0.95) & (chain.calls.strike <= spot * 1.10)], "call")
        puts = quotes(chain.puts[(chain.puts.strike >= spot * 0.85) & (chain.puts.strike <= spot * 1.05)], "put")
        # Out-of-the-money side only near the money: calls above, puts below.
        atm_points = [v for m, v in calls if 1.0 <= m <= 1.075] + [v for m, v in puts if 0.925 <= m <= 1.0]
        if len(atm_points) < 2:
            continue
        atm = float(np.median(atm_points))
        wing = [v for m, v in puts if 0.87 <= m <= 0.93]
        skew = float(np.median(wing)) - atm if wing else None
        open_interest = int(chain.calls.openInterest.fillna(0).sum() + chain.puts.openInterest.fillna(0).sum())
        return {"atm": atm, "skew_90": skew, "expiry": expiry, "open_interest": open_interest,
                "points": len(atm_points), "stale_points": stale, "via": "listed"}
    return None


def _realised(prices: np.ndarray, days: int = 252) -> float:
    ret = np.diff(np.log(prices))[-days:]
    return float(np.std(ret, ddof=1) * math.sqrt(252))


def _listing_implied(symbol: str) -> dict | None:
    """Implied vol and 1y realised vol of a USD listing, from its own option chain."""
    tk = yf.Ticker(symbol)
    hist = tk.history(period="1y", auto_adjust=False, actions=True)
    close = hist["Close"].dropna()
    if len(close) < 200:
        return None
    spot = float(close.iloc[-1])
    divs = float(hist["Dividends"].fillna(0).sum()) if "Dividends" in hist else 0.0
    q = min(divs / spot, 0.12)
    iv = _implied_vol(tk, spot, close.index[-1].date(), q, usd_curve(), close)
    if not iv:
        return None
    iv["listing_realised"] = _realised(close.values)
    return iv


def _adr_implied(symbol: str, local_realised: float) -> dict | None:
    """Euro area name priced off its US listing's options.

    The US line's implied vol carries EUR/USD and timing noise, so it is rescaled by the
    ratio of the two listings' realised vols: sigma = IV_us * RV_local / RV_us.
    """
    iv = _listing_implied(symbol)
    if not iv:
        return None
    ratio = local_realised / iv["listing_realised"]
    iv.update({"raw_atm": iv["atm"], "atm": iv["atm"] * ratio, "scale": ratio, "via": "adr", "listing": symbol})
    return iv


def eurozone_vol_premium() -> dict | None:
    """Implied/realised ratio of the Euro Stoxx 50, from options on the FEZ ETF.

    Both legs are measured on the same USD line, so the currency component largely cancels.
    Used to lift a realised vol to an implied-equivalent level when a name has no options.
    """
    hit = _cached("vrp_EUR", MARKET_TTL)
    if hit:
        return hit
    iv = _listing_implied("FEZ")
    if not iv:
        return None
    ratio = float(np.clip(iv["atm"] / iv["listing_realised"], 0.7, 1.8))
    return _store("vrp_EUR", {"ratio": ratio, "implied": iv["atm"], "realised": iv["listing_realised"],
                              "expiry": iv["expiry"], "proxy": "FEZ (SPDR Euro Stoxx 50 ETF) options"})


_options_gate = threading.Semaphore(3)  # gentle on Yahoo: option chains are the costly calls
_options_cooldown = [0.0]  # epoch seconds until which option chains are not requested


def _regular_dividend(frame, last) -> float:
    """Trailing 12-month regular dividend per share.

    Two corrections to the plain trailing sum: special dividends (a payment above 2.5x the
    two-year median) are not repeated, so they are dropped; and when an annual payer's date
    drifts earlier, two yearly payments can land in one window, so the older is dropped."""
    if "Dividends" not in frame:
        return 0.0
    divs = frame["Dividends"].fillna(0)
    pays = divs[(divs > 0) & (divs.index >= last - np.timedelta64(730, "D"))]
    if len(pays) >= 3:
        pays = pays[pays <= 2.5 * float(np.median(pays.values))]
    window = pays[pays.index >= last - np.timedelta64(365, "D")]
    if len(window) >= 2 and (window.index[-1] - window.index[0]).days >= 330:
        window = window.iloc[1:]
    return float(window.sum())


def _equity_snapshot(ticker: str, frame) -> dict:
    meta = UNIVERSE_BY_TICKER.get(ticker, {})
    tk = yf.Ticker(ticker)
    fast = tk.fast_info
    currency = meta.get("currency") or fast.currency
    close = frame["Close"].dropna()
    adj = frame["Adj Close"].dropna() if "Adj Close" in frame else close
    volume = frame["Volume"].reindex(close.index).fillna(0)
    if len(close) < 130:
        raise ValueError(f"{ticker}: not enough price history ({len(close)} days)")

    spot = float(close.iloc[-1])
    last_date = close.index[-1].date()
    log_ret = np.diff(np.log(adj.values))
    vol_1y = float(np.std(log_ret[-252:], ddof=1) * math.sqrt(252))
    vol_3m = float(np.std(log_ret[-63:], ddof=1) * math.sqrt(252))
    window = adj.values[-252:]
    drawdown = float(np.min(window / np.maximum.accumulate(window)) - 1)
    ret_1y = float(adj.values[-1] / adj.values[-252] - 1) if len(adj) >= 252 else None

    div_yield = min(_regular_dividend(frame, close.index[-1]) / spot, 0.12) if spot > 0 else 0.0

    fx = fx_eur_per(currency) if currency in ("EUR", "USD") else None
    adv_local = float(np.mean((close.values[-63:] * volume.values[-63:])))
    try:
        cap_local = meta.get("screen_cap") or (float(fast.market_cap) if fast.market_cap else None)
    except Exception:  # noqa: BLE001
        cap_local = None

    iv = None
    if time.time() >= _options_cooldown[0]:
        try:
            with _options_gate:
                if currency == "USD":
                    iv = _implied_vol(tk, spot, last_date, div_yield, usd_curve(), close)
                elif meta.get("us_listing"):
                    iv = _adr_implied(meta["us_listing"], vol_1y)
        except Exception as exc:  # noqa: BLE001
            if "RateLimit" in type(exc).__name__:
                _options_cooldown[0] = time.time() + 600
                log.warning("Yahoo rate limit on option chains: pausing option reads for 10 minutes")
            else:
                log.info("%s: implied vol unavailable (%s)", ticker, exc)

    iv_retry = iv is None and (currency == "USD" or bool(meta.get("us_listing")))

    # Normalised weekly closes for the 1y sparkline.
    spark = adj.values[-252::5]
    spark = (spark / spark[0]).round(4).tolist()

    return {
        "ticker": ticker,
        "name": meta.get("name") or ticker,
        "sector": meta.get("sector") or "Other",
        "country": meta.get("country") or "",
        "region": meta.get("region") or ("United States" if currency == "USD" else "Eurozone"),
        "currency": currency,
        "iv_retry": iv_retry,
        "spot": spot,
        "price_date": last_date.isoformat(),
        "history_days": int(len(close)),
        "vol_1y": vol_1y,
        "vol_3m": vol_3m,
        "max_drawdown_1y": drawdown,
        "return_1y": ret_1y,
        "dividend_yield": div_yield,
        "adv_eur_m": adv_local * fx / 1e6 if fx else None,
        "market_cap_eur_bn": cap_local * fx / 1e9 if (cap_local and fx) else None,
        "implied": iv,
        "spark": spark,
        "source": "Yahoo Finance",
    }


def _download(tickers: list[str]) -> dict:
    data = yf.download(tickers, period="2y", interval="1d", auto_adjust=False, actions=True,
                       group_by="ticker", threads=True, progress=False)
    frames = {}
    for t in tickers:
        try:
            frame = data[t] if len(tickers) > 1 else data
            if frame["Close"].dropna().shape[0]:
                frames[t] = frame
        except KeyError:
            continue
    return frames


_failed: dict[str, tuple[float, str]] = {}
FAIL_TTL = 1800  # do not ask Yahoo again for a ticker that just failed
IV_RETRY_TTL = 3600


def get_equities(tickers: list[str]) -> tuple[dict, dict]:
    """Return ({ticker: snapshot}, {ticker: error}). Uses the disk cache where fresh."""
    results, errors, missing = {}, {}, []
    now = time.time()
    for t in tickers:
        hit = _cached(f"eq_{t}", MARKET_TTL)
        if hit and hit.get("iv_retry") and now - hit["_ts"] > IV_RETRY_TTL:
            hit = None  # an option market was expected but not read (often a rate limit): try again
        if hit:
            results[t] = hit
        elif t in _failed and now - _failed[t][0] < FAIL_TTL:
            errors[t] = _failed[t][1]
        else:
            missing.append(t)
    if missing:
        log.info("fetching %d tickers from Yahoo Finance", len(missing))
        frames = _download(missing)
        for t in missing:
            if t not in frames:
                errors[t] = "No price history returned by Yahoo Finance"

        def work(t):
            try:
                return t, _store(f"eq_{t}", _equity_snapshot(t, frames[t])), None
            except Exception as exc:  # noqa: BLE001
                return t, None, str(exc)

        with ThreadPoolExecutor(max_workers=8) as pool:
            for t, snap, err in pool.map(work, [t for t in missing if t in frames]):
                if snap:
                    results[t] = snap
                else:
                    errors[t] = err
        for t in missing:
            if t in errors:
                _failed[t] = (time.time(), errors[t])
    return results, errors


def lookup_ticker(ticker: str) -> dict:
    """Validate a user-supplied ticker; only EUR and USD listings can be priced."""
    tk = yf.Ticker(ticker)
    try:
        currency = tk.fast_info.currency
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"{ticker} was not found on Yahoo Finance") from exc
    if currency not in ("EUR", "USD"):
        raise ValueError(f"{ticker} trades in {currency}. Only EUR and USD listings can be priced for now.")
    name = ticker
    try:
        info = tk.get_info()
        name = info.get("shortName") or info.get("longName") or ticker
        sector = info.get("sector") or "Other"
        country = info.get("country") or ""
    except Exception:  # noqa: BLE001
        sector, country = "Other", ""
    meta = {"ticker": ticker, "name": name, "sector": sector, "country": country,
            "region": "United States" if currency == "USD" else "Eurozone", "currency": currency,
            "custom": True}
    UNIVERSE_BY_TICKER[ticker] = meta
    return meta


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")
