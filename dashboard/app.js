// Launch Radar dashboard. Renders window.RADAR (data.js, written by
// main.ts beside this folder) into #app. Vanilla JS, no network.
// URL params initialise the view: q, category, chain, watch=1,
// sort (rank|tvl|growth|age|multiple), detail=<slug>.

(function () {
  'use strict';
  var R = window.RADAR;
  var meta = R.meta;
  var rows = R.rows;
  var app = document.getElementById('app');

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function fmtUsd(v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(v);
  }
  function fmtFull(v) { return '$' + Math.round(v).toLocaleString('en-US'); }
  function fmtPct(v) {
    if (v === null || v === undefined) return '—';
    return (v > 0 ? '+' : '') + v.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return '—';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return days + 'd';
  }
  function pctClass(v) {
    if (v === null || v === undefined || v === 0) return 'flat';
    return v > 0 ? 'pos' : 'neg';
  }
  function badge(conf) {
    var cls = conf === 'High' ? 'high' : conf === 'Medium' ? 'medium' : 'speculative';
    return '<span class="badge ' + cls + '">' + esc(conf) + '</span>';
  }

  var params = new URLSearchParams(window.location.search);
  var state = {
    q: params.get('q') || '',
    category: params.get('category') || '',
    chain: params.get('chain') || '',
    watch: params.get('watch') === '1',
    sort: params.get('sort') || 'rank',
    dir: 1,
    detail: params.get('detail') || null,
  };
  if (state.sort !== 'rank') state.dir = -1;

  var categories = [];
  var chains = [];
  rows.forEach(function (r) {
    if (r.category && categories.indexOf(r.category) === -1) categories.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
  });
  categories.sort();
  chains.sort();
  var maxTvl = rows.reduce(function (m, r) { return Math.max(m, r.tvl_usd); }, 0);
  var covered = rows.filter(function (r) { return r.on_watchlist; }).length;

  // ---------------------------------------------------------- skeleton

  var html = '';
  html += '<header><div class="masthead"><div class="logo" aria-hidden="true"></div><div>' +
    '<h1>Launch Radar — token launch radar</h1>' +
    '<p class="tagline">Protocols that record no token yet, ranked by what a launch could be worth — priced from the multiples of protocols that already launched.</p>' +
    '</div></div>';
  html += '<div class="stats">' +
    '<div class="stat"><div class="num">' + meta.protocols + '</div><div class="lbl">Protocols scanned</div></div>' +
    '<div class="stat"><div class="num">' + meta.board_rows + '</div><div class="lbl">Launch candidates</div></div>' +
    '<div class="stat"><div class="num">' + covered + '/' + meta.watchlist + '</div><div class="lbl">Watchlist covered</div></div>' +
    '<div class="stat"><div class="num">' + esc(meta.as_of) + '</div><div class="lbl">Snapshot date</div></div>' +
    '</div></header>';

  html += '<div class="model-strip"><strong>How the board is priced.</strong> ' +
    'Each candidate\'s implied value is its TVL multiplied by a category multiple, a growth adjustment from its 7-day TVL change, ' +
    'a maturity adjustment from its tracked age, and a breadth adjustment for the chains it runs on. The multiples are not assumed: ' +
    'they are measured from this snapshot\'s own launched protocols — the median market-cap/TVL of each category, shrunk toward ' +
    'the global median of ' + meta.global_median.toFixed(4) + '× so a thin category borrows strength from the whole set.</div>';

  html += '<div class="toolbar">' +
    '<input type="search" id="q" placeholder="Search name or slug…" value="' + esc(state.q) + '">' +
    '<select id="category"><option value="">All categories</option>' +
    categories.map(function (c) { return '<option' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
    '</select>' +
    '<select id="chain"><option value="">All chains</option>' +
    chains.map(function (c) { return '<option' + (c === state.chain ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
    '</select>' +
    '<label class="watch"><input type="checkbox" id="watch"' + (state.watch ? ' checked' : '') + '> Watchlist only</label>' +
    '<span class="count" id="count"></span></div>';

  html += '<div id="drawer"></div>';
  html += '<div class="board-wrap"><table><thead><tr>' +
    '<th class="sortable" data-sort="rank">#</th><th>Protocol</th><th>Category</th>' +
    '<th class="n sortable" data-sort="tvl">TVL</th><th class="n sortable" data-sort="growth">7d</th>' +
    '<th class="n sortable" data-sort="age">Age</th><th class="n sortable" data-sort="multiple">Multiple</th>' +
    '<th class="n">Implied value</th><th>Signal</th></tr></thead><tbody id="tbody"></tbody></table></div>';

  // calibration set
  html += '<section class="block"><h2>Already launched — the calibration set</h2>' +
    '<p class="lede">The 24 largest tokenised protocols in the same snapshot. Their market-cap/TVL ratios are the evidence the board\'s multiples are measured from.</p>' +
    '<div class="board-wrap"><table><thead><tr><th>Protocol</th><th>Symbol</th><th>Category</th>' +
    '<th class="n">TVL</th><th class="n">Market cap</th><th class="n">mcap / TVL</th></tr></thead><tbody>' +
    R.live.map(function (l) {
      return '<tr><td>' + esc(l.name) + '</td><td>' + esc(l.symbol || '—') + '</td><td>' + esc(l.category || '—') + '</td>' +
        '<td class="n">' + fmtUsd(l.tvl_usd) + '</td><td class="n">' + fmtUsd(l.mcap_usd) + '</td>' +
        '<td class="n">' + (l.mcap_tvl === null ? '—' : l.mcap_tvl.toFixed(4) + '×') + '</td></tr>';
    }).join('') + '</tbody></table></div></section>';

  // set aside
  var top15 = R.excluded.slice(0, 15);
  var rest = R.excluded.slice(15);
  function excludedRow(x) {
    return '<tr><td>' + esc(x.name) + '</td><td class="n">' + fmtUsd(x.tvl_usd) + '</td><td>' + esc(x.reason) + '</td></tr>';
  }
  html += '<section class="block"><h2>Set aside — records that are not launch candidates</h2>' +
    '<p class="lede">' + R.excluded.length + ' pre-token records were set aside before ranking: wrapped, staked or bridged products of tokens that already trade, ' +
    'exchange house products, and re-releases of protocols that already shipped a version — the same exclusions the snapshot\'s own watchlist applies. ' +
    'A record here records no token either; it is set aside because a launch, if any, would not be an independent protocol\'s first token.</p>' +
    '<div class="board-wrap"><table><thead><tr><th>Protocol</th><th class="n">TVL</th><th>Why set aside</th></tr></thead><tbody>' +
    top15.map(excludedRow).join('') + '</tbody></table></div>' +
    '<details><summary>Show the other ' + rest.length + ' set-aside records</summary>' +
    '<div class="board-wrap"><table><tbody>' + rest.map(excludedRow).join('') + '</tbody></table></div></details></section>';

  // measured multiples
  html += '<section class="block"><h2>Measured multiples by category</h2>' +
    '<p class="lede">Median market-cap/TVL per category among the snapshot\'s launched protocols, shrunk toward the global median (' +
    meta.global_median.toFixed(4) + '×) with a prior of 4 and clamped to 0.04–4×. Categories with no launched protocol on the board use the global median.</p>' +
    '<div class="board-wrap"><table><thead><tr><th>Category</th><th class="n">Launched</th><th class="n">Raw median</th><th class="n">Multiple used</th></tr></thead><tbody>' +
    R.multiples.map(function (m) {
      return '<tr><td>' + esc(m.category) + '</td><td class="n">' + m.launched + '</td>' +
        '<td class="n">' + m.raw_median.toFixed(4) + '×</td><td class="n">' + m.multiple.toFixed(4) + '×</td></tr>';
    }).join('') + '</tbody></table></div></section>';

  html += '<footer><div class="formula">implied_value = TVL × category_multiple × growth_adj × maturity_adj × breadth_adj · model ' + esc(meta.model_version) + '</div>' +
    '<p>An implied value is this entry\'s own claim, not a prediction: it says what a protocol\'s token would be worth if it traded at the ' +
    'measured multiple of its category, nothing more. "Records no token" describes the snapshot\'s record — a protocol may have a token its ' +
    'DefiLlama record does not carry. Farm plans are reading material, not financial advice.</p>' +
    '<p>Source: ' + esc(meta.source) + ' · Snapshot as of ' + esc(meta.as_of) + ' · Watchlist floor ' + fmtUsd(meta.floor_usd) + ' TVL.</p></footer>';

  app.innerHTML = html;

  // ---------------------------------------------------------- board

  var tbody = document.getElementById('tbody');
  var countEl = document.getElementById('count');

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var list = rows.filter(function (r) {
      if (state.watch && !r.on_watchlist) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      return true;
    });
    var key = state.sort;
    var dir = state.dir;
    function val(r) {
      if (key === 'tvl') return r.tvl_usd;
      if (key === 'growth') return r.change_7d;
      if (key === 'age') return r.age_days;
      if (key === 'multiple') return r.category_multiple;
      return r.rank;
    }
    list.sort(function (a, b) {
      var va = val(a), vb = val(b);
      if (va === null && vb === null) return a.rank - b.rank;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (va !== vb) return (va - vb) * dir;
      return a.rank - b.rank;
    });
    return list;
  }

  function renderBoard() {
    var list = filtered();
    countEl.textContent = list.length + ' of ' + rows.length + ' candidates';
    tbody.innerHTML = list.map(function (r) {
      return '<tr class="row" data-slug="' + esc(r.slug) + '">' +
        '<td class="n">' + r.rank + '</td>' +
        '<td class="proto">' + esc(r.name) + '<span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + (r.on_watchlist ? '<span class="badge watch">WATCHLIST</span>' : '') + '</td>' +
        '<td class="n">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="n ' + pctClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="n">' + fmtAge(r.age_days) + '</td>' +
        '<td class="n">' + r.category_multiple.toFixed(4) + '×</td>' +
        '<td class="n">' + fmtUsd(r.implied_value_usd) + '</td>' +
        '<td>' + badge(r.confidence) + '</td></tr>';
    }).join('');
    Array.prototype.forEach.call(tbody.querySelectorAll('tr.row'), function (tr) {
      tr.addEventListener('click', function () { toggleDetail(tr.getAttribute('data-slug'), true); });
    });
    Array.prototype.forEach.call(app.querySelectorAll('th.sortable'), function (th) {
      var label = th.getAttribute('data-label') || th.textContent;
      th.setAttribute('data-label', label);
      th.textContent = label + (state.sort === th.getAttribute('data-sort') ? (state.dir === 1 ? ' ↑' : ' ↓') : '');
    });
  }

  // ---------------------------------------------------------- detail

  var drawer = document.getElementById('drawer');

  function partRow(label, frac, value) {
    var pct = Math.max(0, Math.min(1, frac)) * 100;
    return '<div class="part"><span>' + esc(label) + '</span>' +
      '<span class="bar"><i style="width:' + pct.toFixed(1) + '%"></i></span>' +
      '<span class="val">' + esc(value) + '</span></div>';
  }

  function renderDrawer() {
    var r = null;
    rows.forEach(function (x) { if (x.slug === state.detail) r = x; });
    if (!r) { drawer.innerHTML = ''; return; }
    var sub = [
      r.category || 'Uncategorised',
      r.chains.join(', '),
      r.listed_at ? 'tracked since ' + r.listed_at : 'no listing date in the snapshot',
      r.on_watchlist ? 'on the snapshot watchlist' : 'below the watchlist floor',
      'records no token',
    ].join(' · ');
    var growthLabel = 'Growth adj (7d ' + fmtPct(r.change_7d) + ')';
    var maturityLabel = 'Maturity adj (' + (r.age_days === null ? 'age not dated, 300d assumed' : 'age ' + r.age_days + 'd') + ')';
    var breadthLabel = 'Breadth adj (' + r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains') + ')';
    drawer.innerHTML =
      '<div class="drawer"><div class="drawer-head"><h2>#' + r.rank + ' ' + esc(r.name) + '</h2>' +
      '<span class="sub">' + esc(sub) + '</span>' +
      '<button class="close" id="close-detail" type="button">Close</button></div>' +
      '<div class="drawer-cols"><div><h3>Why this value</h3>' +
      partRow('TVL', r.tvl_usd / maxTvl, fmtUsd(r.tvl_usd)) +
      partRow('Category multiple', r.category_multiple / 4, r.category_multiple.toFixed(4) + '×') +
      partRow(growthLabel, (r.growth_adj - 0.55) / 1.05, r.growth_adj.toFixed(4) + '×') +
      partRow(maturityLabel, r.maturity_adj / 1.22, r.maturity_adj.toFixed(4) + '×') +
      partRow(breadthLabel, r.breadth_adj / 1.15, r.breadth_adj.toFixed(4) + '×') +
      '<div class="implied">Implied value ' + fmtFull(r.implied_value_usd) + '</div>' +
      '<p>Signal: ' + badge(r.confidence) + '</p></div>' +
      '<div><h3>The farm plan</h3><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol></div></div></div>';
    document.getElementById('close-detail').addEventListener('click', function () {
      state.detail = null;
      renderDrawer();
    });
  }

  function toggleDetail(slug, scroll) {
    state.detail = state.detail === slug ? null : slug;
    renderDrawer();
    if (scroll && state.detail) drawer.scrollIntoView({ block: 'start' });
  }

  // ---------------------------------------------------------- wiring

  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  document.getElementById('category').addEventListener('change', function (e) { state.category = e.target.value; renderBoard(); });
  document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
  document.getElementById('watch').addEventListener('change', function (e) { state.watch = e.target.checked; renderBoard(); });
  Array.prototype.forEach.call(app.querySelectorAll('th.sortable'), function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; }
      renderBoard();
    });
  });

  renderBoard();
  renderDrawer();
})();
