#!/usr/bin/env node
// Liquidity Lifespan - survival analysis over hourly pool snapshots.
// Zero dependencies. Node >= 18.
//
// Library use:   import { analyze } from './analyze.mjs'
// CLI use:       node analysis/analyze.mjs [dataDir] [outFile]
//
// Reads  data/discoveries.jsonl + data/snapshots.jsonl
// Writes data/analysis.json (CLI mode only).
//
// Definitions (our own calculations, not Coingecko fields):
//   alive      - last observed reserve_usd >= LIQUIDITY_THRESHOLD (default $1000)
//   withered   - was liquid at some point, last observed reserve_usd < threshold
//   stillborn  - never crossed the threshold at any observed snapshot
//   unknown    - API never returned a usable reserve_usd for this pool

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AGE_BUCKETS = [
  [0, 1],
  [1, 3],
  [3, 6],
  [6, 12],
  [12, 24],
  [24, Infinity],
];
// nearest-snapshot tolerance when sampling a pool at a bucket's mid-age (hours)
const BUCKET_TOLERANCE_H = 1.5;

const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const median = (xs) => {
  const v = xs.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const hoursBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 36e5;

function readJsonl(file) {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

export function analyze(dataDir, opts = {}) {
  const threshold = opts.thresholdUsd ?? Number(process.env.LIQUIDITY_THRESHOLD ?? 1000);
  const discoveries = readJsonl(join(dataDir, 'discoveries.jsonl'));
  const snaps = readJsonl(join(dataDir, 'snapshots.jsonl'));

  const discByPool = new Map();
  for (const d of discoveries) discByPool.set(d.pool, d);

  const byPool = new Map();
  for (const s of snaps) {
    if (!byPool.has(s.pool)) byPool.set(s.pool, []);
    byPool.get(s.pool).push(s);
  }
  for (const series of byPool.values()) series.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  for (const s of snaps) if (typeof s.reserve_usd !== 'number') s.reserve_usd = null;

  const createdOf = (pool, series) => {
    const d = discByPool.get(pool);
    return (d && d.created_at) || series[0]?.created_at || series[0]?.t;
  };

  // ---- per-pool records -------------------------------------------------
  const pools = [...byPool.entries()].map(([pool, series]) => {
    const first = series[0];
    const last = series[series.length - 1];
    const reserves = series.map((s) => s.reserve_usd).filter((v) => v != null);
    const created = createdOf(pool, series);
    const everLiquidAt = [];
    let witherHours = null;
    for (const s of series) {
      if (s.reserve_usd == null || !created) continue;
      const age = hoursBetween(created, s.t);
      if (s.reserve_usd >= threshold) {
        if (!everLiquidAt.length) everLiquidAt.push(age);
      } else if (everLiquidAt.length && witherHours == null) {
        witherHours = round(age, 1); // first observed dip below threshold after being liquid
      }
    }
    const peak = reserves.length ? Math.max(...reserves) : null;
    const trough = reserves.length ? Math.min(...reserves) : null;
    const lastReserve = last.reserve_usd;
    const status =
      lastReserve == null ? 'unknown' : lastReserve >= threshold ? 'alive' : everLiquidAt.length ? 'withered' : 'stillborn';
    return {
      pool,
      name: discByPool.get(pool)?.name ?? null,
      base_token: first.base_token ?? null,
      quote_token: first.quote_token ?? null,
      created_at: created,
      first_seen: first.t,
      last_seen: last.t,
      n_snapshots: series.length,
      reserve_first: first.reserve_usd,
      reserve_last: lastReserve,
      peak_reserve_usd: peak,
      trough_reserve_usd: trough,
      drawdown_pct: peak ? round(((peak - trough) / peak) * 100, 1) : null,
      vol_h1_last: last.vol_h1 ?? null,
      vol_h24_last: last.vol_h24 ?? null,
      tx_h1_last: last.tx_h1 ?? null,
      buys_h24_last: last.buys_h24 ?? null,
      sells_h24_last: last.sells_h24 ?? null,
      price_change_h24_last: last.price_change_h24 ?? null,
      fdv_last: last.fdv_usd ?? null,
      age_hours: created ? round(hoursBetween(created, last.t), 2) : null,
      wither_hours: witherHours,
      status,
    };
  });

  // ---- timeline per hourly tick (multi-pool batches stamp per batch; group by hour) ----
  const hourKey = (t) => t.slice(0, 13) + ':00:00Z';
  const hourKeys = [...new Set(snaps.map((s) => hourKey(s.t)))].sort();
  let prevTracked = 0;
  const timeline = hourKeys.map((hk) => {
    const rows = snaps.filter((s) => hourKey(s.t) === hk);
    const latest = new Map();
    for (const r of rows) {
      const cur = latest.get(r.pool);
      if (!cur || r.t > cur.t) latest.set(r.pool, r);
    }
    const known = [...latest.values()].filter((r) => r.reserve_usd != null);
    const alive = known.filter((r) => r.reserve_usd >= threshold);
    const tracked = latest.size;
    const out = {
      t: hk,
      tracked,
      with_liquidity: known.length,
      alive: alive.length,
      alive_pct: known.length ? round((alive.length / known.length) * 100, 1) : null,
      new: Math.max(0, tracked - prevTracked),
      total_reserve_usd: round(sum(known.map((r) => r.reserve_usd))),
      median_reserve_usd: round(median(known.map((r) => r.reserve_usd))),
    };
    prevTracked = tracked;
    return out;
  });

  // ---- survival curve by pool age bucket --------------------------------
  const curve = AGE_BUCKETS.map(([lo, hi]) => {
    const mid = hi === Infinity ? lo + 6 : (lo + hi) / 2;
    let atRisk = 0;
    let survived = 0;
    for (const [pool, series] of byPool) {
      const created = createdOf(pool, series);
      if (!created) continue;
      let best = null;
      let bestD = Infinity;
      for (const s of series) {
        const d = Math.abs(hoursBetween(created, s.t) - mid);
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
      if (best && bestD <= BUCKET_TOLERANCE_H && best.reserve_usd != null) {
        atRisk += 1;
        if (best.reserve_usd >= threshold) survived += 1;
      }
    }
    return {
      bucket: hi === Infinity ? `${lo}h+` : `${lo}-${hi}h`,
      at_risk: atRisk,
      survived,
      survival_pct: atRisk ? round((survived / atRisk) * 100, 1) : null,
    };
  });

  // ---- "what predicts survival" cohorts ---------------------------------
  const withFirst = pools.filter((p) => p.reserve_first != null);
  const medFirst = median(withFirst.map((p) => p.reserve_first));
  const cohorts = [];
  if (medFirst != null) {
    for (const [label, part] of [
      [`first liquidity >= $${Math.round(medFirst).toLocaleString('en-US')} (median)`, withFirst.filter((p) => p.reserve_first >= medFirst)],
      [`first liquidity < $${Math.round(medFirst).toLocaleString('en-US')} (median)`, withFirst.filter((p) => p.reserve_first < medFirst)],
    ]) {
      const known = part.filter((p) => p.status !== 'unknown');
      cohorts.push({
        label,
        n: part.length,
        alive_pct: known.length ? round((part.filter((p) => p.status === 'alive').length / known.length) * 100, 1) : null,
      });
    }
  }
  const withTx = pools.filter((p) => p.tx_h1_last != null);
  const medTx = median(withTx.map((p) => p.tx_h1_last));
  if (medTx != null) {
    for (const [label, part] of [
      [`trades in last hour >= ${medTx} (median)`, withTx.filter((p) => p.tx_h1_last >= medTx)],
      [`trades in last hour < ${medTx} (median)`, withTx.filter((p) => p.tx_h1_last < medTx)],
    ]) {
      const known = part.filter((p) => p.status !== 'unknown');
      cohorts.push({
        label,
        n: part.length,
        alive_pct: known.length ? round((part.filter((p) => p.status === 'alive').length / known.length) * 100, 1) : null,
      });
    }
  }

  // ---- rollup ------------------------------------------------------------
  const counts = {
    pools: pools.length,
    alive: pools.filter((p) => p.status === 'alive').length,
    withered: pools.filter((p) => p.status === 'withered').length,
    stillborn: pools.filter((p) => p.status === 'stillborn').length,
    unknown: pools.filter((p) => p.status === 'unknown').length,
  };
  const known = counts.pools - counts.unknown;
  const pct = (n) => (known ? round((n / known) * 100, 1) : null);
  const windowHours = hourKeys.length >= 2 ? round(hoursBetween(hourKeys[0], hourKeys[hourKeys.length - 1]), 1) : 0;
  const poolAgeMax = round(Math.max(0, ...pools.map((p) => p.age_hours ?? 0)), 1);

  const notes = [];
  if (poolAgeMax < 72) notes.push(`Tracked pools are up to ${poolAgeMax}h old so far - the 12h+ survival buckets have no samples yet and the curve will sharpen as the collector keeps running hourly.`);
  notes.push(`Each collector tick stamps one timestamp per multi-pool batch (<=30 addresses), so a single tick can show several timestamps; per-tick "new" counts are cumulative-tracked diffs.`);
  notes.push(`"Alive" means last observed reserve >= $${threshold.toLocaleString('en-US')} (LIQUIDITY_THRESHOLD env). Wither/stillborn labels are our own definitions, not Coingecko fields.`);
  if (counts.unknown) notes.push(`${counts.unknown} pools have no usable reserve figure yet (API returned null liquidity at every tick) - counted as unknown, never guessed.`);
  notes.push('Survival buckets sample each pool at its snapshot nearest the bucket midpoint (±1.5h); pools not yet observed in a bucket are excluded from that bucket.');

  return {
    generated_at: new Date().toISOString(),
    threshold_usd: threshold,
    window: { first_tick: hourKeys[0] ?? null, last_tick: hourKeys[hourKeys.length - 1] ?? null, hours: windowHours, ticks: hourKeys.length, pool_age_max_hours: poolAgeMax },
    counts,
    shares: { alive_pct: pct(counts.alive), withered_pct: pct(counts.withered), stillborn_pct: pct(counts.stillborn), unknown_pct: pct(counts.unknown) },
    summary: {
      median_first_reserve_usd: round(medFirst),
      median_peak_reserve_usd: round(median(pools.map((p) => p.peak_reserve_usd))),
      median_wither_hours: round(median(pools.filter((p) => p.status === 'withered').map((p) => p.wither_hours)), 1),
      median_reserve_last_usd: round(median(pools.map((p) => p.reserve_last))),
      total_reserve_usd: round(sum(pools.map((p) => p.reserve_last ?? 0))),
    },
    timeline,
    curve,
    cohorts,
    pools: pools.sort((a, b) => (b.reserve_last ?? -1) - (a.reserve_last ?? -1)),
    notes,
  };
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const dataDir = process.argv[2] ?? join(root, 'data');
  const out = process.argv[3] ?? join(dataDir, 'analysis.json');
  const result = analyze(dataDir);
  writeFileSync(out, JSON.stringify(result, null, 2));
  const c = result.counts;
  console.log(
    `analysis: ${c.pools} pools | alive ${c.alive} | withered ${c.withered} | stillborn ${c.stillborn} | unknown ${c.unknown} | window ${result.window.hours}h | threshold $${result.threshold_usd} -> ${out}`
  );
}
