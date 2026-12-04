# Liquidity Lifespan

How long do new Solana pools stay liquid? Built for **Long Tail: A Solana Hackathon** by Coingecko API and Superteam (https://superteam.fun/earn/hackathon/long-tail), track: **Analytics, Data & Media with Coingecko Data**.

## The question

Every day hundreds of new pools appear on Solana. Most die within hours. Liquidity Lifespan measures it with real time-series data instead of anecdotes: we track every new pool from birth, snapshot its liquidity hourly, and answer:

- Survival curves: what fraction of new pools still have meaningful liquidity after 1h / 6h / 24h / 3d / 7d?
- Death definition: liquidity below threshold, or reserve collapse relative to initial liquidity.
- What predicts survival: initial liquidity size, volume in first hour, buy/sell ratio, DEX.
- Aggregate dashboard with the curves, plus per-pool drill-down.

Computed metrics (survival probability, death classification, cohorts) are Liquidity Lifespan's own calculations from raw Coingecko fields - they are not Coingecko fields.

## How it works

1. **Collector** (this repo, `collector/collector.mjs`, zero dependencies, Node >=18): runs hourly via systemd timer.
   - Discovers fresh pools via the Coingecko on-chain API `new_pools` endpoint (pools created in the last 72h).
   - Snapshots every tracked pool hourly via the multi-pool endpoint: reserve USD, volume (1h/6h/24h), buys/sells, FDV, market cap.
   - Appends JSONL snapshots under `data/` (gitignored) plus a `pools.json` registry.
2. **Analysis** (`analysis/`): computes survival curves and cohort stats from the snapshots.
3. **Dashboard** (`dashboard/`): static HTML + charts served for judges.

## How Coingecko API is used

The Coingecko on-chain API is the sole data source. Every number in the dashboard comes from one of these calls:

- `GET /onchain/networks/solana/new_pools?include=base_token,quote_token&page={1,2}` - pool discovery (address, `pool_created_at`, initial `reserve_in_usd`, `fdv_usd`, token ids/symbols).
- `GET /onchain/networks/solana/pools/multi/{addresses}` - hourly snapshots (`reserve_in_usd`, `volume_usd.h1/h6/h24`, `transactions.h24.buys/sells`, `price_change_percentage.h24`, `fdv_usd`, `market_cap_usd`).

Auth: `x-cg-pro-api-key` header. Attribution: market and on-chain data from the [Coingecko API](https://www.coingecko.com/en/api).

## How Solana is used

All data is Solana-specific: pools on the Solana network (`network=solana`), pool addresses are Solana program-derived addresses, wrapped SOL is the dominant quote token (`So11111111111111111111111111111111111111112`). The analysis is calibrated to Solana micro-cap dynamics (rent-exempt minimum liquidity, pump-style launches, Raydium/Orca/Meteora pools).

## Status

- [x] Collector live since 2026-12-04 02:50 UTC, hourly snapshots (build window day 4)
- [x] First full tick: 92 pools discovered + snapshotted
- [x] Survival analysis (`analysis/analyze.mjs`) + cohorts
- [x] Dashboard (`dashboard/index.html` + `analysis/serve.mjs`, port 3001)
- [ ] Demo video

## Setup

```bash
cp env.example .env        # add your Coingecko API key. Never commit .env
node collector/collector.mjs --once   # one tick
node analysis/analyze.mjs             # survival analysis -> data/analysis.json
node analysis/serve.mjs               # dashboard on http://127.0.0.1:3001
# production: install deploy/*.service + deploy/*.timer into /etc/systemd/system
```

Dashboard recomputes the analysis on every request, so it is always current with the latest snapshot.
`LIQUIDITY_THRESHOLD` (default `1000` USD) defines the alive/withered/stillborn split; set it before starting the server to recalibrate.

Data layout under `data/`:

- `pools.json` - registry: pool address -> first_seen, created_at, base/quote tokens, initial reserve/FDV.
- `discoveries.jsonl` - one line per new pool discovered.
- `snapshots.jsonl` - one line per pool per hour with liquidity/volume/trade fields.
