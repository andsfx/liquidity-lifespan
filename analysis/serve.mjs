#!/usr/bin/env node
// Tiny dashboard server for Liquidity Lifespan. Zero dependencies. Node >= 18.
//
//   node analysis/serve.mjs        # PORT=3001, LONGTAIL_DATA_DIR=data/ by default
//
// Routes:
//   /                    -> dashboard/index.html
//   /data/analysis.json  -> freshly computed analysis (recomputed per request, always current)
//   /healthz             -> {"ok":true}

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from './analyze.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dataDir = process.env.LONGTAIL_DATA_DIR ? resolve(process.env.LONGTAIL_DATA_DIR) : join(root, 'data');
const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? '127.0.0.1';

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/data/analysis.json') {
    try {
      const out = analyze(dataDir);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: String((e && e.message) || e) }));
    }
    return;
  }
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, data_dir: dataDir }));
    return;
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    try {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(readFileSync(join(root, 'dashboard', 'index.html')));
    } catch (e) {
      res.writeHead(500);
      res.end('dashboard missing');
    }
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

server.listen(port, host, () => console.log(`liquidity-lifespan dashboard on http://${host}:${port} (data: ${dataDir})`));
