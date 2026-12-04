#!/usr/bin/env node
// Liquidity Lifespan collector - Solana new pools hourly snapshots.
// Zero deps, Node >=18. All data under /workspace/longtail/data/.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/workspace/longtail';
const DATA = path.join(ROOT, 'data');
const REG = path.join(DATA, 'pools.json');
const SNAP = path.join(DATA, 'snapshots.jsonl');
const DISC = path.join(DATA, 'discoveries.jsonl');
const API = 'https://pro-api.coingecko.com/api/v3';

function loadEnv() {
  const out = {};
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}
const ENV = loadEnv();
const H = { 'x-cg-pro-api-key': ENV.COINGECKO_API_KEY, accept: 'application/json' };

function log(msg) {
  const line = `${new Date().toISOString()} ${msg}`;
  fs.appendFileSync(path.join(DATA, 'collector.log'), line + '\n');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => (v == null ? null : Number(v));

async function getJson(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { headers: H });
      if (r.status === 429 || r.status >= 500) {
        log(`retry ${r.status} ${url}`);
        await sleep(15000 * attempt);
        continue;
      }
      if (!r.ok) {
        log(`HTTP ${r.status} ${url}`);
        return null;
      }
      return await r.json();
    } catch (e) {
      log(`fetch fail ${attempt}: ${e.message}`);
      if (attempt === 3) return null;
      await sleep(8000 * attempt);
    }
  }
  return null;
}

function loadRegistry() {
  try { return JSON.parse(fs.readFileSync(REG, 'utf8')); } catch { return {}; }
}
function saveRegistry(reg) {
  fs.writeFileSync(REG, JSON.stringify(reg));
}
function appendJsonl(file, obj) {
  fs.appendFileSync(file, JSON.stringify(obj) + '\n');
}

function snapFrom(pool, tokens) {
  const a = pool.attributes || {};
  const rel = pool.relationships || {};
  return {
    t: new Date().toISOString(),
    pool: a.address,
    created_at: a.pool_created_at,
    base_token: rel.base_token?.data?.id || null,
    quote_token: rel.quote_token?.data?.id || null,
    reserve_usd: num(a.reserve_in_usd),
    base_liq_usd: num(a.base_token_liquidity_usd),
    quote_liq_usd: num(a.quote_token_liquidity_usd),
    vol_h24: num(a.volume_usd?.h24),
    vol_h6: num(a.volume_usd?.h6),
    vol_h1: num(a.volume_usd?.h1),
    buys_h24: a.transactions?.h24?.buys ?? null,
    sells_h24: a.transactions?.h24?.sells ?? null,
    tx_h1: a.transactions?.h1?.buys != null ? (a.transactions.h1.buys + (a.transactions.h1.sells || 0)) : null,
    price_change_h24: num(a.price_change_percentage?.h24),
    fdv_usd: num(a.fdv_usd),
    market_cap_usd: num(a.market_cap_usd),
  };
}

async function tick() {
  const now = new Date().toISOString();
  const reg = loadRegistry();
  let discovered = 0;

  // 1) Discover fresh pools (two pages, most recent first)
  for (const page of [1, 2]) {
    const j = await getJson(`${API}/onchain/networks/solana/new_pools?include=base_token%2Cquote_token&page=${page}`);
    if (!j?.data) break;
    const tokById = new Map((j.included || []).filter((x) => x.type === 'token').map((x) => [x.id, x.attributes || {}]));
    for (const p of j.data) {
      const a = p.attributes || {};
      if (!a.address || reg[a.address]) continue;
      const created = a.pool_created_at ? Date.parse(a.pool_created_at) : 0;
      if (Date.now() - created > 72 * 3600e3) continue; // only fresh pools
      const rel = p.relationships || {};
      const bt = rel.base_token?.data?.id;
      reg[a.address] = {
        first_seen: now,
        created_at: a.pool_created_at,
        name: a.name,
        base_token: bt || null,
        quote_token: rel.quote_token?.data?.id || null,
        base_symbol: bt ? (tokById.get(bt)?.symbol || null) : null,
        quote_symbol: rel.quote_token?.data?.id ? (tokById.get(rel.quote_token.data.id)?.symbol || null) : null,
        initial_reserve_usd: num(a.reserve_in_usd),
        initial_fdv_usd: num(a.fdv_usd),
      };
      discovered++;
      appendJsonl(DISC, { t: now, pool: a.address, created_at: a.pool_created_at, name: a.name, reserve_usd: num(a.reserve_in_usd), fdv_usd: num(a.fdv_usd), dex: a.market_id ?? null });
    }
    await sleep(2500);
  }

  // 2) Snapshot every known pool in batches of 30
  const addrs = Object.keys(reg);
  let snapshotted = 0;
  for (let i = 0; i < addrs.length; i += 30) {
    const batch = addrs.slice(i, i + 30).join(',');
    const j = await getJson(`${API}/onchain/networks/solana/pools/multi/${batch}?include=base_token%2Cquote_token`);
    if (j?.data) {
      for (const p of j.data) {
        appendJsonl(SNAP, snapFrom(p));
        snapshotted++;
      }
    }
    await sleep(2500);
  }

  saveRegistry(reg);
  log(`tick done: discovered=${discovered} known=${addrs.length} snapshotted=${snapshotted}`);
}

// Single tick per invocation - systemd timer handles scheduling.
await tick();
