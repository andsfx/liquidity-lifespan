# Liquidity Lifespan

Liquidity Lifespan shows how liquidity is observed to change in sampled new Solana pools, with age-bucket occupancy, threshold crossings, descriptive cohorts and explicit missing data.

Built for [Long Tail: A Solana Hackathon](https://superteam.fun/earn/hackathon/long-tail), **Analytics, Data & Media with CoinGecko Data**. Despite the project name, the release measures observed liquidity; **it does not estimate pool lifespan or survival probability**.

[Public repository](https://github.com/andsfx/liquidity-lifespan) · [Live preview](https://leasing-pumps-memo-certain.trycloudflare.com/lifespan/) · [Watch demo (2m 29.9s)](https://leasing-pumps-memo-certain.trycloudflare.com/longtail-media/lifespan-demo.mp4) · [Submission answers](docs/SUBMISSION.md)

The preview and browser playback use a temporary Cloudflare quick tunnel. Its origin can change after a restart; retain the trailing `/lifespan/` path for the app. The recorded demo also has a [GitHub MP4 download](https://github.com/andsfx/liquidity-lifespan/raw/refs/heads/main/docs/demo.mp4).

## What the dashboard measures

The collector samples the first two pages of CoinGecko's Solana `new_pools` endpoint and revisits the addresses it discovers. This is not a census of every new pool and observation does not necessarily start at creation. The dashboard reports:

- Latest observed liquidity classifications, with unknown values counted explicitly.
- Pool counts and reserves observed per UTC hour; new counts use first unique discovery events.
- **Liquidity occupancy by pool age**: each pool's last snapshot within `[0,1)`, `[1,3)`, `[3,6)`, `[6,12)`, `[12,24)`, `[24,72)`, `[72,168)`, and `[168,∞)` hours since reported creation. Numerator: known reserves at or above the threshold. Denominator: known reserves in that bucket. Unknown and total observed counts are separate; empty buckets show `null`, not zero.
- First observed drops below threshold, their observation intervals, recovery counts and per-pool chronological maximum drawdown.
- Descriptive first-observed-liquidity cohorts split at the median, with known/unknown denominators. These are not validated predictors.

**No survival probability is estimated.** Birth-to-failure estimation would require accounting for delayed entry, interval-observed threshold crossings, right censoring and potentially informative API missingness. Recovery is possible, so “below threshold” is not permanent death. No claims about most pools dying within hours, or 3-day/7-day survival rates, are supported by the short collection window. Older age buckets are supported only when actual observations enter them.

### Definitions (default threshold: USD 1,000)

Internal API status names are retained for compatibility; the UI uses descriptive labels:

| API status | UI label | Rule |
|---|---|---|
| `alive` | Above threshold | Last snapshot has a usable reserve at or above threshold. |
| `withered` | Below after liquid | Last reserve is below threshold after at least one observed reserve at or above it. |
| `stillborn` | Only observed below | Last reserve is below threshold and no usable observation was above it. Earlier history remains unknown. |
| `unknown` | Unknown | Latest snapshot reserve is missing/invalid, or the discovered pool has no snapshot. Older known quotes do not replace a missing latest quote. |

The first three percentages divide by pools with known last reserves; `unknown_pct` divides by **all** pools. A zero reserve is known and distinct from missing. Empty/all-unknown reserve sums are `null`. First-drop elapsed hours run from first observed liquid quote to first observed below-threshold quote; the actual crossing lies between the last known above quote and that below quote, even across collection gaps. It is not the pool's lifespan or a population median survival time.

Cohort membership uses each pool's **first snapshot reserve** when known, split at the sample median; a later known reserve does not replace a missing first snapshot. Above-threshold cohort percentages use known latest reserves within each group. Ages and follow-up differ, so cohort differences establish neither prediction nor causation. Maximum drawdown uses chronological observed peaks and subsequent troughs; missing periods can hide intervening moves.

## How CoinGecko and Solana are used

CoinGecko Onchain API is the sole market data source, authenticated server-side with `x-cg-pro-api-key` at `https://pro-api.coingecko.com`:

| GET endpoint | Use and limits |
|---|---|
| `/api/v3/onchain/networks/solana/new_pools?include=base_token,quote_token&page={1,2}` | Sampled discovery, reported creation time, initial reserve/FDV and token metadata. Only previously unseen pools with valid reported creation times no later than now and at most 72 hours old are accepted. |
| `/api/v3/onchain/networks/solana/pools/multi/{addresses}?include=base_token,quote_token` | Revisit discovered pools in batches of up to 30 addresses; reserve, 1h/6h/24h volume, trades, price change, FDV and market cap. |

[Market and onchain data: CoinGecko API](https://www.coingecko.com/en/api). All pools are requested on the Solana network; this project does not read Solana RPC, deploy a program, connect a wallet or execute trades. Counts, occupancy, thresholds, cohorts and drawdown are this project's calculations, not CoinGecko-provided survival metrics. The stored volume/trade/valuation fields provide context; they do not determine the above/below-threshold classification.

Sampling limited pages can miss pools between hourly runs; API outages and worker hibernation can create gaps. The analysis does not forward-fill absent observations. UTC hours with no data are not proof of zero liquidity. The line chart breaks across missing hours, and the discovery chart labels those hours as gaps.

Last-reserve totals combine quotes with different timestamps, omit unknown values, and are not a simultaneous market total. Inspect each pool's `last_seen`, `n_known`, `entry_age_hours` and `lag_to_latest_hours` in the JSON. A fresh dashboard generation time does not imply fresh market observations: `window.latest_snapshot_age_hours` exposes freshness.

## Quick start

**Requirements:** Node.js **18+** and a CoinGecko Pro API key with the required onchain endpoint access; the release environment uses an Analyst-plan key. There are zero package dependencies and no frontend build step.

```bash
git clone https://github.com/andsfx/liquidity-lifespan.git
cd liquidity-lifespan
cp env.example .env
```

Configure `COINGECKO_API_KEY` privately in `.env`; never commit it. On a development or worker machine, collect actual observations and optionally write a derived JSON artifact:

```bash
node collector/collector.mjs       # exactly one bounded tick, not a daemon
node analysis/analyze.mjs          # writes data/analysis.json
npm start                         # http://127.0.0.1:3001
```

Open [http://127.0.0.1:3001](http://127.0.0.1:3001). The collector must be run again, or scheduled, to extend follow-up; starting the dashboard does not collect data. The server recomputes analysis from raw inputs for each `/data/analysis.json` request. The browser fetches once on page load; reload the page to request a new result.

A clean clone contains no raw market dataset. Without input files, the server returns an empty analysis with missing-input provenance rather than fabricating example pools. Successful collection is needed for useful charts. No fabricated demonstration dataset is included.

### Configuration and commands

| Variable | Default | Scope |
|---|---|---|
| `COINGECKO_API_KEY` | Required for collection | Collector reads process environment, then repository `.env`; the dashboard can analyze existing raw data without a key. |
| `LONGTAIL_DATA_DIR` | `<repo>/data` | Process environment for collector, analysis CLI and server. Use an absolute directory to avoid working-directory ambiguity. |
| `LIQUIDITY_THRESHOLD` | `1000` USD | Process environment for analysis/server; must be finite and positive. Changes classification, not discovery. |
| `PORT` | `3001` | Server process environment. |
| `HOST` | `127.0.0.1` | Server process environment. |

Only the collector reads `.env`, and it reads the API key from it. Export analysis/server settings in the process environment; putting them in `.env` alone does not apply them. For example, `LIQUIDITY_THRESHOLD=2000 PORT=3002 npm start` changes the analysis threshold and server port.

| Command | Effect |
|---|---|
| `node collector/collector.mjs` | Performs one discovery/revisit tick and appends real observations. |
| `npm run analyze` | Writes the derived `data/analysis.json` artifact using configured raw data. |
| `node analysis/analyze.mjs /absolute/raw-data /absolute/output.json` | Explicit input directory and output file; the input directory must already exist. |
| `npm start` | Serves the dashboard and computes analysis per request. |
| `npm test` | Runs the isolated synthetic regression fixtures described below. |

### Local HTTP endpoints and failure behavior

| Route | Behavior |
|---|---|
| `GET /` or `/index.html` | Serves `dashboard/index.html`. |
| `GET /data/analysis.json` | Recomputes analysis from raw files; returns schema version 2, method `observed-occupancy-v2`, provenance, freshness, counts, occupancy, transitions, cohorts and per-pool rows. |
| `GET /healthz` | Reports that the HTTP process responds and its data directory; does not prove collection freshness or API access. |

Example, with the server already running:

```bash
curl --fail-with-body http://127.0.0.1:3001/data/analysis.json
```

Malformed JSONL or invalid observation timestamps fail analysis with file/line diagnostics and HTTP 500 rather than silently erasing data. Missing input files are flagged in provenance and do not produce an HTTP error. An invalid `LIQUIDITY_THRESHOLD` also fails analysis. Treat a 200 response with no observations or old `window.last_tick` as insufficient evidence of current market coverage.

## Recorded demo

[Watch the demo](https://leasing-pumps-memo-certain.trycloudflare.com/longtail-media/lifespan-demo.mp4) · [Repository MP4](docs/demo.mp4) · [Video QA record](docs/evidence/video-qa.json)

**2m 29.9s** (149.875 seconds), within the three-minute limit. The MP4 is 1920 x 1080 at 24 fps, with H.264 video and AAC stereo audio at 48 kHz; a complete FFmpeg decode passed.

The video combines section screenshots with English narration, rendered on the worker. It presents the analysis generated at `2026-12-04T07:57:28.127Z`: **238 sampled pools**, **888 snapshots**, a **4.69-hour** observation window and **zero unknown latest reserves** in that capture. It covers freshness, hourly observations, age-bucket occupancy, descriptive cohorts, pool rows and provenance. It is a walkthrough of that dated capture, not a screencast of a new analysis request, and it does not estimate survival probability.

## Demo walkthrough

1. Open the preview and read **generated**, latest-observation age, maximum per-pool gap and threshold before interpreting the headline counts.
2. Compare **Above threshold**, **Below after liquid**, **Only observed below** and **Unknown**. Known/all denominators differ. The last-quote reserve sum is explicitly non-simultaneous.
3. Read the observed-pool and first-discovery charts. New counts are unique discovery events, not changes in batch size; empty hours are collection gaps.
4. Inspect **Observed liquidity occupancy by pool age**. Each pool contributes its last quote in that bucket. Read above/known and unknown counts; older buckets can legitimately have no observations.
5. Compare the descriptive median-split cohorts, then sort **Per-pool drill-down** by a header. Check a pool's last-seen information, chronological drawdown and first-drop elapsed hours. The JSON exposes observation intervals and coverage fields for a closer review.

## Dated release evidence

The [captured live analysis](docs/evidence/lifespan-live.json) generated at **2026-12-04 07:57:28.127 UTC** used schema version **2**, method **`observed-occupancy-v2`**, and threshold **USD 1,000**:

| Captured measure | Value |
|---|---:|
| Sampled pools | 238 |
| Raw snapshot rows | 888 |
| Observed UTC-hour buckets (`window.ticks`) | 4 |
| First-to-last observation window | 4.69 hours |
| Last snapshot timestamp | 2026-12-04 07:23:48.074 UTC |
| Latest snapshot age at generation | 0.56 hours |
| Above threshold / below after liquid / only observed below / unknown | 128 / 33 / 77 / 0 |
| Sum of latest known reserves, at differing timestamps | USD 1,019,864.42 |

`window.ticks` counts distinct UTC hours containing snapshots; it is **not** the number of successful collector completions. Completion records live separately in `ticks.jsonl`. The captured provenance reported 238 discovery rows, 888 snapshot rows, zero duplicate snapshots and zero invalid reserves. Only the 0–1h, 1–3h and 3–6h age buckets had observations; older buckets were `null`, not zero occupancy.

These are dated example results, not fixed sample sizes, population estimates or survival statistics. The worker continues collecting while awake, so later live requests can differ. Release browser checks reported zero page errors and no document overflow on desktop and at 390px mobile width; this does not establish future availability.

## Screenshots

All six release section screenshots are included below. They document the analysis generated at `2026-12-04T07:57:28.127Z`, with **238 sampled pools and 888 snapshot rows**. The live UI requests analysis from the worker's raw observations on page load, so later counts and freshness can differ.

### 1. Overview and freshness

![Liquidity Lifespan observed pool classifications, collection freshness and hourly charts](docs/screenshots/overview.png)

Use the observation time and gap indicators alongside the pool counts and non-simultaneous reserve sum.

### 2. Hourly observations and first discoveries

![Liquidity Lifespan hourly observed and above-threshold pool counts, plus first discoveries with collection gaps](docs/screenshots/charts.png)

The charts show observed counts and unique first discoveries per UTC hour; marked gaps are hours without observations.

### 3. Liquidity occupancy by pool age

![Liquidity Lifespan age-bucket occupancy with known and unknown observation counts](docs/screenshots/occupancy.png)

This is observed above-threshold occupancy, not a survival curve; empty age buckets remain unavailable.

### 4. Descriptive cohorts

![Liquidity Lifespan cohorts split by first-snapshot reserve with known and unknown denominators](docs/screenshots/cohorts.png)

The groups have different ages and follow-up; their difference is descriptive.

### 5. Per-pool drill-down

![Liquidity Lifespan sortable pool observations with reserves, drawdown, age, volume and threshold-drop elapsed time](docs/screenshots/pools.png)

First-drop elapsed time and drawdown are computed from observed quotes; missing intervals can hide intervening changes.

### 6. Mobile overview

![Liquidity Lifespan overview in the 390px mobile capture](docs/screenshots/mobile.png)

The mobile view retains the dated observation context, counts and freshness indicators.

## Worker deployment

The reference worker root is `/workspace/longtail`. `deploy/longtail-collector.service` and `.timer` schedule one bounded tick per hour while the worker runs; a hibernated worker cannot collect historical snapshots retrospectively. The timer uses a three-minute boot delay and a one-hour activation interval, not a promise of uninterrupted wall-clock coverage.

Adapt the paths, service user and Node executable before installation. Set `User=` for the dashboard service to the intended unprivileged worker account; the checked-in dashboard unit does not specify one. The collector unit uses `User=user`. Ensure both processes can access the same intended data directory. The reference worker uses Node 24 with `NODE_USE_ENV_PROXY=1` and its existing local proxy; those proxy settings are deployment-specific, not a general application requirement.

After adapting the three units to the destination worker:

```bash
sudo cp deploy/longtail-collector.service deploy/longtail-collector.timer deploy/longtail-dashboard.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now longtail-collector.timer longtail-dashboard.service
sudo systemctl start longtail-collector.service
systemctl list-timers --all longtail-collector.timer
sudo journalctl -u longtail-collector.service -n 30 --no-pager
```

Each request has a 12-second timeout and at most two attempts; the tick budget is 240 seconds and systemd adds a 300-second upper bound. Registry writes are atomic and discoveries are persisted before snapshotting; recovery replays discovery events from earlier interrupted runs. Missing API results append null-reserve observations (`api_omitted` or `request_failed`), never zero. Transport/auth/schema failures cause a nonzero exit and an incomplete tick record when the tick reaches its completion-record path; an early fatal error can prevent that record. API omissions are counted separately. Batches not reached before the tick deadline remain unobserved; they are not converted to zeros. A future larger registry may need a different collection budget/batching strategy.

## Output provenance and reproducibility

Raw observations are preserved under gitignored `data/`:

- `discoveries.jsonl`: append-only first-discovery events; historical duplicates are deduplicated for analysis using the earliest event per pool.
- `snapshots.jsonl`: append-only returned or explicitly missing observations. Analysis deduplicates identical `(pool,t)` pairs by the last row without rewriting raw data.
- `pools.json`: recovered address registry; atomically replaced after discoveries.
- `ticks.jsonl`: completion, requested batch outcomes, returned/missing counts and failed requests for runs that reach the completion-record step. Historical interrupted ticks may have no completion record.
- `collector.log`: collection diagnostics; credentials are not intentionally logged.
- `analysis.json`: optional derived CLI output. The HTTP server recomputes from raw inputs and does not use this artifact as a cache. Output includes `schema_version: 2`, method `observed-occupancy-v2`, input byte sizes, row counts and SHA-256 hashes, duplicate/invalid reserve counts, generation timestamp, exact first/last snapshot times and coverage-gap measures. Recompute using the same raw inputs and threshold; generation/freshness timestamps naturally change.

The analyzer does not read `pools.json` or `ticks.jsonl`; its inputs are `discoveries.jsonl` and `snapshots.jsonl`. Provenance records their exact hashes and sizes. Tick completion and API omission details must be inspected separately in collector output. Raw worker data and `.env` are not committed; useful reproduction requires collecting real observations or obtaining the exact raw inputs privately, not inventing a history for a clean clone.

### Regression fixtures

```bash
npm test
```

`tests/analytics.test.mjs` uses explicitly **synthetic** temporary files, removes them after execution, and makes no live API calls. It covers missing quotes, malformed JSONL, occupancy denominators, discovery deduplication, transition intervals, chronological drawdown, input hashes, numeric conversion and bounded request failures. The fixture helper imports `tmpdir()` from `node:os` and creates isolated directories with `mkdtempSync(join(tmpdir(), 'longtail-synthetic-'))`. It honors `TMPDIR` and requires only a writable temporary directory, with no `/workspace` path requirement. Fixture outputs are never used as market observations or demo data.

Runtime evidence capture and test execution are separate from this documentation update; no tests or application processes were run on the control-plane host for this edit.

## Source and disclaimer

`collector/collector.mjs` handles discovery and revisits; `analysis/analyze.mjs` computes the documented statistics; `analysis/serve.mjs` serves them; `dashboard/index.html` renders the browser view. The system uses Node built-ins, JSON/JSONL storage, plain HTML/JavaScript and SVG charts.

Market and onchain data: [CoinGecko API](https://www.coingecko.com/en/api). This dashboard describes a sampled observational dataset, not a census, causal study, forecast or investment recommendation. A below-threshold observation does not establish that a pool is permanently inactive.
