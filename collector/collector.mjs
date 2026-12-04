#!/usr/bin/env node
// One bounded collection tick; systemd schedules repeated invocations.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = process.env.LONGTAIL_DATA_DIR ?? path.join(ROOT, 'data');
const REG = path.join(DATA, 'pools.json');
const SNAP = path.join(DATA, 'snapshots.jsonl');
const DISC = path.join(DATA, 'discoveries.jsonl');
const API = 'https://pro-api.coingecko.com/api/v3';
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const num = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const append = (file, obj) => fs.appendFileSync(file, JSON.stringify(obj) + '\n');
function log(msg) { const line = `${new Date().toISOString()} ${msg}`; fs.appendFileSync(path.join(DATA, 'collector.log'), line + '\n'); console.log(line); }
function headers() {
  const env = {};
  try { for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) { const m = line.match(/^([A-Z_]+)=(.*)$/); if (m) env[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2'); } }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const key = process.env.COINGECKO_API_KEY ?? env.COINGECKO_API_KEY;
  if (!key) throw new Error('COINGECKO_API_KEY is required');
  return { 'x-cg-pro-api-key': key, accept: 'application/json' };
}

export async function getJson(url, options = {}) {
  const fetchFn = options.fetchFn ?? fetch;
  const pause = options.pause ?? sleep;
  const report = options.report ?? log;
  const deadline = options.deadline ?? Date.now() + 40000;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('tick deadline exceeded');
    try {
      const r = await fetchFn(url, { headers: options.headers ?? {}, signal: AbortSignal.timeout(Math.min(options.timeoutMs ?? 12000, remaining)) });
      if (!r.ok) {
        if (r.status !== 429 && r.status < 500) throw new Error(`HTTP ${r.status}`);
        if (attempt === 2) throw new Error(`HTTP ${r.status}`);
        report(`retry HTTP ${r.status}; attempt=${attempt}`);
      } else {
        const j = await r.json();
        if (!Array.isArray(j?.data)) throw new Error('API response lacks data array');
        return j;
      }
    } catch (e) {
      // Do not log headers, response bodies or credentials.
      report(`request failed; attempt=${attempt}; kind=${e.name}; message=${e.message}`);
      if (attempt === 2 || /^HTTP 4(?!29)/.test(e.message)) throw e;
    }
    await pause(Math.min(2000, Math.max(0, deadline - Date.now())));
  }
  throw new Error('request exhausted retries');
}

function loadRegistry() {
  let reg;
  try { reg = JSON.parse(fs.readFileSync(REG, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error('Registry unreadable; refusing to replace it'); reg = {}; }
  if (!reg || typeof reg !== 'object' || Array.isArray(reg)) throw new Error('Registry must be an object');
  // A killed historical tick may have appended discovery rows before registry save.
  // Replay those events so discovered pools are not silently lost or re-discovered.
  let text;
  try { text = fs.readFileSync(DISC, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; text = ''; }
  for (const [i, line] of text.split('\n').entries()) {
    if (!line.trim()) continue;
    let d; try { d = JSON.parse(line); } catch { throw new Error(`discoveries.jsonl:${i + 1}: malformed; refusing registry recovery`); }
    if (!d.pool || !Number.isFinite(Date.parse(d.t))) throw new Error(`discoveries.jsonl:${i + 1}: invalid discovery`);
    if (!reg[d.pool]) reg[d.pool] = { first_seen: d.t, created_at: d.created_at, name: d.name, initial_reserve_usd: d.reserve_usd, initial_fdv_usd: d.fdv_usd };
  }
  return reg;
}
function saveRegistry(reg) { const tmp = REG + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(reg)); fs.renameSync(tmp, REG); }
export function snapFrom(pool, t = new Date().toISOString()) {
  const a = pool.attributes || {}, rel = pool.relationships || {};
  return { t, pool: a.address, created_at: a.pool_created_at,
    base_token: rel.base_token?.data?.id ?? null, quote_token: rel.quote_token?.data?.id ?? null,
    reserve_usd: num(a.reserve_in_usd), base_liq_usd: num(a.base_token_liquidity_usd), quote_liq_usd: num(a.quote_token_liquidity_usd),
    vol_h24: num(a.volume_usd?.h24), vol_h6: num(a.volume_usd?.h6), vol_h1: num(a.volume_usd?.h1),
    buys_h24: num(a.transactions?.h24?.buys), sells_h24: num(a.transactions?.h24?.sells),
    tx_h1: a.transactions?.h1?.buys != null && a.transactions?.h1?.sells != null ? num(Number(a.transactions.h1.buys) + Number(a.transactions.h1.sells)) : null,
    price_change_h24: num(a.price_change_percentage?.h24), fdv_usd: num(a.fdv_usd), market_cap_usd: num(a.market_cap_usd), observation_status: 'returned' };
}

export async function tick() {
  fs.mkdirSync(DATA, { recursive: true });
  const started = new Date().toISOString(), deadline = Date.now() + 240000;
  const reg = loadRegistry(), H = headers();
  saveRegistry(reg);
  let discovered = 0, snapshotted = 0, missing = 0, failedRequests = 0;
  const request = url => getJson(url, { headers: H, deadline });
  log(`tick start; known=${Object.keys(reg).length}; deadline_seconds=240`);
  for (const page of [1, 2]) {
    let j;
    try { j = await request(`${API}/onchain/networks/solana/new_pools?include=base_token%2Cquote_token&page=${page}`); }
    catch { failedRequests++; break; }
    const tok = new Map((j.included || []).map(x => [x.id, x.attributes || {}]));
    for (const p of j.data) {
      const a = p.attributes || {}, created = Date.parse(a.pool_created_at), rel = p.relationships || {};
      if (!a.address || reg[a.address] || !Number.isFinite(created) || created > Date.now() || Date.now() - created > 72 * 3600e3) continue;
      const bt = rel.base_token?.data?.id, qt = rel.quote_token?.data?.id;
      reg[a.address] = { first_seen: started, created_at: a.pool_created_at, name: a.name, base_token: bt ?? null, quote_token: qt ?? null, base_symbol: tok.get(bt)?.symbol ?? null, quote_symbol: tok.get(qt)?.symbol ?? null, initial_reserve_usd: num(a.reserve_in_usd), initial_fdv_usd: num(a.fdv_usd) };
      append(DISC, { t: started, pool: a.address, created_at: a.pool_created_at, name: a.name, reserve_usd: num(a.reserve_in_usd), fdv_usd: num(a.fdv_usd), dex: a.market_id ?? null });
      discovered++;
    }
    saveRegistry(reg);
    await sleep(2500);
  }
  const addrs = Object.keys(reg);
  for (let i = 0; i < addrs.length; i += 30) {
    if (Date.now() >= deadline) { failedRequests++; log(`tick deadline reached; remaining_pools=${addrs.length - i}`); break; }
    const batch = addrs.slice(i, i + 30);
    let j;
    try { j = await request(`${API}/onchain/networks/solana/pools/multi/${batch.join(',')}?include=base_token%2Cquote_token`); }
    catch { failedRequests++; }
    const t = new Date().toISOString(), returned = new Set();
    for (const p of j?.data ?? []) {
      if (!batch.includes(p.attributes?.address) || returned.has(p.attributes.address)) continue;
      append(SNAP, snapFrom(p, t)); returned.add(p.attributes.address); snapshotted++;
    }
    for (const pool of batch) if (!returned.has(pool)) {
      append(SNAP, { t, pool, created_at: reg[pool].created_at, reserve_usd: null, observation_status: j ? 'api_omitted' : 'request_failed' }); missing++;
    }
    await sleep(2500);
  }
  const result = { started_at: started, ended_at: new Date().toISOString(), discovered, known: addrs.length, snapshotted, missing, failed_requests: failedRequests, complete: !failedRequests };
  append(path.join(DATA, 'ticks.jsonl'), result);
  log(`tick done: ${JSON.stringify(result)}`);
  if (failedRequests) process.exitCode = 1;
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await tick(); } catch (e) { console.error(`Collector failed: ${e.message}`); process.exitCode = 1; }
}
