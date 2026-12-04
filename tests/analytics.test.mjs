// SYNTHETIC regression fixtures only. No production API calls or data changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { analyze } from '../analysis/analyze.mjs';
import { getJson, num, snapFrom } from '../collector/collector.mjs';
const hour = h => new Date(Date.UTC(2026, 0, 1) + h * 36e5).toISOString();
function fixture(t, discoveries = [], snapshots = []) {
  const dir = mkdtempSync(join(tmpdir(), 'longtail-synthetic-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'discoveries.jsonl'), discoveries.map(JSON.stringify).join('\n') + '\n');
  writeFileSync(join(dir, 'snapshots.jsonl'), snapshots.map(JSON.stringify).join('\n') + '\n');
  return dir;
}
const d = (pool, at = 0, created = 0) => ({ pool, t: hour(at), created_at: hour(created) });
const s = (pool, at, reserve_usd, created = 0) => ({ ...d(pool, at, created), reserve_usd });

test('latest missing quotes and discovery-only pools stay unknown; percentage uses all pools', t => {
  const a = analyze(fixture(t, [d('A'), d('B'), d('C')], [s('A', 0, 2000), s('A', 1, null), s('B', 1, 1000)]), { thresholdUsd: 1000, now: hour(2) });
  assert.deepEqual(a.counts, { pools: 3, alive: 1, withered: 0, stillborn: 0, unknown: 2 });
  assert.equal(a.shares.unknown_pct, 66.7); assert.equal(a.shares.alive_pct, 100);
  assert.equal(a.pools.find(p => p.pool === 'A').reserve_last, null);
  assert.equal(a.provenance.discovery_only_pools, 1);
});
test('malformed JSONL fails with file/line instead of erasing all observations', t => {
  const dir = fixture(t, [], [s('A', 1, 2000)]);
  const raw = readFileSync(join(dir, 'snapshots.jsonl'), 'utf8') + '{broken\n';
  writeFileSync(join(dir, 'snapshots.jsonl'), raw);
  assert.throws(() => analyze(dir), /snapshots.jsonl:2: malformed JSONL/);
  assert.equal(readFileSync(join(dir, 'snapshots.jsonl'), 'utf8'), raw);
});
test('all-unknown and empty data never imply zero USD or zero probability', t => {
  const a = analyze(fixture(t, [d('A')], [s('A', 1, null)]));
  assert.equal(a.summary.total_reserve_usd, null); assert.equal(a.timeline[1]?.total_reserve_usd ?? a.timeline[0].total_reserve_usd, null);
  assert.equal(a.shares.alive_pct, null); assert.equal(a.shares.unknown_pct, 100);
  const empty = analyze(fixture(t)); assert.equal(empty.shares.unknown_pct, null); assert.equal(empty.summary.total_reserve_usd, null);
});
test('age occupancy stays inside buckets and uses last quote including null', t => {
  const a = analyze(fixture(t, [d('A'), d('B')], [s('A', 0.5, 2000), s('A', 1, 500), s('A', 2, null), s('B', 4, 2000)]));
  assert.equal(a.occupancy[0].known, 1); assert.equal(a.occupancy[0].occupancy_pct, 100);
  assert.equal(a.occupancy[1].observed, 1); assert.equal(a.occupancy[1].unknown, 1); assert.equal(a.occupancy[1].occupancy_pct, null);
  assert.equal(a.occupancy[2].known, 1); assert.equal(a.occupancy[4].observed, 0);
  assert.equal('survival_pct' in a.occupancy[0], false); assert.equal('curve' in a, false);
});
test('unknown creation is excluded from age occupancy; no creation time invented', t => {
  const a = analyze(fixture(t, [], [{ pool: 'A', t: hour(1), reserve_usd: 2000 }]));
  assert.equal(a.pools[0].age_hours, null); assert.equal(a.occupancy.reduce((n, b) => n + b.observed, 0), 0);
});
test('new counts follow earliest unique discovery, not increasing batch size', t => {
  const a = analyze(fixture(t, [d('A', 0), d('A', 1), d('B', 0)], [s('A', 0, 1), s('A', 1, 1), s('B', 1, 1), s('A', 1, 1)]));
  assert.deepEqual(a.timeline.map(h => h.new), [2, 0]); assert.equal(a.provenance.duplicate_snapshots, 1);
  assert.equal(a.counts.pools, 2); assert.equal(a.pools.find(p => p.pool === 'A').n_snapshots, 2);
});
test('threshold crossings have intervals; recovery does not erase first drop', t => {
  const a = analyze(fixture(t, [d('A', 1)], [s('A', 1, 2000), s('A', 2, null), s('A', 3, 500), s('A', 4, 3000)]));
  assert.equal(a.counts.alive, 1); assert.equal(a.transitions.observed_first_drops, 1); assert.equal(a.transitions.pools_with_recovery, 1);
  assert.deepEqual(a.pools[0].first_drop_interval, { lower: hour(1), upper: hour(3) });
  assert.equal(a.pools[0].wither_hours, 2); assert.equal(a.pools[0].entry_age_hours, 1);
});
test('drawdown is chronological; an early low before a peak is not a drawdown', t => {
  const a = analyze(fixture(t, [], [s('A', 0, 100), s('A', 1, 200), s('A', 2, 180)]));
  assert.equal(a.pools[0].drawdown_pct, 10);
});
test('invalid reserves stay unknown and threshold configuration is validated', t => {
  const dir = fixture(t, [d('A'), d('B')], [s('A', 1, -1), s('B', 1, '2000')]);
  const a = analyze(dir); assert.equal(a.counts.unknown, 2); assert.equal(a.provenance.invalid_reserves, 2);
  for (const n of [0, -1, NaN, Infinity]) assert.throws(() => analyze(dir, { thresholdUsd: n }), /finite positive/);
});
test('source provenance fingerprints exact raw files', t => {
  const a = analyze(fixture(t, [d('A')], [s('A', 0, 0)]));
  assert.match(a.provenance.inputs.snapshots.sha256, /^[0-9a-f]{64}$/);
  assert.equal(a.provenance.inputs.snapshots.rows, 1); assert.equal(a.pools[0].reserve_last, 0);
});
test('collector conversion preserves missingness and sums both transaction sides', () => {
  assert.equal(num(null), null); assert.equal(num(''), null); assert.equal(num('bad'), null); assert.equal(num('0'), 0);
  assert.equal(snapFrom({ attributes: { transactions: { h1: { buys: '2', sells: '3' } } } }).tx_h1, 5);
  assert.equal(snapFrom({ attributes: { transactions: { h1: { buys: 2 } } } }).tx_h1, null);
});
test('request abort bounds a stalled fetch and exhausted retries throw', async () => {
  let calls = 0;
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(getJson('https://synthetic.invalid', {
      timeoutMs: 10, report: () => {}, pause: async () => {},
      fetchFn: async (_url, { signal }) => { calls++; return new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })); },
    }), /timeout/i);
  } finally { clearInterval(keepAlive); }
  assert.equal(calls, 2);
});
test('nonretryable auth errors and invalid API responses cannot report success', async () => {
  let calls = 0;
  await assert.rejects(getJson('https://synthetic.invalid', { report: () => {}, pause: async () => {}, fetchFn: async () => { calls++; return { ok: false, status: 401 }; } }), /HTTP 401/);
  assert.equal(calls, 1);
  await assert.rejects(getJson('https://synthetic.invalid', { report: () => {}, pause: async () => {}, fetchFn: async () => ({ ok: true, json: async () => ({}) }) }), /data array/);
});
