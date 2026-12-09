// Independent re-check of the gate's rows on a built output dir (dev helper).
//   node tools/check-gate.mjs out input/snapshot.json
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const [out = 'out', snap = 'input/snapshot.json'] = process.argv.slice(2);
const S = JSON.parse(readFileSync(snap, 'utf8'));
const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };
// dashboard_files
const dash = join(out, 'dashboard');
const files = readdirSync(dash);
let bytes = 0;
for (const f of files) { bytes += statSync(join(dash, f)).size; ok(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(f), `bad name ${f}`); }
ok(files.includes('index.html') && files.some((f) => f.endsWith('.css')) && files.some((f) => f.endsWith('.js')), 'index/css/js missing');
ok(files.length <= 400 && bytes <= 4194304, 'dashboard too big');
for (const f of files.filter((f) => /\.(html|css|js)$/.test(f))) {
  const t = readFileSync(join(dash, f), 'utf8');
  if (f.endsWith('.css')) ok(!/https?:\/\//.test(t), `${f} names a URL`);
  if (f.endsWith('.html')) ok(!/=\s*["']?https?:/i.test(t), `${f} attribute URL`);
  if (f.endsWith('.js')) ok(!/(import|require|from)\s*\(?\s*["'`]https?:/.test(t), `${f} imports a URL`);
}
// board_file, sorted_by_value, coverage, farm_steps
const b = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8'));
const rows = Array.isArray(b) ? b : b.rows;
const slugs = new Set(S.protocols.map((p) => p.slug));
ok(rows.length >= 100 && rows.length <= 4000, `rows ${rows.length}`);
const seen = new Set();
for (const r of rows) {
  ok(slugs.has(r.slug) && !seen.has(r.slug) && !/\s/.test(r.slug), `slug ${r.slug}`); seen.add(r.slug);
  ok(typeof r.name === 'string' && r.name.length > 0, `name ${r.slug}`);
  ok(Number.isInteger(r.rank) && r.rank > 0, `rank ${r.slug}`);
  ok(Number.isInteger(r.implied_value_usd) && r.implied_value_usd > 0 && r.implied_value_usd <= 1e14, `value ${r.slug}`);
  ok(Array.isArray(r.farm_steps) && r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((s) => s.trim().length >= 20 && s.trim().length <= 600), `steps ${r.slug}`);
}
const byRank = [...rows].sort((a, b) => a.rank - b.rank);
ok(byRank.every((r, i) => r.rank === i + 1), 'ranks not 1..N');
ok(byRank.every((r, i) => i === 0 || r.implied_value_usd <= byRank[i - 1].implied_value_usd), 'value rises');
ok(new Set(rows.map((r) => r.implied_value_usd)).size > 1, 'all values equal');
for (const w of S.watchlist) ok(seen.has(w), `watchlist ${w} missing`);
ok(statSync(join(out, 'board.json')).size <= 8 * 1024 * 1024, 'board > 8MiB');
// screenshots
const shots = readdirSync(join(out, 'screenshots')).filter((f) => !f.startsWith('.'));
ok(shots.length >= 3 && shots.length <= 4, 'screenshot count');
for (const f of shots) {
  const buf = readFileSync(join(out, 'screenshots', f));
  ok(buf.length <= 524288, `${f} too big`);
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  ok(Math.max(w, h) <= 1440 && Math.min(w, h) >= 800, `${f} ${w}x${h}`);
}
ok(statSync(join(out, 'dossier.json')).size <= 1572864, 'dossier > 1.5MiB');
const d = JSON.parse(readFileSync(join(out, 'dossier.json'), 'utf8'));
ok(Buffer.byteLength(d.text) <= 65536 && !/not shown|left out/.test(d.text.slice(-300)), 'dossier text cut');
console.log(fails.length ? 'FAIL\n' + fails.slice(0, 20).join('\n') : `PASS: ${rows.length} rows, ${S.watchlist.length}/${S.watchlist.length} watchlist, dashboard ${bytes} B, dossier text ${Buffer.byteLength(d.text)} B`);
process.exit(fails.length ? 1 : 0);
