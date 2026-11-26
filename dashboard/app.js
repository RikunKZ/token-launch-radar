// Launch Radar dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and renders the
// ranked board with filters and sorting, a per-protocol detail drawer that shows the model's own
// arithmetic and the protocol's farm plan, the calibration set of already-launched protocols, and
// the records the radar set aside as not launch candidates. No network: every byte is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('app');
  app.setAttribute('aria-busy', 'false');
  var meta = DATA.meta;

  var params = new URLSearchParams(location.search);
  var state = {
    q: params.get('q') || '',
    category: params.get('category') || 'all',
    chain: params.get('chain') || 'all',
    watch: params.get('watch') === '1',
    sort: params.get('sort') || 'rank',
    selected: params.get('detail') || null,
  };

  var fmtUsd = function (n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  };
  var fmtPct = function (n) {
    if (n === null || n === undefined) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  };
  var fmtAge = function (days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return Math.round(days) + ' days';
  };
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  function append(parent) {
    for (var i = 1; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) parent.appendChild(x); });
      else parent.appendChild(c);
    }
    return parent;
  }

  // ---- Header -------------------------------------------------------------
  var header = el('header', 'top');
  var logo = el('div', 'logo');
  append(logo, el('div', 'radar-dot'));
  var titleBox = el('div');
  var h1 = el('h1');
  append(h1, document.createTextNode('Launch Radar '), el('span', 'thin', '— token launch radar'));
  append(titleBox, h1, el('p', 'tagline',
    'Every protocol in the snapshot that records no token, priced by what its launched peers are worth — and a farm plan for each.'));
  append(logo, titleBox);
  var stats = el('div', 'stats');
  [
    [String(meta.protocols), 'protocols scanned'],
    [String(meta.board_rows), 'launch candidates'],
    [String(meta.watchlist) + ' / ' + String(meta.watchlist), 'watchlist covered'],
    [meta.as_of, 'snapshot date'],
  ].forEach(function (pair) {
    var s = el('div', 'stat');
    append(s, el('b', null, pair[0]), el('span', null, pair[1]));
    stats.appendChild(s);
  });
  append(header, logo, stats);
  app.appendChild(header);

  // ---- Model strip ----------------------------------------------------------
  var strip = el('div', 'model-strip');
  var formula = el('span', 'formula');
  formula.innerHTML = 'implied value = TVL &times; <em>category multiple</em> &times; growth adj &times; maturity adj &times; breadth adj';
  var calNote = el('span', null,
    'Multiples are measured from this snapshot\u2019s ' + meta.categories.reduce(function (a, c) { return a + c.traded_protocols; }, 0) +
    ' launched protocols (global median ' + meta.global_median.toFixed(2) + '\u00d7 TVL). Model ' + meta.model_version + '.');
  append(strip, formula, calNote);
  app.appendChild(strip);

  // ---- Toolbar --------------------------------------------------------------
  var toolbar = el('div', 'toolbar');
  var search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search name or slug\u2026';
  search.value = state.q;
  search.addEventListener('input', function () { state.q = search.value; renderBoard(); });
  var catSel = document.createElement('select');
  var chainSel = document.createElement('select');
  function fillSelect(sel, values, allLabel, current) {
    sel.innerHTML = '';
    var all = document.createElement('option');
    all.value = 'all'; all.textContent = allLabel;
    sel.appendChild(all);
    values.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v; o.textContent = v;
      sel.appendChild(o);
    });
    sel.value = current;
  }
  var cats = [];
  var chains = [];
  DATA.rows.forEach(function (r) {
    if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  cats.sort(); chains.sort();
  fillSelect(catSel, cats, 'All categories', state.category);
  fillSelect(chainSel, chains, 'All chains', state.chain);
  catSel.addEventListener('change', function () { state.category = catSel.value; renderBoard(); });
  chainSel.addEventListener('change', function () { state.chain = chainSel.value; renderBoard(); });
  var watchLabel = el('label', 'check');
  var watchBox = document.createElement('input');
  watchBox.type = 'checkbox'; watchBox.checked = state.watch;
  watchBox.addEventListener('change', function () { state.watch = watchBox.checked; renderBoard(); });
  append(watchLabel, watchBox, document.createTextNode('Watchlist only (TVL \u2265 $50M, records no token)'));
  var count = el('span', 'count');
  append(toolbar, search, catSel, chainSel, watchLabel, count);
  app.appendChild(toolbar);

  // ---- Board ------------------------------------------------------------------
  var drawerWrap = el('div');
  app.appendChild(drawerWrap);
  var boardWrap = el('div');
  app.appendChild(boardWrap);

  var SORTS = {
    rank: function (a, b) { return a.rank - b.rank; },
    tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
    growth: function (a, b) { return (b.change_7d || -999) - (a.change_7d || -999); },
    age: function (a, b) { return (b.model.age_days || -1) - (a.model.age_days || -1); },
    multiple: function (a, b) { return b.model.category_multiple - a.model.category_multiple; },
  };
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.watch && !r.on_watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    rows.sort(SORTS[state.sort] || SORTS.rank);
    return rows;
  }
  function confBadge(c) {
    if (c === 'High') return '<span class="badge high">High confidence</span>';
    if (c === 'Medium') return '<span class="badge med">Medium</span>';
    return '<span class="badge spec">Speculative</span>';
  }
  function renderBoard() {
    var rows = visibleRows();
    count.textContent = rows.length + ' of ' + DATA.rows.length + ' candidates';
    boardWrap.innerHTML = '';
    var table = el('table', 'board');
    var thead = el('thead');
    var trh = el('tr');
    var cols = [
      ['rank', '#'], ['rank', 'Protocol'], ['rank', 'Category'], ['tvl', 'TVL'],
      ['growth', '7d'], ['age', 'Age'], ['multiple', 'Multiple'], ['rank', 'Implied value'], ['rank', 'Signal'],
    ];
    cols.forEach(function (pair) {
      var th = el('th', state.sort === pair[0] && pair[1] !== 'Protocol' && pair[1] !== 'Category' && pair[1] !== 'Signal' ? 'sorted' : '', pair[1]);
      th.addEventListener('click', function () { state.sort = pair[0]; renderBoard(); });
      trh.appendChild(th);
    });
    thead.appendChild(trh);
    table.appendChild(thead);
    var tbody = el('tbody');
    rows.forEach(function (r) {
      var tr = el('tr', state.selected === r.slug ? 'selected' : '');
      tr.addEventListener('click', function () {
        state.selected = state.selected === r.slug ? null : r.slug;
        renderBoard(); renderDrawer(true);
      });
      var nameCell = el('td');
      append(nameCell, el('div', 'name', r.name), el('div', 'slug', r.slug));
      var catCell = el('td');
      catCell.appendChild(el('span', 'cat', r.category || 'Uncategorised'));
      if (r.on_watchlist) { catCell.appendChild(document.createTextNode(' ')); catCell.appendChild(el('span', 'badge wl', 'WATCHLIST')); }
      var growth = el('td', r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg'), fmtPct(r.change_7d));
      var sig = el('td');
      sig.innerHTML = confBadge(r.confidence);
      append(tr,
        el('td', null, String(r.rank)), nameCell, catCell,
        el('td', null, fmtUsd(r.tvl_usd)), growth,
        el('td', null, fmtAge(r.model.age_days)),
        el('td', null, r.model.category_multiple.toFixed(2) + '\u00d7'),
        el('td', 'implied', fmtUsd(r.implied_value_usd)), sig);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    boardWrap.appendChild(table);
    var note = el('p', null, 'Click any row for the model\u2019s arithmetic, the protocol\u2019s chains and its farm plan. Click a column heading to sort.');
    note.style.cssText = 'color:var(--muted);font-size:12.5px;margin:8px 2px 0';
    boardWrap.appendChild(note);
  }

  // ---- Detail drawer ------------------------------------------------------------
  function bar(pct) {
    var wrap = el('div', 'bar');
    var fill = el('i');
    fill.style.width = Math.max(2, Math.min(100, pct)) + '%';
    wrap.appendChild(fill);
    return wrap;
  }
  function kv(label, value) {
    var row = el('div', 'kv');
    append(row, el('span', null, label), el('b', null, value));
    return row;
  }
  function renderDrawer(scroll) {
    drawerWrap.innerHTML = '';
    if (!state.selected) return;
    var r = null;
    DATA.rows.forEach(function (x) { if (x.slug === state.selected) r = x; });
    if (!r) return;
    var d = el('div', 'drawer');
    var h = el('h2', null, r.name + ' — rank #' + r.rank);
    var sub = el('p', 'sub',
      (r.category || 'Uncategorised') + ' \u00b7 ' + r.chains.join(', ') + ' \u00b7 tracked since ' + (r.listed_at || 'unknown') +
      (r.on_watchlist ? ' \u00b7 on the house watchlist' : '') + ' \u00b7 records no token in the snapshot');
    var cols = el('div', 'cols');
    var left = el('div');
    append(left, el('h3', null, 'Why this value — the model\u2019s arithmetic'));
    append(left,
      kv('TVL (snapshot)', fmtUsd(r.tvl_usd)),
      kv('Category multiple (' + (r.category || 'Uncategorised') + ')', r.model.category_multiple.toFixed(2) + '\u00d7'),
      bar(r.model.category_multiple / 4 * 100),
      kv('Growth adj (7d ' + fmtPct(r.change_7d) + ')', r.model.growth_adj.toFixed(2) + '\u00d7'),
      bar((r.model.growth_adj - 0.55) / 1.05 * 100),
      kv('Maturity adj (age ' + fmtAge(r.model.age_days) + ')', r.model.maturity_adj.toFixed(2) + '\u00d7'),
      bar((r.model.maturity_adj - 0.72) / 0.5 * 100),
      kv('Breadth adj (' + r.chains.length + ' chains)', r.model.breadth_adj.toFixed(2) + '\u00d7'),
      kv('Implied value', fmtUsd(r.implied_value_usd)),
      kv('Confidence', r.confidence));
    var right = el('div');
    append(right, el('h3', null, 'Farm plan — what to do, what it costs, how long it takes'));
    var plan = el('ol', 'plan');
    r.farm_steps.forEach(function (s) { plan.appendChild(el('li', null, s)); });
    right.appendChild(plan);
    append(cols, left, right);
    var closeRow = el('div', 'close-row');
    var closeBtn = el('button', 'linkish', 'Close detail');
    closeBtn.addEventListener('click', function () { state.selected = null; renderBoard(); renderDrawer(); });
    closeRow.appendChild(closeBtn);
    append(d, h, sub, cols, closeRow);
    drawerWrap.appendChild(d);
    if (scroll && d.scrollIntoView) d.scrollIntoView({ block: 'start' });
  }

  // ---- Below the board: calibration set, excluded, multiples ---------------------
  function miniTable(headers, rowsHtml) {
    var t = el('table', 'mini');
    var thead = el('thead');
    var trh = el('tr');
    headers.forEach(function (x) { trh.appendChild(el('th', null, x)); });
    thead.appendChild(trh);
    t.appendChild(thead);
    var tbody = el('tbody');
    rowsHtml.forEach(function (cells) {
      var tr = el('tr');
      cells.forEach(function (c) { tr.appendChild(el('td', null, c)); });
      tbody.appendChild(tr);
    });
    t.appendChild(tbody);
    return t;
  }
  var liveSec = el('section', 'below');
  append(liveSec, el('h2', null, 'Already launched — the calibration set'),
    el('p', 'note', 'These protocols\u2019 tokens already trade, so they are never ranked. Their market-cap-to-TVL ratios are what the radar measures its category multiples from; the board above is priced with the same yardstick.'));
  liveSec.appendChild(miniTable(['Protocol', 'Symbol', 'Category', 'TVL', 'Market cap', 'Mcap / TVL'],
    DATA.live.map(function (l) { return [l.name, l.symbol || '—', l.category || '—', fmtUsd(l.tvl_usd), fmtUsd(l.mcap_usd), l.mcap_tvl.toFixed(2) + '\u00d7']; })));
  app.appendChild(liveSec);

  var exclSec = el('section', 'below');
  append(exclSec, el('h2', null, 'Set aside — records no token, but not a launch candidate'),
    el('p', 'note', 'Recording no token is not the same as having one to launch. Wrapped, staked and bridged products ride on a parent whose token already trades, and exchange books are not protocols. The radar names every record it set aside, with its reason — ' + DATA.excluded.length + ' of ' + meta.pre_token + ' pre-token records.'));
  var top = DATA.excluded.slice(0, 15);
  var exclTable = miniTable(['Protocol', 'TVL', 'Why it is set aside'],
    top.map(function (e) { return [e.name, fmtUsd(e.tvl_usd), e.reason]; }));
  exclTable.className = 'mini excl';
  exclSec.appendChild(exclTable);
  if (DATA.excluded.length > 15) {
    var det = el('details', 'more');
    var sum = el('summary', null, 'Show all ' + DATA.excluded.length + ' set-aside records');
    det.appendChild(sum);
    var rest = miniTable(['Protocol', 'TVL', 'Why it is set aside'],
      DATA.excluded.slice(15).map(function (e) { return [e.name, fmtUsd(e.tvl_usd), e.reason]; }));
    rest.className = 'mini excl';
    det.appendChild(rest);
    exclSec.appendChild(det);
  }
  app.appendChild(exclSec);

  var calSec = el('section', 'below');
  append(calSec, el('h2', null, 'Measured multiples by category'),
    el('p', 'note', 'Median market cap per dollar of TVL among launched protocols in the snapshot, shrunk toward the global median (' + meta.global_median.toFixed(2) + '\u00d7) by sample size, so a category with two traded names cannot price a board on noise.'));
  calSec.appendChild(miniTable(['Category', 'Launched protocols', 'Raw median', 'Multiple used'],
    meta.categories.map(function (c) { return [c.category, String(c.traded_protocols), c.raw_median.toFixed(2) + '\u00d7', c.multiple.toFixed(2) + '\u00d7']; })));
  app.appendChild(calSec);

  var footer = el('footer');
  var f1 = el('div', 'formula', 'implied = TVL \u00d7 category multiple \u00d7 clamp(1 + clamp(7d, \u221250, 150)/100 \u00d7 0.40) \u00d7 (0.72 + 0.50 \u00d7 min(age, 1460d)/1460d) \u00d7 (1 + 0.025 \u00d7 min(chains\u22121, 6))');
  var f2 = el('p', null, 'An implied value is this entry\u2019s own claim about what a token would be worth if the protocol\u2019s record stayed as it is — not a prediction that a token will be issued. "Records no token" describes the snapshot\u2019s record, never the protocol. Snapshot: DefiLlama via make.fun, ' + meta.as_of + '.');
  append(footer, f1, f2);
  app.appendChild(footer);

  renderBoard();
  renderDrawer();
})();
