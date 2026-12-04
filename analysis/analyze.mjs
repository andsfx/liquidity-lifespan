#!/usr/bin/env node
// Observed liquidity occupancy and transitions; not a survival estimator.
// Zero dependencies. Raw input files are never modified.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const AGE_BUCKETS = [[0, 1], [1, 3], [3, 6], [6, 12], [12, 24], [24, 72], [72, 168], [168, Infinity]];
const round = (x, d = 2) => x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d;
const median = xs => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); const m = v.length >> 1; return v.length ? (v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2) : null; };
const sumKnown = xs => xs.length ? round(xs.reduce((a, b) => a + b, 0)) : null;
const validTime = t => typeof t === 'string' && Number.isFinite(Date.parse(t));
const hours = (a, b) => (Date.parse(b) - Date.parse(a)) / 36e5;
const reserve = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const pct = (n, d) => d ? round(100 * n / d, 1) : null;
const hourKey = t => new Date(Math.floor(Date.parse(t) / 36e5) * 36e5).toISOString();

function readJsonl(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return { rows: [], provenance: { missing: true, rows: 0, sha256: null } }; throw e; }
  const rows = [];
  for (const [i, line] of text.split('\n').entries()) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { throw new Error(`${file}:${i + 1}: malformed JSONL; input retained`); }
    if (!row || typeof row.pool !== 'string' || !row.pool || !validTime(row.t)) throw new Error(`${file}:${i + 1}: invalid pool or observation time`);
    rows.push({ ...row, t: new Date(row.t).toISOString() });
  }
  return { rows, provenance: { missing: false, rows: rows.length, bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') } };
}

export function analyze(dataDir, opts = {}) {
  const threshold = opts.thresholdUsd ?? Number(process.env.LIQUIDITY_THRESHOLD ?? 1000);
  if (!Number.isFinite(threshold) || threshold <= 0) throw new Error('LIQUIDITY_THRESHOLD must be a finite positive number');
  const discInput = readJsonl(join(dataDir, 'discoveries.jsonl'));
  const snapInput = readJsonl(join(dataDir, 'snapshots.jsonl'));
  const discoveries = discInput.rows.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const discByPool = new Map();
  for (const d of discoveries) if (!discByPool.has(d.pool)) discByPool.set(d.pool, d);
  const uniqueSnaps = new Map();
  let invalidReserves = 0;
  for (const s of snapInput.rows) {
    if (s.reserve_usd != null && reserve(s.reserve_usd) == null) invalidReserves++;
    uniqueSnaps.set(`${s.pool}|${s.t}`, { ...s, reserve_usd: reserve(s.reserve_usd) });
  }
  const snaps = [...uniqueSnaps.values()].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const byPool = new Map([...discByPool.keys()].map(pool => [pool, []]));
  for (const s of snaps) { if (!byPool.has(s.pool)) byPool.set(s.pool, []); byPool.get(s.pool).push(s); }
  const createdOf = (pool, series) => {
    const candidates = [discByPool.get(pool)?.created_at, ...series.map(s => s.created_at)];
    return candidates.find(t => validTime(t) && (!series[0] || Date.parse(t) <= Date.parse(series[0].t))) ?? null;
  };
  const lastTick = snaps.at(-1)?.t ?? null;
  const pools = [...byPool].map(([pool, series]) => {
    const first = series[0], last = series.at(-1), d = discByPool.get(pool);
    const known = series.filter(s => s.reserve_usd != null);
    const created = createdOf(pool, series);
    let lastKnown = null, firstLiquid = null, firstDrop = null, recoveries = 0;
    for (const s of known) {
      if (s.reserve_usd >= threshold && !firstLiquid) firstLiquid = s;
      if (lastKnown?.reserve_usd >= threshold && s.reserve_usd < threshold && !firstDrop) firstDrop = { lower: lastKnown.t, upper: s.t };
      if (lastKnown && lastKnown.reserve_usd < threshold && s.reserve_usd >= threshold) recoveries++;
      lastKnown = s;
    }
    const values = known.map(s => s.reserve_usd);
    const peak = values.length ? Math.max(...values) : null;
    const trough = values.length ? Math.min(...values) : null;
    const lastReserve = last?.reserve_usd ?? null;
    const status = lastReserve == null ? 'unknown' : lastReserve >= threshold ? 'alive' : firstLiquid ? 'withered' : 'stillborn';
    // Maximum drawdown uses chronological peaks, not peak minus a pre-peak trough.
    let runningPeak = 0, maxDrawdown = null;
    for (const v of values) { runningPeak = Math.max(runningPeak, v); if (runningPeak > 0) maxDrawdown = Math.max(maxDrawdown ?? 0, 100 * (runningPeak - v) / runningPeak); }
    return {
      pool, name: d?.name ?? null, base_token: first?.base_token ?? null, quote_token: first?.quote_token ?? null,
      created_at: created, first_seen: d?.t ?? first?.t ?? null, last_seen: last?.t ?? null,
      n_snapshots: series.length, n_known: known.length, reserve_first: first?.reserve_usd ?? null, reserve_last: lastReserve,
      peak_reserve_usd: peak, trough_reserve_usd: trough, drawdown_pct: round(maxDrawdown, 1),
      vol_h1_last: last?.vol_h1 ?? null, vol_h24_last: last?.vol_h24 ?? null, tx_h1_last: last?.tx_h1 ?? null,
      buys_h24_last: last?.buys_h24 ?? null, sells_h24_last: last?.sells_h24 ?? null,
      price_change_h24_last: last?.price_change_h24 ?? null, fdv_last: last?.fdv_usd ?? null,
      age_hours: created && last ? round(hours(created, last.t)) : null,
      observation_hours: first && last ? round(hours(first.t, last.t)) : null,
      entry_age_hours: created && first ? round(hours(created, first.t)) : null,
      lag_to_latest_hours: last && lastTick ? round(hours(last.t, lastTick)) : null,
      wither_hours: firstDrop && firstLiquid ? round(hours(firstLiquid.t, firstDrop.upper), 2) : null,
      first_drop_interval: firstDrop, recoveries, status,
    };
  });

  // UTC-hour observations; no forward filling. Discoveries come from first-seen events.
  const hourly = new Map();
  const getHour = t => { const k = hourKey(t); if (!hourly.has(k)) hourly.set(k, { latest: new Map(), new: 0 }); return hourly.get(k); };
  for (const d of discByPool.values()) getHour(d.t).new++;
  for (const s of snaps) getHour(s.t).latest.set(s.pool, s);
  const timeline = [...hourly].sort(([a], [b]) => a.localeCompare(b)).map(([t, h]) => {
    const rows = [...h.latest.values()], known = rows.filter(s => s.reserve_usd != null);
    const alive = known.filter(s => s.reserve_usd >= threshold).length;
    return { t, tracked: rows.length, with_liquidity: known.length, unknown: rows.length - known.length, alive, alive_pct: pct(alive, known.length), new: h.new, total_reserve_usd: sumKnown(known.map(s => s.reserve_usd)), median_reserve_usd: round(median(known.map(s => s.reserve_usd))) };
  });

  // Each pool contributes its LAST snapshot within [lo, hi), including missing quotes.
  // A later null must not be replaced by an older known value within the bucket.
  const occupancy = AGE_BUCKETS.map(([lo, hi]) => {
    let observed = 0, known = 0, above = 0;
    for (const [pool, series] of byPool) {
      const created = createdOf(pool, series);
      if (!created) continue;
      const rows = series.filter(s => { const age = hours(created, s.t); return age >= lo && age < hi; });
      const last = rows.at(-1);
      if (!last) continue;
      observed++;
      if (last.reserve_usd != null) { known++; if (last.reserve_usd >= threshold) above++; }
    }
    return { bucket: hi === Infinity ? `${lo}h+` : `${lo}-${hi}h`, observed, known, unknown: observed - known, above_threshold: above, occupancy_pct: pct(above, known) };
  });

  const withFirst = pools.filter(p => p.reserve_first != null);
  const medFirst = median(withFirst.map(p => p.reserve_first));
  const cohorts = [];
  if (medFirst != null) for (const [label, part] of [
    [`First observed reserve >= $${round(medFirst)} (median)`, withFirst.filter(p => p.reserve_first >= medFirst)],
    [`First observed reserve < $${round(medFirst)} (median)`, withFirst.filter(p => p.reserve_first < medFirst)],
  ]) {
    const known = part.filter(p => p.status !== 'unknown').length;
    cohorts.push({ label, n: part.length, known, unknown: part.length - known, alive_pct: pct(part.filter(p => p.status === 'alive').length, known) });
  }
  const counts = { pools: pools.length, alive: 0, withered: 0, stillborn: 0, unknown: 0 };
  for (const p of pools) counts[p.status]++;
  const known = counts.pools - counts.unknown;
  const firstTick = snaps[0]?.t ?? null;
  const repeated = pools.filter(p => p.n_known >= 2);
  const observedDrops = pools.filter(p => p.first_drop_interval);
  const followedLiquid = pools.filter(p => p.n_known && p.peak_reserve_usd >= threshold);
  const now = opts.now ?? new Date().toISOString();
  const notes = [
    'Age buckets show observed liquidity occupancy, not survival probability. Each pool contributes its last snapshot inside the bucket; missing reserves are excluded from the percentage and counted explicitly.',
    `Alive: latest reserve >= $${threshold}; withered: latest below threshold after an observed liquid snapshot; stillborn: below at every usable observation, not proof it was never liquid. Unknown: latest quote missing or no snapshot, even if older quotes exist.`,
    'Pools enter after creation; early failures may be missed. Drops are interval-observed, recovery is possible, and collection gaps exist. No Kaplan–Meier estimate or 3d/7d survival claim is published.',
    'Hourly chart uses the latest observation per pool in each UTC hour, without forward filling. Empty hours are gaps, not zero activity. New counts use unique discovery records, not changes in batch size.',
    'Latest-reserve totals combine each pool’s last quote at different times and omit unknown values; they are not a simultaneous market total. Check last_seen and lag_to_latest_hours.',
    'Cohorts are descriptive, with different ages and follow-up; they establish neither prediction nor causation.',
  ];
  if (counts.unknown) notes.push(`${counts.unknown} pools have an unknown latest reserve; this is not evidence of zero liquidity.`);
  return {
    schema_version: 2, generated_at: now, threshold_usd: threshold,
    provenance: { source: 'CoinGecko Onchain API; Solana; sampled first two new_pools pages', method: 'observed-occupancy-v2', inputs: { discoveries: discInput.provenance, snapshots: snapInput.provenance }, duplicate_snapshots: snapInput.rows.length - snaps.length, invalid_reserves: invalidReserves, discovery_only_pools: pools.filter(p => !p.n_snapshots).length },
    window: { first_tick: firstTick, last_tick: lastTick, hours: firstTick && lastTick ? round(hours(firstTick, lastTick), 2) : null, ticks: new Set(snaps.map(s => hourKey(s.t))).size, pool_age_max_hours: pools.length ? round(Math.max(...pools.map(p => p.age_hours ?? 0)), 1) : null, latest_snapshot_age_hours: lastTick ? round(hours(lastTick, now), 2) : null, max_observation_gap_hours: round(Math.max(0, ...[...byPool.values()].flatMap(series => series.slice(1).map((s, i) => hours(series[i].t, s.t))))), median_entry_age_hours: round(median(pools.map(p => p.entry_age_hours))) },
    counts, shares: { denominator_known: known, denominator_all: counts.pools, alive_pct: pct(counts.alive, known), withered_pct: pct(counts.withered, known), stillborn_pct: pct(counts.stillborn, known), unknown_pct: pct(counts.unknown, counts.pools) },
    summary: { median_first_reserve_usd: round(medFirst), median_peak_reserve_usd: round(median(pools.map(p => p.peak_reserve_usd))), median_wither_hours: round(median(observedDrops.map(p => p.wither_hours))), median_reserve_last_usd: round(median(pools.map(p => p.reserve_last))), total_reserve_usd: sumKnown(pools.map(p => p.reserve_last).filter(v => v != null)) },
    transitions: { pools_with_repeated_known_quotes: repeated.length, ever_observed_liquid: followedLiquid.length, observed_first_drops: observedDrops.length, pools_with_recovery: pools.filter(p => p.recoveries > 0).length, no_drop_observed: followedLiquid.length - observedDrops.length, interpretation: 'Descriptive first observed threshold crossings; no-drop observations are incomplete follow-up, not immortal pools. Drop times lie in first_drop_interval.' },
    timeline, occupancy, cohorts, pools: pools.sort((a, b) => (b.reserve_last ?? -1) - (a.reserve_last ?? -1)), notes,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const dataDir = process.argv[2] ?? process.env.LONGTAIL_DATA_DIR ?? join(root, 'data');
  const out = process.argv[3] ?? join(dataDir, 'analysis.json');
  try { const result = analyze(dataDir); writeFileSync(out, JSON.stringify(result, null, 2)); console.log(JSON.stringify({ counts: result.counts, window: result.window, output: out })); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
