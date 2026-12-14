# Underlying Lab

Reverse pricing for single-underlying structured products. Fix every term of a product but
one, set a target for that one, and the engine solves it on every eligible stock using live
market data, then ranks how close each stock gets to the target.

| Product | Terms the engine can solve for |
|---|---|
| Athena autocall | coupon, protection barrier |
| Phoenix autocall (memory optional) | coupon, coupon barrier, protection barrier |
| Barrier reverse convertible | coupon, knock-in barrier |
| Participation note (floor, leverage, cap) | participation, capital protection, cap |
| Twin Win | upside participation, downside participation, knock-out barrier, upside cap |

**Live site:** https://redasalhi.github.io/underlying-lab/

## How it is deployed (free)

| Part | Where | What it does |
|---|---|---|
| Market data | GitHub Actions, every 6 h on weekdays | `python -m backend.build_static` fetches the universe, prices, dividends, option chains and curves, and writes `web/data/market.json` |
| Site and pricing engine | GitHub Pages | Static page. The Monte Carlo engine (`web/engine.js`, a port of `backend/pricing.py`) runs in the browser across Web Workers |
| Edge service | Cloudflare Worker, free plan (`edge/`) | `POST /explain` calls Groq with the key kept as a Worker secret. `GET /chart` proxies Yahoo history for tickers added by hand |

The browser never calls Yahoo or Groq directly. `web/local-api.js` answers the same
endpoints as the FastAPI server, so `web/app.js` runs unchanged against either.

Deploy the Worker:

```bash
cd edge
npx wrangler deploy
npx wrangler secret put GROQ_API_KEY
```

If you change the assistant prompt, regenerate the Worker's copy with
`python -m backend.export_prompt`.

## Run it locally

Static mode, the same setup as the live site:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m backend.build_static        # writes web/data/market.json
.venv/bin/python -m http.server 8790 -d web     # open http://127.0.0.1:8790
```

To run against the API server instead, set `mode: "server"` in `web/config.js`, copy
`.env.example` to `.env`, add `GROQ_API_KEY`, then run
`.venv/bin/uvicorn backend.main:app --port 8765`.

## Universe

Every primary listing above about 2bn of market cap in the United States (NYSE, Nasdaq,
NYSE American, Cboe) and in the euro area (Paris, Amsterdam, Xetra, Milan, Madrid,
Brussels, Helsinki, Dublin, Vienna, Lisbon): about 2,460 names. They are queried sector by
sector through `yf.screen`. Foreign side listings are removed: Latibex lines, and Xetra or
Vienna copies of companies whose home listing is in the US. When a euro area company also
has a US listing, that listing becomes its source of implied volatility instead of being a
second entry.

Only EUR and USD listings are included, because the discount curves cover those two
currencies. A screen first filters on the screener's own size and liquidity figures, so
price history is fetched only for names that can pass the filters.

## Data sources (all live, all free)

| Input | Source |
|---|---|
| Universe, sector, size, liquidity | Yahoo Finance equity screener |
| Spot, 2y daily history, dividends, volume | Yahoo Finance (`yfinance`) |
| Implied volatility | Black-Scholes inversion on Yahoo option prices, expiry near 1y |
| EUR discount curve | ECB euro area AAA government spot curve (data-api.ecb.europa.eu) |
| USD discount curve | US Treasury par yield curve (home.treasury.gov) |
| Explanations | Groq API, constrained to the engine's JSON output |

The volatility used for each name is the first one available in this order:

1. `IV`: the stock's own listed options.
2. `ADR`: implied vol of its US listing, rescaled by the ratio of local to US realised vol.
3. `IVx`: 1y realised vol × the Euro Stoxx 50 implied/realised ratio, taken from FEZ options.
4. `HV`: 1y realised vol.

The dividend yield is the trailing 12-month sum of regular dividends. Special dividends
(more than 2.5× the two-year median payment) are excluded. When an annual payer's date
drifts and two annual payments land in the same 12-month window, only one is counted.

Yahoo rate-limits bursts. After a 429 on option chains, the server stops reading options
for 10 minutes, and a name that should have an implied vol but was saved without one is
refreshed after 1 hour instead of 6.

## Engine

`backend/pricing.py` uses GBM with flat volatility on the live forward curve, with the
dividend yield above. It runs 20,000 antithetic paths and uses the same random shocks for
every underlying. Terms that enter the payoff linearly (coupon, participation) are solved
exactly, from PV(x) = A + x·B. Barriers, protection and caps are solved with Illinois
regula falsi on the same paths. Continuous barriers are simulated on weekly steps with the
Broadie-Glasserman-Kou correction. Each candidate reports:

- outcome probabilities
- P(loss) and loss given loss
- expected life
- the solved term's sensitivity to +1 vol point
- the Monte Carlo error

Pricing runs in a process pool.

The detail panel explains each result in two ways:

- **Budget:** interest earned on the 100 until redemption, plus the value of the option sold,
  minus fees, equals what is paid back as coupons or gains. All figures are in present value
  and the identity holds exactly.
- **Drivers:** `POST /api/drivers` re-solves the term with volatility +1 pt, dividend
  +0.5 pt, rates +25 bp and fees +0.5 pt, one input at a time, on the same paths.

## Limits

- The model has no smile or term structure (flat volatility), and a 1y implied vol is used for longer products.
- There is no repo, and no dividend term structure.
- Only EUR and USD listings are covered.
- High-yield names (mortgage REITs, BDCs) rank well because their dividends fund the
  product. Filter them out with the sector or volatility filters if needed.

The results are indicative fair values for comparing underlyings, not quotes.

The previous static prototype is kept in `archive/prototype-v0.1/`.
