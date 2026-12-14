"""Screenable universe: Euro Stoxx 50-style eurozone large caps and US mega caps.

Only EUR and USD listings are included so every underlying can be priced against
a free, official risk-free curve in its own currency (ECB AAA curve, US Treasury).
Names and sectors are static reference data; every market input is fetched live.
"""

EUROZONE = [
    ("ADS.DE", "adidas", "Consumer discretionary", "Germany"),
    ("ADYEN.AS", "Adyen", "Financials", "Netherlands"),
    ("AD.AS", "Ahold Delhaize", "Consumer staples", "Netherlands"),
    ("AI.PA", "Air Liquide", "Materials", "France"),
    ("AIR.PA", "Airbus", "Industrials", "France"),
    ("ALV.DE", "Allianz", "Financials", "Germany"),
    ("ABI.BR", "AB InBev", "Consumer staples", "Belgium"),
    ("ARGX.BR", "argenx", "Healthcare", "Belgium"),
    ("ASML.AS", "ASML Holding", "Technology", "Netherlands"),
    ("CS.PA", "AXA", "Financials", "France"),
    ("BAS.DE", "BASF", "Materials", "Germany"),
    ("BAYN.DE", "Bayer", "Healthcare", "Germany"),
    ("BBVA.MC", "BBVA", "Financials", "Spain"),
    ("SAN.MC", "Banco Santander", "Financials", "Spain"),
    ("BMW.DE", "BMW", "Consumer discretionary", "Germany"),
    ("BNP.PA", "BNP Paribas", "Financials", "France"),
    ("BN.PA", "Danone", "Consumer staples", "France"),
    ("DB1.DE", "Deutsche Börse", "Financials", "Germany"),
    ("DBK.DE", "Deutsche Bank", "Financials", "Germany"),
    ("DHL.DE", "DHL Group", "Industrials", "Germany"),
    ("DTE.DE", "Deutsche Telekom", "Communication", "Germany"),
    ("ENEL.MI", "Enel", "Utilities", "Italy"),
    ("ENGI.PA", "Engie", "Utilities", "France"),
    ("ENI.MI", "Eni", "Energy", "Italy"),
    ("EL.PA", "EssilorLuxottica", "Healthcare", "France"),
    ("RACE.MI", "Ferrari", "Consumer discretionary", "Italy"),
    ("IBE.MC", "Iberdrola", "Utilities", "Spain"),
    ("ITX.MC", "Inditex", "Consumer discretionary", "Spain"),
    ("IFX.DE", "Infineon", "Technology", "Germany"),
    ("INGA.AS", "ING Groep", "Financials", "Netherlands"),
    ("ISP.MI", "Intesa Sanpaolo", "Financials", "Italy"),
    ("KER.PA", "Kering", "Consumer discretionary", "France"),
    ("OR.PA", "L'Oréal", "Consumer staples", "France"),
    ("MC.PA", "LVMH", "Consumer discretionary", "France"),
    ("MBG.DE", "Mercedes-Benz", "Consumer discretionary", "Germany"),
    ("MUV2.DE", "Munich Re", "Financials", "Germany"),
    ("NOKIA.HE", "Nokia", "Technology", "Finland"),
    ("ORA.PA", "Orange", "Communication", "France"),
    ("PRX.AS", "Prosus", "Technology", "Netherlands"),
    ("RHM.DE", "Rheinmetall", "Industrials", "Germany"),
    ("RMS.PA", "Hermès", "Consumer discretionary", "France"),
    ("SAF.PA", "Safran", "Industrials", "France"),
    ("SAN.PA", "Sanofi", "Healthcare", "France"),
    ("SAP.DE", "SAP", "Technology", "Germany"),
    ("SU.PA", "Schneider Electric", "Industrials", "France"),
    ("SIE.DE", "Siemens", "Industrials", "Germany"),
    ("ENR.DE", "Siemens Energy", "Industrials", "Germany"),
    ("STLAM.MI", "Stellantis", "Consumer discretionary", "Italy"),
    ("STMPA.PA", "STMicroelectronics", "Technology", "France"),
    ("TTE.PA", "TotalEnergies", "Energy", "France"),
    ("UCG.MI", "UniCredit", "Financials", "Italy"),
    ("DG.PA", "Vinci", "Industrials", "France"),
    ("VOW3.DE", "Volkswagen", "Consumer discretionary", "Germany"),
    ("VNA.DE", "Vonovia", "Real estate", "Germany"),
]

UNITED_STATES = [
    ("AAPL", "Apple", "Technology"),
    ("MSFT", "Microsoft", "Technology"),
    ("NVDA", "NVIDIA", "Technology"),
    ("AMZN", "Amazon", "Consumer discretionary"),
    ("GOOGL", "Alphabet", "Communication"),
    ("META", "Meta Platforms", "Communication"),
    ("TSLA", "Tesla", "Consumer discretionary"),
    ("AVGO", "Broadcom", "Technology"),
    ("AMD", "AMD", "Technology"),
    ("ORCL", "Oracle", "Technology"),
    ("CRM", "Salesforce", "Technology"),
    ("ADBE", "Adobe", "Technology"),
    ("NFLX", "Netflix", "Communication"),
    ("JPM", "JPMorgan Chase", "Financials"),
    ("BAC", "Bank of America", "Financials"),
    ("V", "Visa", "Financials"),
    ("MA", "Mastercard", "Financials"),
    ("UNH", "UnitedHealth", "Healthcare"),
    ("LLY", "Eli Lilly", "Healthcare"),
    ("JNJ", "Johnson & Johnson", "Healthcare"),
    ("MRK", "Merck & Co.", "Healthcare"),
    ("ABBV", "AbbVie", "Healthcare"),
    ("XOM", "Exxon Mobil", "Energy"),
    ("CVX", "Chevron", "Energy"),
    ("PG", "Procter & Gamble", "Consumer staples"),
    ("KO", "Coca-Cola", "Consumer staples"),
    ("PEP", "PepsiCo", "Consumer staples"),
    ("COST", "Costco", "Consumer staples"),
    ("WMT", "Walmart", "Consumer staples"),
    ("HD", "Home Depot", "Consumer discretionary"),
    ("DIS", "Walt Disney", "Communication"),
]


# US listings (ADRs or primary US lines) whose listed options give a market implied vol
# for a euro area name. Verified on Yahoo Finance to carry option chains.
US_LISTINGS = {
    "ASML.AS": "ASML", "SAP.DE": "SAP", "TTE.PA": "TTE", "SAN.PA": "SNY", "BBVA.MC": "BBVA",
    "SAN.MC": "SAN", "INGA.AS": "ING", "STLAM.MI": "STLA", "NOKIA.HE": "NOK", "ARGX.BR": "ARGX",
    "ABI.BR": "BUD", "DBK.DE": "DB", "RACE.MI": "RACE", "ENI.MI": "E",
}


def build_universe():
    items = []
    for ticker, name, sector, country in EUROZONE:
        items.append({"ticker": ticker, "name": name, "sector": sector, "country": country,
                      "region": "Eurozone", "currency": "EUR",
                      "us_listing": US_LISTINGS.get(ticker)})
    for ticker, name, sector in UNITED_STATES:
        items.append({"ticker": ticker, "name": name, "sector": sector, "country": "United States",
                      "region": "United States", "currency": "USD"})
    return items


UNIVERSE = build_universe()
UNIVERSE_BY_TICKER = {item["ticker"]: item for item in UNIVERSE}


# --------------------------------------------------------------------------- dynamic universe
# Built from the Yahoo Finance equity screener: every primary listing above a size floor in
# the United States and the euro area, sector by sector. Cached for a day.

import json as _json
import logging as _logging
import re as _re
import threading as _threading
import time as _time
from concurrent.futures import ThreadPoolExecutor as _Pool
from pathlib import Path as _Path

_log = _logging.getLogger("underlying-lab.universe")
_CACHE = _Path(__file__).resolve().parent.parent / ".cache" / "universe_v2.json"
_TTL = 24 * 3600
_lock = _threading.Lock()
UNIVERSE_INFO = {"source": "static list", "built": None}

US_EXCHANGES = ["NYQ", "NMS", "NGM", "NCM", "ASE", "BTS"]
EURO_MARKETS = {  # region code -> (country, primary exchanges)
    "fr": ("France", ["PAR"]), "nl": ("Netherlands", ["AMS"]), "de": ("Germany", ["GER"]),
    "it": ("Italy", ["MIL"]), "es": ("Spain", ["MCE"]), "be": ("Belgium", ["BRU"]),
    "fi": ("Finland", ["HEL"]), "ie": ("Ireland", ["ISE"]), "at": ("Austria", ["VIE"]),
    "pt": ("Portugal", ["LIS"]),
}
SECTORS = ["Basic Materials", "Communication Services", "Consumer Cyclical", "Consumer Defensive", "Energy",
           "Financial Services", "Healthcare", "Industrials", "Real Estate", "Technology", "Utilities"]
SECTOR_LABEL = {"Basic Materials": "Materials", "Communication Services": "Communication",
                "Consumer Cyclical": "Consumer discretionary", "Consumer Defensive": "Consumer staples",
                "Financial Services": "Financials", "Real Estate": "Real estate"}
MIN_CAP = 2e9
_NOT_ADR = {"ITP.PA"}  # name matches a different (parent) company in the US  # local currency, roughly USD/EUR 2bn
_STOP = {"inc", "corp", "corporation", "co", "company", "ag", "se", "sa", "nv", "plc", "ltd", "limited", "spa",
         "holding", "holdings", "group", "the", "class", "adr", "ads", "ord", "shares", "sponsored", "kgaa",
         "oyj", "asa", "ab", "lp", "llc", "de", "cv", "bv", "and", "n", "v", "s", "a", "p", "b"}


def _norm(name: str) -> str:
    words = _re.sub(r"[^a-z0-9 ]", " ", (name or "").lower()).split()
    return " ".join(w for w in words if w not in _STOP)


def _clean_name(name: str) -> str:
    name = _re.sub(r"\s{2,}\S?$", "", name.strip())
    if name.isupper() and len(name) > 4:
        name = " ".join(w if len(w) <= 3 else w.capitalize() for w in name.split())
    return name


def _screen_all(region: str, exchanges: list[str], sector: str) -> list[dict]:
    import yfinance as yf
    from yfinance import EquityQuery as Q
    query = Q("and", [Q("eq", ["region", region]), Q("is-in", ["exchange", *exchanges]),
                      Q("eq", ["sector", sector]), Q("gt", ["intradaymarketcap", MIN_CAP])])
    out, offset = [], 0
    while True:
        res = yf.screen(query, offset=offset, size=250, sortField="intradaymarketcap", sortAsc=False)
        quotes = res.get("quotes", [])
        out += [dict(q, _sector=sector) for q in quotes if q.get("quoteType") == "EQUITY"]
        offset += len(quotes)
        if not quotes or offset >= res.get("total", 0):
            return out


def _build() -> list[dict]:
    jobs = [("us", US_EXCHANGES, s, "United States") for s in SECTORS]
    jobs += [(r, ex, s, country) for r, (country, ex) in EURO_MARKETS.items() for s in SECTORS]
    with _Pool(max_workers=8) as pool:
        batches = list(pool.map(lambda j: (j, _screen_all(j[0], j[1], j[2])), jobs))

    rows = []
    for (region, _, sector, country), quotes in batches:
        for q in quotes:
            currency = q.get("currency")
            if currency not in ("USD", "EUR"):
                continue
            price = q.get("regularMarketPrice") or 0
            rows.append({
                "ticker": q["symbol"], "name": _clean_name(q.get("longName") or q.get("shortName") or q["symbol"]),
                "long_name": q.get("longName") or q.get("shortName") or "", "sector": SECTOR_LABEL.get(sector, sector), "country": country,
                "region": "United States" if region == "us" else "Eurozone", "currency": currency,
                "exchange": q.get("exchange"), "financial_currency": q.get("financialCurrency"),
                "screen_cap": q.get("marketCap"), "screen_adv": price * (q.get("averageDailyVolume3Month") or 0),
            })

    us_by_name = {}
    for r in rows:
        key = _norm(r["long_name"])
        if r["region"] == "United States" and len(key) >= 4:
            us_by_name.setdefault(key, r)

    # Euro area lines: drop foreign companies whose euro line is a side listing (Latibex, Xetra
    # copies of US or UK names, Paris lines of US companies): a thin euro line next to a US home line.
    static_euro = {t for t, *_ in EUROZONE}
    euro = []
    for r in rows:
        if r["region"] != "Eurozone":
            continue
        t = r["ticker"]
        if t in static_euro or t in _NOT_ADR:
            euro.append(r)
            continue
        if r["exchange"] == "MCE" and t.startswith("X"):
            continue
        us = us_by_name.get(_norm(r["long_name"]))
        side_line = us is not None and (r["screen_adv"] or 0) < 0.25 * (us["screen_adv"] or 0)
        foreign_books = r["financial_currency"] not in (None, "EUR") and (r["screen_adv"] or 0) < 5e6
        xetra_copy = t[0].isdigit() and (r["screen_adv"] or 0) < 5e6
        if side_line or foreign_books or xetra_copy:
            continue
        euro.append(r)

    # One line per company; a euro company's US line becomes its implied-vol source, not a duplicate.
    best: dict[str, dict] = {}
    for r in euro:
        key = _norm(r["long_name"])
        if key not in best or (r["screen_adv"] or 0) > (best[key]["screen_adv"] or 0):
            best[key] = r
    for key, r in best.items():
        us = us_by_name.get(key) if r["ticker"] not in _NOT_ADR else None
        if us:
            r["us_listing"] = us["ticker"]
            us["_adr_of"] = r["ticker"]
    us_rows, seen = [], set()
    for r in rows:
        if r["region"] == "United States" and "_adr_of" not in r and r["ticker"] not in seen:
            seen.add(r["ticker"])
            us_rows.append(r)
    static_names = {t: n for t, n, *_ in EUROZONE} | {t: n for t, n, *_ in UNITED_STATES}
    for r in best.values():  # manual overrides verified earlier
        r["us_listing"] = US_LISTINGS.get(r["ticker"], r.get("us_listing"))
    for r in list(best.values()) + us_rows:
        r["name"] = static_names.get(r["ticker"], r["name"])
    out = list(best.values()) + us_rows
    for r in out:
        r.pop("long_name", None)
        r.pop("_adr_of", None)
    return out


def ensure_universe(force: bool = False) -> list[dict]:
    """Load the screener universe (cached a day) into UNIVERSE in place; static list on failure."""
    built = UNIVERSE_INFO.get("built")
    if not force and built and _time.time() - built < _TTL:
        return UNIVERSE
    with _lock:
        built = UNIVERSE_INFO.get("built")
        if not force and built and _time.time() - built < _TTL:
            return UNIVERSE
        if not force and _CACHE.exists():
            try:
                data = _json.loads(_CACHE.read_text())
                if _time.time() - data["ts"] < _TTL and data["items"]:
                    _install(data["items"], data["ts"])
                    return UNIVERSE
            except (ValueError, KeyError):
                pass
        try:
            started = _time.time()
            items = _build()
            tmp = _CACHE.with_suffix(".tmp")
            tmp.write_text(_json.dumps({"ts": _time.time(), "items": items}))
            tmp.replace(_CACHE)
            _log.info("screener universe: %d names in %.1fs", len(items), _time.time() - started)
            _install(items, _time.time())
        except Exception as exc:  # noqa: BLE001
            _log.warning("screener universe unavailable, using the static list: %s", exc)
            UNIVERSE_INFO["built"] = _time.time() - _TTL + 900  # retry in 15 minutes
    return UNIVERSE


def _install(items: list[dict], ts: float) -> None:
    custom = {t: m for t, m in UNIVERSE_BY_TICKER.items() if m.get("custom")}
    UNIVERSE[:] = items
    UNIVERSE_BY_TICKER.clear()
    UNIVERSE_BY_TICKER.update({i["ticker"]: i for i in items})
    UNIVERSE_BY_TICKER.update(custom)
    UNIVERSE_INFO.update({"source": "Yahoo Finance screener", "built": ts})
