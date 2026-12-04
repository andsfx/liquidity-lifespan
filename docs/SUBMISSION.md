# Liquidity Lifespan — submission answers

Prepared for [Long Tail: A Solana Hackathon](https://superteam.fun/earn/hackathon/long-tail). Copy the answers below into the corresponding submission fields. **Andy submits manually (HUMAN_ONLY); this document does not submit or approve an entry.** The release brief records the deadline as **15 December 2026, 23:59 UTC**; check the event page when submitting.

## Project name

Liquidity Lifespan

## One-sentence pitch

Liquidity Lifespan shows how liquidity is observed to change in sampled new Solana pools, with age-bucket occupancy, threshold crossings, descriptive cohorts and explicit missing data.

## Track

Analytics, Data & Media with CoinGecko Data.

This is an observational analytics project. The project name does not imply that the implementation estimates a pool's lifespan or a survival probability.

## Public source repository

https://github.com/andsfx/liquidity-lifespan

## Live demo URL

https://andsfx.github.io/liquidity-lifespan/

This GitHub Pages demo renders the real analysis generated at **2026-12-04 07:57:28.127 UTC**, with **238 pools** and **888 snapshots**, and latest observations at **2026-12-04 07:23:48.074 UTC**. Charts and pool sorting remain interactive. This is a dated captured analysis; page reload does not collect or recompute market data. Running the local server against collected observations produces new analyses. The hosted page and MP4 do not depend on the worker or a tunnel.

## Demo video

**Video-host upload pending.** The [official track listing](https://superteam.fun/earn/listing/long-tail-analytics-data-and-media-with-coingecko-data) requires a video on **YouTube, Loom or X**, viewable by anyone with the link. Andy must upload the MP4 and use the resulting hosted URL in the form. No accepted-host URL has been supplied yet.

MP4 preview for review and download:

https://andsfx.github.io/liquidity-lifespan/demo.mp4

GitHub MP4 download:

https://github.com/andsfx/liquidity-lifespan/raw/refs/heads/main/docs/demo.mp4

[Repository video](demo.mp4) · [Video QA record](evidence/video-qa.json) · [Public asset verification](evidence/public-assets.json)

Duration: **149.875 seconds (2m 29.9s)**, within the three-minute limit. Format: **1920 x 1080 at 24 fps**, H.264 video and AAC stereo audio at 48 kHz. The rendered MP4 passed a complete FFmpeg decode.

The worker-rendered video combines section screenshots with English narration. It presents the analysis generated at `2026-12-04T07:57:28.127Z`: **238 sampled pools**, **888 snapshots** and a **4.69-hour** observation window, with **zero unknown latest reserves** in that capture. The walkthrough covers freshness, hourly observations, occupancy, descriptive cohorts, pool rows and provenance. It is a walkthrough of that dated capture, not a screencast of a new analysis request. Browser playback is hosted on GitHub Pages; the GitHub repository link provides a download copy.

## Problem and intended users

A single reserve snapshot cannot show how liquidity changed after a pool was first observed. It also cannot distinguish a missing API result from a genuine zero reserve. Analysts studying new Solana pools need a record of observations, clear denominators, visible collection gaps and per-pool evidence before drawing conclusions about liquidity changes. Liquidity Lifespan provides that descriptive view without turning a short, sampled collection window into a claim about all pools.

## What we built

A zero-dependency Node.js collector, analyzer and browser dashboard. The collector samples the first two pages of new Solana pools, records unique discoveries and revisits known addresses in bounded batches. The analyzer derives latest threshold classifications, UTC-hour observations, liquidity occupancy by pool age, first observed threshold-drop intervals, recoveries, chronological maximum drawdown and median-split descriptive cohorts.

The dashboard exposes freshness and coverage alongside the charts and a sortable pool table. The JSON includes schema version, method, raw-input hashes and row counts, so derived results can be traced to the exact discovery and snapshot inputs. It does not forward-fill absent observations or substitute zero for missing reserves.

## How CoinGecko API is used

CoinGecko Onchain API is the sole market data provider. The collector uses `https://pro-api.coingecko.com` and sends the API key in the server-side `x-cg-pro-api-key` header:

- `GET /api/v3/onchain/networks/solana/new_pools?include=base_token,quote_token&page={1,2}` supplies sampled discovery, reported creation time, initial reserve/FDV and token metadata. Previously unseen pools are accepted only when their reported creation time is valid, no later than collection time and no more than 72 hours old.
- `GET /api/v3/onchain/networks/solana/pools/multi/{addresses}?include=base_token,quote_token` revisits discovered addresses in batches of up to 30, recording reserves, volume, transactions, price change, FDV and market cap when available.

Append-only JSONL stores returned and explicitly missing observations. The collector distinguishes API omissions from request failures. Its requests have bounded retries and timeouts, with a 240-second tick budget. Thresholds, occupancy, cohorts and drawdown are our calculations, not CoinGecko-provided survival metrics.

## How Solana is used

The discovery universe and every revisit request are scoped to CoinGecko's Solana network. Pool and token addresses identify the observed Solana liquidity pools and their base/quote relationships. The project does not use Solana RPC, deploy a program, connect a wallet or execute trades; its contribution is a reproducible analytical view of Solana pool data.

## Methodology and thresholds

The default liquidity threshold is USD 1,000, configurable as a finite positive USD value. Latest classifications are:

- **Above threshold:** the latest observed reserve is known and at least the threshold.
- **Below after liquid:** the latest reserve is below threshold, after an earlier observation at or above it.
- **Only observed below:** the latest reserve is below threshold and no usable observation was above it; earlier unobserved history remains unknown.
- **Unknown:** the latest reserve is missing/invalid or the discovered pool has no snapshot, even if an older quote was known.

For occupancy, each pool contributes its last snapshot within an age bucket since reported creation: `[0,1)`, `[1,3)`, `[3,6)`, `[6,12)`, `[12,24)`, `[24,72)`, `[72,168)` or `[168,∞)` hours. The percentage is the number at/above threshold divided by the number with known reserves in that bucket. Total observed and unknown counts are separate, and empty/all-unknown percentages are `null`.

The first three latest-status percentages use known latest reserves; unknown percentage uses all pools. A genuine zero is known. Hourly data uses the latest observation per pool within the UTC hour, without carrying older values forward. First-drop time lies between the last known above-threshold quote and the first known below-threshold quote. Recovery remains possible. Cohorts split known first-snapshot reserves at the sample median and are descriptive; they are not validated predictors.

## What is distinctive about this implementation

The dashboard makes the measurement contract visible: sampled discovery, delayed observation entry, known/unknown denominators, per-pool freshness, interval-observed drops and raw-input fingerprints. Its charts can be audited against the observation files rather than relying on an unexplained “survival” score. These are implementation choices, not claims of superiority over other products.

## Evidence from the working demo

The [captured live analysis](evidence/lifespan-live.json) generated at **2026-12-04 07:57:28.127 UTC** used **schema 2**, method **`observed-occupancy-v2`**, and a **USD 1,000** threshold. It contained **238 sampled pools** and **888 snapshot rows** across **four observed UTC hours**, with a **4.69-hour** first-to-last observation window.

Latest observed classifications were **128 above threshold, 33 below after liquid, 77 only observed below and zero unknown**. The sum of latest known reserve quotes was **USD 1,019,864.42**, combining different timestamps and therefore not a simultaneous market total. The last snapshot was **2026-12-04 07:23:48.074 UTC**, already **0.56 hours old** at analysis generation. Only the 0–1h, 1–3h and 3–6h age buckets contained observations; older buckets remained unavailable.

These figures describe the dated evidence capture. Collection can continue while the worker is awake, so later live counts differ. `window.ticks` counts UTC hours containing snapshots, not successful collector completions. Release browser checks reported zero page errors and no document overflow on desktop and at 390px mobile width. The UI fetches the worker's analysis on page load; it does not replay captured evidence or a synthetic market dataset.

## Limitations and honest interpretation

This is a sample of the first two API discovery pages per scheduled run, not a census of new Solana pools. Sampling can miss pools between runs and observation may begin after creation. Outages and worker hibernation create gaps, and missing reserves are unknown rather than zero. A recently generated response may still reflect old observations. Last-reserve totals combine non-simultaneous quotes and omit unknowns.

No survival probability, population median lifespan, death rate, 3-day survival rate or 7-day survival rate is estimated. Valid birth-to-failure inference would need delayed-entry, interval-crossing, censoring and missingness treatment beyond this descriptive release. Below-threshold pools can recover. Cohorts have different ages and follow-up and establish neither prediction nor causation. This is a research dashboard, not investment advice.

## Reproducing the project

Use Node.js 18+ and a CoinGecko Pro API key with the required endpoint access; the release environment uses an Analyst-plan key. Clone the public repository, copy `.env.example` to `.env`, set `COINGECKO_API_KEY` privately, run `node collector/collector.mjs`, then `npm run analyze` for an optional JSON artifact and `npm start` for the dashboard. There are zero package dependencies and no frontend build step.

The server recomputes `/data/analysis.json` from raw `discoveries.jsonl` and `snapshots.jsonl`. The collector must run repeatedly to extend the series; the dashboard itself does not collect. Raw observations and `.env` are not committed, so a clean clone must collect real data or receive exact raw inputs privately. It does not contain fabricated demo history. The [README](../README.md) documents configuration, HTTP endpoints, deployment and provenance.

`npm test` uses explicitly synthetic regression fixtures and no live API calls. The helper creates isolated directories with `mkdtempSync(join(tmpdir(), 'longtail-synthetic-'))`, using `tmpdir()` from `node:os`; it honors `TMPDIR` and removes the fixtures after execution. Fixture outputs are not market observations or demo data.

## Screenshot references

| Demo section | Repository release asset |
|---|---|
| Overview, counts and freshness | [overview.png](screenshots/overview.png) |
| Hourly observations and first discoveries | [charts.png](screenshots/charts.png) |
| Liquidity occupancy by age | [occupancy.png](screenshots/occupancy.png) |
| Descriptive cohorts | [cohorts.png](screenshots/cohorts.png) |
| Per-pool drill-down | [pools.png](screenshots/pools.png) |
| Mobile overview at 390px | [mobile.png](screenshots/mobile.png) |

All six section screenshots are included in the [full section gallery](SCREENSHOTS.md). The [README](../README.md#screenshots) embeds four highlights. They document the analysis generated at `2026-12-04T07:57:28.127Z`, with **238 sampled pools and 888 snapshot rows**; later live counts and freshness can differ.

## Team and X handles - HUMAN REQUIRED

**HUMAN REQUIRED - Andy must enter the confirmed team member names, roles and X handles in the submission form. No X handle has been inferred from the GitHub username.**

Submitter: Andy. Any additional team members and their details must be supplied by Andy.

## Distinction from the other Long Tail project

Liquidity Lifespan is a sampled-pool observational analytics project for Analytics, Data & Media with CoinGecko Data. The separate [Tail Watch](https://github.com/andsfx/tailwatch) entry is a wallet-centered investigation and comparison tool with deterministic rules and optional supplied-evidence LLM review, intended for the AI Agents track. Its model has no tools or independent execution. They have separate repositories, pitches, data flows and methodology; this entry does not provide wallet risk scoring or AI-generated reasoning.

## Final human handoff

The MP4 and section screenshots are included. Andy must upload the MP4 to YouTube, Loom or X with link access, enter that hosted video URL and the confirmed team/X details, review the answers and media, check the live links at submission time, and submit manually through the official event page. Video-host publication and form submission remain pending. No entry has been submitted or approved by this package.

Market and onchain data attribution: [CoinGecko API](https://www.coingecko.com/en/api).
