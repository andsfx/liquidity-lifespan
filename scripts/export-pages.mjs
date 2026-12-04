import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const analysis = JSON.parse(await readFile(new URL('docs/evidence/lifespan-live.json', root), 'utf8'));
if (!Number.isFinite(Date.parse(analysis.generated_at)) || !Number.isFinite(Date.parse(analysis.window?.last_tick))) {
  throw new Error('The captured analysis must have valid generation and observation timestamps.');
}
let page = await readFile(new URL('dashboard/index.html', root), 'utf8');
function replaceOnce(before, after) {
  if (page.split(before).length !== 2) throw new Error('Source marker missing or ambiguous: ' + before);
  page = page.replace(before, after);
}
const capturedAt = new Date(analysis.generated_at).toISOString();
const observedAt = new Date(analysis.window.last_tick).toISOString();
replaceOnce('<body>', '<body data-mode="captured">');
replaceOnce('  <div class="chips" id="chips"></div>', `  <div class="panel" role="note" id="capture-notice" style="margin-bottom:18px">
    <h2>Recorded analysis</h2>
    <p>Generated <time datetime="${capturedAt}">${capturedAt.replace('T', ' ').replace('Z', ' UTC')}</time>. Latest recorded observation: <time datetime="${observedAt}">${observedAt.replace('T', ' ').replace('Z', ' UTC')}</time>.</p>
    <p>This page displays saved observations. Charts and table sorting work in the browser. Reloading does not collect or recompute market data.</p>
    <p><a href="https://github.com/andsfx/liquidity-lifespan#quick-start">Source and setup</a> · <a href="evidence/lifespan-live.json">Original analysis JSON</a> · <a href="#walkthrough">Video walkthrough</a></p>
  </div>
  <div class="chips" id="chips"></div>`);
replaceOnce("fetch('data/analysis.json')", "fetch('evidence/lifespan-live.json')");
replaceOnce("latest observation ${A.window.latest_snapshot_age_hours ?? '-'}h ago; max per-pool gap ${A.window.max_observation_gap_hours}h", "latest recorded observation ${esc(A.window.last_tick)}; max per-pool gap ${A.window.max_observation_gap_hours}h");
replaceOnce('  <footer>', `  <section class="panel" id="walkthrough" style="margin-top:18px">
    <h2>Recorded video walkthrough</h2>
    <p>2m 29.9s. English narration of the dated analysis shown above.</p>
    <video controls preload="metadata" playsinline style="display:block;width:100%;border-radius:8px" src="demo.mp4">Your browser does not support video playback. <a href="demo.mp4">Download the MP4</a>.</video>
    <p><a href="demo.mp4">Open or download the video</a></p>
  </section>
  <footer>`);
replaceOnce('<div class="k">error</div>', '<div class="k">Could not load the recorded analysis. Reload or open the original JSON above.</div>');
await mkdir(new URL('docs/', root), { recursive: true });
await writeFile(new URL('docs/index.html', root), page);
await writeFile(new URL('docs/.nojekyll', root), '');
console.log(JSON.stringify({ file: 'docs/index.html', mode: 'captured', generated_at: analysis.generated_at, last_observation: analysis.window.last_tick, pools: analysis.counts.pools, bytes: Buffer.byteLength(page), sha256: createHash('sha256').update(page).digest('hex') }));
