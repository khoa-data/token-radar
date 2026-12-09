// Token Radar dashboard: a static page, no framework, no network. It reads window.RADAR, which
// main.ts writes to ../data.js from the same board it writes to board.json, so every figure on
// screen is the program's own. Routes live in the hash: #/ (board, filters in the query),
// #/p/<slug> (detail), #/live (protocols whose token trades) and #/model (how values are made).
(function () {
  'use strict';
  const R = window.RADAR;
  const view = document.getElementById('view');
  if (!R) { view.innerHTML = '<p class="empty">No data: run <code>node main.ts</code> to write data.js.</p>'; return; }
  const rows = R.rows;
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  const maxValue = rows[0].implied_value_usd;
  // The page re-derives every implied value from the row's own factors, so the screen and the code agree.
  const recompute = (r) => Math.max(1, Math.round(r.tvl_usd * r.peer_multiple * r.growth_mult * r.age_mult * r.breadth_mult));
  const agree = rows.filter((r) => recompute(r) === r.implied_value_usd).length;

  // ---------- formatting ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function money(x) {
    if (x === null || x === undefined) return '–';
    const a = Math.abs(x);
    if (a >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (x / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + (x / 1e3).toFixed(0) + 'K';
    return '$' + x.toFixed(2);
  }
  function pct(x) {
    if (x === null || x === undefined) return '<span class="sub">n/a</span>';
    const cls = x >= 0.05 ? 'up' : x <= -0.05 ? 'down' : '';
    return '<span class="' + cls + '">' + (x > 0 ? '+' : '') + x.toFixed(1) + '%</span>';
  }
  function age(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d < 60) return d + ' d';
    if (d < 730) return Math.round(d / 30.4) + ' mo';
    return (d / 365).toFixed(1) + ' y';
  }
  const mins = (m) => (m >= 1440 ? (m / 1440).toFixed(0) + ' d' : m >= 60 ? (m / 60).toFixed(1).replace('.0', '') + ' h' : m + ' min');
  const x = (m) => '×' + m.toFixed(2);

  document.getElementById('stamp').textContent =
    'Snapshot ' + R.as_of + ' · ' + R.counts.protocols + ' protocols · model ' + R.model.version;

  // ---------- routing ----------
  function parseHash() {
    const h = location.hash.replace(/^#/, '') || '/';
    const [path, query] = h.split('?');
    return { path, q: new URLSearchParams(query || '') };
  }
  function setTab(name) {
    document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === name));
  }
  function route() {
    const { path, q } = parseHash();
    if (path.startsWith('/p/')) { setTab('board'); detail(decodeURIComponent(path.slice(3))); }
    else if (path === '/live') { setTab('live'); live(); }
    else if (path === '/model') { setTab('model'); model(); }
    else { setTab('board'); board(q); }
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  // ---------- board ----------
  const SORTS = {
    rank: (r) => r.rank, name: (r) => r.name.toLowerCase(), tvl: (r) => r.tvl_usd, growth: (r) => r.change_7d ?? -1e9,
    age: (r) => r.age_days ?? -1, multiple: (r) => r.peer_multiple, value: (r) => r.implied_value_usd, perk: (r) => r.per_1k_usd,
  };
  const DEFAULT_DIR = { rank: 'asc', name: 'asc' };
  const categories = [...new Set(rows.map((r) => r.category || 'Uncategorised'))].sort();
  const chainCount = new Map();
  rows.forEach((r) => r.chains.forEach((c) => chainCount.set(c, (chainCount.get(c) || 0) + 1)));
  const chains = [...chainCount.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);

  function filterRows(q) {
    const text = (q.get('q') || '').toLowerCase();
    const cat = q.get('cat') || '';
    const chain = q.get('chain') || '';
    const scope = q.get('scope') || 'all';
    const min = Number(q.get('min') || 0);
    const conf = q.get('conf') || '';
    const growing = q.get('growing') === '1';
    return rows.filter((r) =>
      (!text || r.name.toLowerCase().includes(text) || r.slug.includes(text)) &&
      (!cat || (r.category || 'Uncategorised') === cat) &&
      (!chain || r.chains.includes(chain)) &&
      (scope === 'all' || (scope === 'watch' ? r.watchlist : !r.watchlist)) &&
      r.tvl_usd >= min &&
      (!conf || r.confidence === conf) &&
      (!growing || (r.change_7d ?? 0) > 0));
  }

  function setQuery(q) {
    const s = q.toString();
    location.hash = '#/' + (s ? '?' + s : '');
  }

  function options(list, current, label) {
    return '<option value="">' + label + '</option>' +
      list.map((v) => '<option' + (v === current ? ' selected' : '') + ' value="' + esc(v) + '">' + esc(v) + '</option>').join('');
  }

  function board(q) {
    const sort = SORTS[q.get('sort')] ? q.get('sort') : 'rank';
    const dir = q.get('dir') || DEFAULT_DIR[sort] || 'desc';
    const list = filterRows(q).sort((a, b) => {
      const ka = SORTS[sort](a), kb = SORTS[sort](b);
      const c = ka < kb ? -1 : ka > kb ? 1 : a.rank - b.rank;
      return dir === 'asc' ? c : -c;
    });
    const covered = rows.filter((r) => r.watchlist).length;
    const bestK = [...rows].sort((a, b) => b.per_1k_usd - a.per_1k_usd)[0];
    const filtered = [...q.keys()].some((k) => k !== 'sort' && k !== 'dir');

    const head = (key, label, n) => {
      const on = key === sort;
      const next = on && dir === 'desc' ? 'asc' : on && dir === 'asc' ? 'desc' : DEFAULT_DIR[key] || 'desc';
      return '<th class="' + (n ? 'n' : '') + '"' + (on ? ' aria-sort="' + (dir === 'asc' ? 'ascending' : 'descending') + '"' : '') +
        '><button data-sort="' + key + '" data-dir="' + next + '">' + label + (on ? (dir === 'asc' ? ' ▲' : ' ▼') : '') + '</button></th>';
    };

    view.innerHTML =
      '<h1>Which protocol with no token is worth farming next?</h1>' +
      '<p class="lede">The radar ranks <b>' + rows.length + ' protocols that record no token</b> on DefiLlama by the value their launch would imply: ' +
      '<b>TVL × what traded peers in the same category are worth per $ of TVL</b>, adjusted for 7-day momentum, time without a token and chain reach. ' +
      'Click any row for its value breakdown and a costed farm plan. Protocols whose token already trades are kept apart, under <a href="#/live">Token already trades</a>.</p>' +
      '<section class="kpis">' +
      '<div class="kpi"><span>Ranked</span><strong>' + rows.length + '</strong><small>' + R.counts.early + ' below or beside the watchlist</small></div>' +
      '<div class="kpi"><span>Watchlist covered</span><strong>' + covered + ' / ' + R.counts.watchlist + '</strong><small>≥ $' + R.floor_usd / 1e6 + 'M TVL, no token</small></div>' +
      '<div class="kpi gold"><span>Top implied value</span><strong>' + money(rows[0].implied_value_usd) + '</strong><small>' + esc(rows[0].name) + '</small></div>' +
      '<div class="kpi"><span>Best airdrop per $1k</span><strong>' + money(bestK.per_1k_usd) + '</strong><small>' + esc(bestK.name) + '</small></div>' +
      '<div class="kpi"><span>Model check</span><strong>' + agree + ' / ' + rows.length + '</strong><small>rows re-derived in page · backtest ' + R.backtest.median_ratio.toFixed(2) + '× (n=' + R.backtest.n + ')</small></div>' +
      '</section>' +
      '<form class="filters" id="filters" onsubmit="return false">' +
      '<label>Search<input type="search" name="q" placeholder="Protocol name" value="' + esc(q.get('q') || '') + '"></label>' +
      '<label>Category<select name="cat">' + options(categories, q.get('cat'), 'All categories') + '</select></label>' +
      '<label>Chain<select name="chain">' + options(chains, q.get('chain'), 'All chains') + '</select></label>' +
      '<label>Scope<select name="scope">' +
      [['all', 'Whole board'], ['watch', 'Watchlist only'], ['early', 'Early (off-list)']].map((o) => '<option value="' + o[0] + '"' + ((q.get('scope') || 'all') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' +
      '<label>Min TVL<select name="min">' +
      [['0', 'Any'], ['10000000', '$10M+'], ['25000000', '$25M+'], ['50000000', '$50M+'], ['100000000', '$100M+'], ['500000000', '$500M+']].map((o) => '<option value="' + o[0] + '"' + ((q.get('min') || '0') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' +
      '<label>Confidence<select name="conf">' + options(['high', 'medium', 'low'], q.get('conf'), 'Any') + '</select></label>' +
      '<label class="check"><input type="checkbox" name="growing"' + (q.get('growing') === '1' ? ' checked' : '') + '> TVL growing (7d)</label>' +
      (filtered ? '<button type="button" id="reset">Clear filters</button>' : '') +
      '<span class="count">Showing <b>' + list.length + '</b> of ' + rows.length + '</span>' +
      '</form>' +
      '<div class="tablewrap"><table><thead><tr>' +
      head('rank', '#', false) + head('name', 'Protocol', false) + '<th>Chains</th>' + head('tvl', 'TVL', true) + head('growth', '7d', true) +
      head('age', 'No token for', true) + head('multiple', 'Peer ×', true) + head('value', 'Implied launch value', true) + head('perk', 'Per $1k', true) + '<th>Conf.</th>' +
      '</tr></thead><tbody>' +
      (list.length ? list.map(rowHtml).join('') : '<tr><td colspan="10" class="empty">No protocol matches these filters.</td></tr>') +
      '</tbody></table></div>';

    const form = document.getElementById('filters');
    form.addEventListener('input', (e) => {
      if (e.target.name === 'q' && e.type === 'input') { clearTimeout(form.t); form.t = setTimeout(apply, 250); } else apply();
    });
    function apply() {
      const n = new URLSearchParams();
      for (const el of form.elements) {
        if (!el.name) continue;
        const v = el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value;
        if (v && !(el.name === 'scope' && v === 'all') && !(el.name === 'min' && v === '0')) n.set(el.name, v);
      }
      if (q.get('sort')) { n.set('sort', q.get('sort')); n.set('dir', q.get('dir') || ''); }
      setQuery(n);
    }
    const reset = document.getElementById('reset');
    if (reset) reset.addEventListener('click', () => setQuery(new URLSearchParams()));
    view.querySelectorAll('th button').forEach((b) => b.addEventListener('click', () => {
      q.set('sort', b.dataset.sort); q.set('dir', b.dataset.dir); setQuery(q);
    }));
    view.querySelectorAll('tbody tr[data-slug]').forEach((tr) => tr.addEventListener('click', () => { location.hash = '#/p/' + tr.dataset.slug; }));
    const s = form.querySelector('[name=q]');
    if (q.get('q')) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  }

  function rowHtml(r) {
    const w = Math.max(2, Math.sqrt(r.implied_value_usd / maxValue) * 100);
    const chainsTxt = r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '');
    return '<tr data-slug="' + esc(r.slug) + '">' +
      '<td class="rank n">' + r.rank + '</td>' +
      '<td><a class="pname" href="#/p/' + esc(r.slug) + '">' + esc(r.name) + '</a><span class="sub">' +
      '<span class="chip ' + (r.watchlist ? 'watch">watchlist' : 'early">early') + '</span>' + esc(r.category || 'Uncategorised') + '</span></td>' +
      '<td class="chains">' + esc(chainsTxt) + '</td>' +
      '<td class="n">' + money(r.tvl_usd) + '</td>' +
      '<td class="n">' + pct(r.change_7d) + '</td>' +
      '<td class="n">' + age(r.age_days) + '</td>' +
      '<td class="n">' + r.peer_multiple.toFixed(2) + '</td>' +
      '<td class="value"><div class="bar"><span><i style="width:' + w.toFixed(1) + '%"></i></span><b>' + money(r.implied_value_usd) + '</b></div></td>' +
      '<td class="n">' + money(r.per_1k_usd) + '</td>' +
      '<td><span class="conf ' + r.confidence + '">' + r.confidence + '</span></td></tr>';
  }

  // ---------- detail ----------
  function detail(slug) {
    const r = bySlug.get(slug);
    if (!r) { view.innerHTML = '<p class="empty">No protocol ' + esc(slug) + ' on this board. <a href="#/">Back to the board</a></p>'; return; }
    const prev = rows[r.rank - 2], next = rows[r.rank];
    const steps = [
      ['TVL', r.tvl_usd, money(r.tvl_usd)],
      ['× peer multiple', r.tvl_usd * r.peer_multiple, x(r.peer_multiple)],
      ['× 7d momentum', r.tvl_usd * r.peer_multiple * r.growth_mult, x(r.growth_mult)],
      ['× time without token', r.tvl_usd * r.peer_multiple * r.growth_mult * r.age_mult, x(r.age_mult)],
      ['× chain reach', r.implied_value_usd, x(r.breadth_mult)],
    ];
    const top = Math.max(...steps.map((s) => s[1]));
    const peers = R.live.filter((l) => l.status === 'trades' && (l.category || 'Uncategorised') === (r.category || 'Uncategorised') && l.mcap_tvl !== null);
    const mult = R.multiples.find((m) => m.category === (r.category || 'Uncategorised'));

    view.innerHTML =
      '<div class="crumb"><a href="#/">← Board</a>' +
      (prev ? '<a href="#/p/' + esc(prev.slug) + '">‹ #' + prev.rank + ' ' + esc(prev.name) + '</a>' : '') +
      (next ? '<a href="#/p/' + esc(next.slug) + '">#' + next.rank + ' ' + esc(next.name) + ' ›</a>' : '') + '</div>' +
      '<section class="hero">' +
      '<div class="card"><span class="chip ' + (r.watchlist ? 'watch">on the watchlist' : 'early">early: off the watchlist') + '</span>' +
      '<span class="chip">' + esc(r.category || 'Uncategorised') + '</span><span class="chip conf ' + r.confidence + '">' + r.confidence + ' confidence</span>' +
      '<h1 style="margin-top:10px">#' + r.rank + ' ' + esc(r.name) + '</h1>' +
      '<div class="big">' + money(r.implied_value_usd) + '</div>' +
      '<p class="note" style="margin-top:2px">Implied launch value if its record stayed as it is. DefiLlama records no token for it; check before you farm.</p>' +
      '<div class="stats">' +
      '<div><span>TVL</span><strong>' + money(r.tvl_usd) + '</strong></div>' +
      '<div><span>7d change</span><strong>' + pct(r.change_7d) + '</strong></div>' +
      '<div><span>No token for</span><strong>' + age(r.age_days) + '</strong><span>' + (r.listed_at ? 'since ' + r.listed_at : 'listing date unknown') + '</span></div>' +
      '<div><span>Chains</span><strong>' + r.chains.length + '</strong><span>' + esc(r.chains.slice(0, 3).join(', ')) + '</span></div>' +
      '<div><span>Airdrop pool (' + Math.round(R.model.airdrop_share * 100) + '%)</span><strong>' + money(r.airdrop_pool_usd) + '</strong></div>' +
      '<div><span>Per $1k held</span><strong class="up">' + money(r.per_1k_usd) + '</strong></div>' +
      '<div><span>Plan cost</span><strong>' + money(r.plan_cost_usd) + '</strong></div>' +
      '<div><span>Your time</span><strong>' + mins(r.plan_minutes) + '</strong><span>over ' + R.model.farm_days + ' days</span></div>' +
      '</div></div>' +
      '<div class="card"><h2>How the value is built</h2><div class="wf">' +
      steps.map((s, i) => '<span class="lbl">' + s[0] + '</span><span class="track' + (i === steps.length - 1 ? ' final' : '') + '"><i style="width:' +
        Math.max(1, (s[1] / top) * 100).toFixed(1) + '%"></i></span><span class="v">' + s[2] + '</span>').join('') +
      '<span class="lbl"><b>Implied value</b></span><span></span><span class="v" style="color:var(--amber);font-weight:700">' + money(r.implied_value_usd) + '</span>' +
      '</div><p class="note">Peer multiple ' + r.peer_multiple.toFixed(2) + ': ' + (mult && mult.comps ? 'median mcap/TVL of ' + mult.comps + ' traded ' + esc(r.category) +
        ' protocol' + (mult.comps > 1 ? 's' : '') + ' (' + mult.median.toFixed(2) + '), shrunk toward the market-wide ' + R.global_multiple.toFixed(2) : 'no traded peer in this category, so the market-wide median ' + R.global_multiple.toFixed(2)) + '.</p></div>' +
      '</section>' +
      '<section class="grid2">' +
      '<div class="card"><h2>Farm plan on ' + esc(r.farm_chain) + '</h2><ol class="steps">' +
      r.plan.map((s) => '<li><span>' + esc(s.text) + '</span><span class="meta"><b>' + (s.cost_usd ? money(s.cost_usd) : 'free') + '</b>' + (s.minutes ? mins(s.minutes) : '–') + '</span></li>').join('') +
      '</ol><div class="totals"><span>Total cost <b>' + money(r.plan_cost_usd) + '</b></span><span>Hands-on time <b>' + mins(r.plan_minutes) + '</b></span><span>Window <b>' + R.model.farm_days + ' days</b></span></div></div>' +
      '<div class="card"><h2>Traded peers behind the multiple</h2>' +
      (peers.length ? '<table class="peers"><thead><tr><th>Protocol</th><th class="n">TVL</th><th class="n">Mcap</th><th class="n">Mcap/TVL</th></tr></thead><tbody>' +
        peers.slice(0, 8).map((p) => '<tr><td>' + esc(p.name) + ' <span class="sub">' + esc(p.symbol || '') + '</span></td><td class="n">' + money(p.tvl_usd) + '</td><td class="n">' + money(p.mcap_usd) + '</td><td class="n">' + p.mcap_tvl.toFixed(2) + '</td></tr>').join('') +
        '</tbody></table>' : '<p class="note">No protocol in this category records a traded token in the snapshot, so the market-wide multiple applies and confidence is low.</p>') +
      '<h2 style="margin-top:18px">Same category on this board</h2><table class="peers"><thead><tr><th>#</th><th>Protocol</th><th class="n">TVL</th><th class="n">Implied</th><th class="n">Per $1k</th></tr></thead><tbody>' +
      rows.filter((o) => o.category === r.category).slice(0, 8).map((o) => '<tr><td class="rank">' + o.rank + '</td><td><a href="#/p/' + esc(o.slug) + '">' + esc(o.name) + '</a>' + (o.slug === r.slug ? ' <span class="chip watch">this</span>' : '') +
        '</td><td class="n">' + money(o.tvl_usd) + '</td><td class="n">' + money(o.implied_value_usd) + '</td><td class="n">' + money(o.per_1k_usd) + '</td></tr>').join('') +
      '</tbody></table></div></section>';
  }

  // ---------- token already trades ----------
  function live() {
    const list = R.live.filter((l) => l.mcap_usd !== null || l.status === 'parent-token').slice(0, 120);
    view.innerHTML = '<h1>Token already trades</h1>' +
      '<p class="lede">' + R.counts.live + ' protocols in the snapshot carry a token: ' + (R.counts.live - R.counts.parent) + ' have their own, and ' + R.counts.parent +
      ' are products of a protocol whose token trades (DefiLlama gives them the parent\'s ticker). They are off the board: their launch has happened. ' +
      'Their market caps are what the board\'s peer multiples are measured from; the last column shows how the model would have priced them (backtest: median actual/model ' +
      R.backtest.median_ratio.toFixed(2) + ', ' + Math.round(R.backtest.within_3x * 100) + '% within 3×, n=' + R.backtest.n + ').</p>' +
      '<div class="tablewrap"><table><thead><tr><th>Protocol</th><th>Token</th><th>Category</th><th class="n">TVL</th><th class="n">Market cap</th><th class="n">Mcap/TVL</th><th class="n">Model value</th><th class="n">Actual/model</th></tr></thead><tbody>' +
      list.map((l) => '<tr><td class="pname">' + esc(l.name) + '</td><td><span class="chip trades">' + esc(l.symbol || '–') + '</span>' + (l.status === 'parent-token' ? '<span class="sub">parent token</span>' : '') + '</td>' +
        '<td class="chains">' + esc(l.category || '–') + '</td><td class="n">' + money(l.tvl_usd) + '</td><td class="n">' + money(l.mcap_usd) + '</td><td class="n">' + (l.mcap_tvl === null ? '–' : l.mcap_tvl.toFixed(2)) + '</td>' +
        '<td class="n">' + money(l.model_usd) + '</td><td class="n">' + (l.mcap_usd && l.model_usd ? (l.mcap_usd / l.model_usd).toFixed(2) + '×' : '–') + '</td></tr>').join('') +
      '</tbody></table></div>';
  }

  // ---------- model ----------
  function model() {
    const m = R.model;
    view.innerHTML = '<h1>Value model ' + esc(m.version) + '</h1>' +
      '<p class="lede">Every figure comes from the snapshot\'s own fields; no protocol name is hardcoded. Computed by <code>buildRadar</code> in lib/model.ts (shipped beside this page as value-model.ts.txt) and re-derived in this page: <b>' + agree + ' of ' + rows.length + ' rows</b> recompute to the same value.</p>' +
      '<section class="grid2"><div class="card"><h2>Implied launch value</h2>' +
      '<div class="formula">value = TVL × peer_multiple(category) × momentum(7d) × time_without_token(age) × reach(chains)</div>' +
      '<ul class="note" style="line-height:1.7">' +
      '<li><b>Peer multiple</b>: log-median of market cap / TVL across protocols in the same category whose token trades, shrunk toward the market-wide median ' + R.global_multiple.toFixed(2) + ' with weight k=' + m.shrink_k + ', bounded ' + m.multiple_floor + ' to ' + m.multiple_cap + '.</li>' +
      '<li><b>Momentum</b>: 1 + ' + m.growth_weight + ' × ln(1 + 7d change), the change held to ' + m.growth_clamp[0] + '% … +' + m.growth_clamp[1] + '%, result ' + m.growth_mult_range.join(' to ') + '.</li>' +
      '<li><b>Time without a token</b>: 0.75 under 30 days, rising to 1.2 from 6 to 18 months (when points programmes tend to convert), fading to 0.6 after 3+ years.</li>' +
      '<li><b>Reach</b>: +' + Math.round(m.breadth_step * 100) + '% per extra chain, up to ' + m.breadth_max_chains + ' chains.</li>' +
      '<li><b>Per $1k</b>: ' + Math.round(m.airdrop_share * 100) + '% of the value as a community drop, shared pro rata to TVL.</li>' +
      '<li><b>Confidence</b>: high with 5+ traded peers and a known listing date, medium with 2+, low otherwise.</li>' +
      '<li><b>Board</b>: the whole watchlist, plus every protocol that records no token and is not a bridge, liquid-staking, CEX, versioned, wrapped or staked product.</li>' +
      '</ul></div>' +
      '<div class="card"><h2>Peer multiples used</h2><table class="peers"><thead><tr><th>Category</th><th class="n">Traded peers</th><th class="n">Raw median</th><th class="n">Multiple</th></tr></thead><tbody>' +
      R.multiples.map((c) => '<tr><td>' + esc(c.category) + '</td><td class="n">' + c.comps + '</td><td class="n">' + (c.comps ? c.median.toFixed(2) : '–') + '</td><td class="n">' + c.multiple.toFixed(2) + '</td></tr>').join('') +
      '</tbody></table></div></section>';
  }

  route();
})();
