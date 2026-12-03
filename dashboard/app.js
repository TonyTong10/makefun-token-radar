// Token Radar dashboard. Reads window.RADAR (data.js, written by main.ts beside
// dashboard/) and renders the ranked board, filters, a per-protocol detail drawer
// and a model sandbox. The page carries its own copy of the model arithmetic:
// at the published constants it reproduces board.json's implied values exactly,
// and the sandbox sliders reprice the board live from the same raw inputs.
// No network: every byte shown comes from data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;

  var state = {
    q: '', category: 'all', chain: 'all', minTvl: 0, watchOnly: false,
    sort: 'implied', selected: null,
    growthWeight: DATA.model.growth_weight,
    shrinkK: DATA.model.shrink_k,
    ageWeight: DATA.model.age_range,
  };

  // --- formatting ---------------------------------------------------------
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // --- the model, mirrored from lib/model.ts -------------------------------
  var M = DATA.model;
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  // Category peer medians are in data.js; the applied multiple is recomputed
  // here so the shrinkage slider moves it exactly as scoreProtocol would.
  var peerByCat = {};
  DATA.category_peers.forEach(function (c) { peerByCat[c.category] = c; });
  function peerMultiple(category, shrinkK) {
    var entry = peerByCat[category || 'Uncategorised'];
    var globalMedian = DATA.global_median_multiple;
    if (!entry || entry.peers === 0 || entry.median_multiple === null) {
      return clamp(globalMedian, M.multiple_floor, M.multiple_cap);
    }
    var shrunk = (entry.peers * entry.median_multiple + shrinkK * globalMedian) / (entry.peers + shrinkK);
    return clamp(shrunk, M.multiple_floor, M.multiple_cap);
  }

  function reprice(row) {
    var multiple = peerMultiple(row.category, state.shrinkK);
    var growthPct = clamp(row.change_7d === null ? 0 : row.change_7d, M.growth_floor, M.growth_cap);
    var growthAdj = 1 + (growthPct / 100) * state.growthWeight;
    var ageForModel = clamp(row.age_days === null ? M.unknown_age_days : row.age_days, 0, M.age_days_cap);
    var ageAdj = (1 - state.ageWeight) + (ageForModel / M.age_days_cap) * state.ageWeight;
    var breadthAdj = 1 + M.breadth_per_chain * Math.min(Math.max(row.chains.length - 1, 0), M.breadth_max_chains);
    return {
      multiple: multiple, growthAdj: growthAdj, ageAdj: ageAdj, breadthAdj: breadthAdj,
      implied: Math.max(1, Math.round(row.tvl_usd * multiple * growthAdj * ageAdj * breadthAdj)),
    };
  }

  function isPublished() {
    return state.growthWeight === M.growth_weight && state.shrinkK === M.shrink_k && state.ageWeight === M.age_range;
  }

  // --- header, stats, footer ----------------------------------------------
  document.getElementById('meta').innerHTML =
    'snapshot ' + esc(DATA.as_of) + '<br>' + esc(DATA.source);
  document.getElementById('model-version').textContent = 'model ' + DATA.model_version;

  var topRow = DATA.rows[0];
  document.getElementById('stats').innerHTML = [
    ['Protocols ranked', String(DATA.board_size), DATA.watchlist_size + ' watchlist + ' + DATA.early_size + ' early finds'],
    ['Total implied value', fmtUsd(DATA.total_implied_usd), 'sum of the board, at published weights'],
    ['Global peer multiple', DATA.global_median_multiple.toFixed(3) + '×', 'median mcap/TVL of ' + DATA.traded_peer_count + ' traded protocols'],
    ['Top of the board', topRow ? esc(topRow.name) : 'n/a', topRow ? fmtUsd(topRow.implied_value_usd) + ' implied on ' + fmtUsd(topRow.tvl_usd) + ' TVL' : ''],
  ].map(function (s) {
    return '<div class="stat"><div class="k">' + s[0] + '</div><div class="v">' + s[1] + '</div><div class="s">' + s[2] + '</div></div>';
  }).join('');

  document.getElementById('foot').textContent =
    'Token Radar · model ' + DATA.model_version + ' · snapshot ' + DATA.as_of + ' · ' + DATA.source +
    ' · implied values are this entry’s model output, not a prediction that a token will be issued.';

  // --- peer table -----------------------------------------------------------
  document.getElementById('peer-table').innerHTML =
    '<div class="table-wrap"><table><thead><tr><th>Category</th><th class="num">Traded peers</th>' +
    '<th class="num">Median mcap/TVL</th><th class="num">Applied (shrunk)</th></tr></thead><tbody>' +
    DATA.category_peers.map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.peers + '</td><td class="num">' +
        (c.median_multiple === null ? '—' : c.median_multiple.toFixed(3) + '×') + '</td><td class="num">' +
        c.applied_multiple.toFixed(3) + '×</td></tr>';
    }).join('') + '</tbody></table></div>';

  // --- filters ---------------------------------------------------------------
  var catSel = document.getElementById('cat');
  var cats = ['all'].concat(DATA.category_peers.map(function (c) { return c.category; }));
  catSel.innerHTML = cats.map(function (c) {
    return '<option value="' + esc(c) + '">' + (c === 'all' ? 'All categories' : esc(c)) + '</option>';
  }).join('');

  var chainSel = document.getElementById('chain');
  var chainSet = {};
  DATA.rows.forEach(function (r) { r.chains.forEach(function (c) { chainSet[c] = true; }); });
  chainSel.innerHTML = ['all'].concat(Object.keys(chainSet).sort()).map(function (c) {
    return '<option value="' + esc(c) + '">' + (c === 'all' ? 'All chains' : esc(c)) + '</option>';
  }).join('');

  function visibleRows() {
    var rows = DATA.rows.map(function (r) {
      var p = reprice(r);
      return { row: r, implied: p.implied, multiple: p.multiple, growthAdj: p.growthAdj, ageAdj: p.ageAdj, breadthAdj: p.breadthAdj };
    });
    rows = rows.filter(function (x) {
      var r = x.row;
      if (state.watchOnly && !r.on_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (state.q) {
        var hay = (r.name + ' ' + r.slug).toLowerCase();
        if (hay.indexOf(state.q.toLowerCase()) === -1) return false;
      }
      return true;
    });
    var key = {
      implied: function (x) { return x.implied; },
      tvl: function (x) { return x.row.tvl_usd; },
      growth: function (x) { return x.row.change_7d === null ? -Infinity : x.row.change_7d; },
      age: function (x) { return x.row.age_days === null ? -1 : x.row.age_days; },
      multiple: function (x) { return x.multiple; },
    }[state.sort];
    rows.sort(function (a, b) { return key(b) - key(a) || a.row.rank - b.row.rank; });
    return rows;
  }

  // --- board render ------------------------------------------------------------
  var body = document.getElementById('board-body');
  function renderBoard() {
    var rows = visibleRows();
    var maxImplied = rows.length ? Math.max.apply(null, rows.map(function (x) { return x.implied; })) : 1;
    body.innerHTML = rows.map(function (x) {
      var r = x.row;
      var pct = Math.max(2, Math.round((x.implied / maxImplied) * 100));
      var growthCls = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg');
      return '<tr data-slug="' + esc(r.slug) + '"' + (state.selected === r.slug ? ' class="selected"' : '') + '>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + (r.on_watchlist ? '<span class="wtag">WATCHLIST</span>' : '') +
        '<div class="pslug">' + esc(r.slug) + '</div></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '')) + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num ' + growthCls + '">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num">' + x.multiple.toFixed(3) + '×</td>' +
        '<td class="num">' + fmtUsd(x.implied) + '<div class="bar"><i style="width:' + pct + '%"></i></div></td>' +
        '<td><button type="button" class="detail-btn" data-detail="' + esc(r.slug) + '">Detail</button></td>' +
        '</tr>';
    }).join('');
    document.getElementById('board-count').textContent = rows.length + ' of ' + DATA.board_size + ' shown';
    document.getElementById('board-note').textContent = isPublished()
      ? 'Ranks and values are board.json’s, at the published model weights. Click a row for the full breakdown and farm plan.'
      : 'Sandbox weights differ from the published model: values are repriced live, ranks still show board.json’s order.';
    document.getElementById('sb-note').textContent = isPublished()
      ? 'At these settings the page reproduces board.json exactly — same arithmetic, same numbers.'
      : 'Sandbox active: growth ' + state.growthWeight.toFixed(2) + ', shrinkage k ' + state.shrinkK + ', age weight ' + state.ageWeight.toFixed(2) + '. Reset returns to the published model.';
  }

  // --- live section --------------------------------------------------------------
  document.getElementById('live-body').innerHTML = DATA.live.map(function (r) {
    var growthCls = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg');
    return '<tr><td><span class="pname">' + esc(r.name) + '</span><div class="pslug">' + esc(r.slug) + '</div></td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td>' + esc(r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '')) + '</td>' +
      '<td class="num">' + fmtUsd(r.tvl_usd) + '</td><td class="num">' + fmtUsd(r.mcap_usd) + '</td>' +
      '<td class="num">' + r.multiple.toFixed(3) + '×</td>' +
      '<td class="num ' + growthCls + '">' + fmtPct(r.change_7d) + '</td></tr>';
  }).join('');

  // --- detail drawer ---------------------------------------------------------------
  var drawer = document.getElementById('drawer');
  var scrim = document.getElementById('scrim');
  function openDetail(slug) {
    var r = null;
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) r = DATA.rows[i];
    if (!r) return;
    state.selected = slug;
    var p = reprice(r);
    var peer = peerByCat[r.category || 'Uncategorised'];
    var breakdown =
      'TVL                ' + usd.format(r.tvl_usd) + '\n' +
      '× peer multiple    ' + p.multiple.toFixed(4) + '  (' + (peer && peer.peers ? peer.peers + ' traded peers, median ' + (peer.median_multiple === null ? 'n/a' : peer.median_multiple.toFixed(3) + '×') : 'no traded peers, global median') + ')\n' +
      '× growth adj       ' + p.growthAdj.toFixed(4) + '  (7d ' + fmtPct(r.change_7d) + ')\n' +
      '× age adj          ' + p.ageAdj.toFixed(4) + '  (age ' + fmtAge(r.age_days) + ')\n' +
      '× breadth adj      ' + p.breadthAdj.toFixed(4) + '  (' + r.chains.length + ' chains)\n' +
      '= implied value    ' + usd.format(p.implied) + (isPublished() ? '  (board.json rank #' + r.rank + ')' : '  (sandbox; board.json says ' + usd.format(r.implied_value_usd) + ', rank #' + r.rank + ')');
    document.getElementById('drawer-body').innerHTML =
      '<h2>' + esc(r.name) + (r.on_watchlist ? '<span class="wtag">WATCHLIST</span>' : '') + '</h2>' +
      '<p class="pslug">' + esc(r.slug) + ' · rank #' + r.rank + ' of ' + DATA.board_size + '</p>' +
      '<div class="kv">' +
      '<div><div class="k">Implied value</div><div class="v">' + fmtUsd(p.implied) + '</div></div>' +
      '<div><div class="k">TVL</div><div class="v">' + fmtUsd(r.tvl_usd) + '</div></div>' +
      '<div><div class="k">Category</div><div class="v">' + esc(r.category || '—') + '</div></div>' +
      '<div><div class="k">7d TVL change</div><div class="v">' + fmtPct(r.change_7d) + '</div></div>' +
      '<div><div class="k">Listed</div><div class="v">' + esc(r.listed_at || 'unknown') + ' (' + fmtAge(r.age_days) + ')</div></div>' +
      '<div><div class="k">Chains</div><div class="v">' + esc(r.chains.join(', ') || '—') + '</div></div>' +
      '</div>' +
      '<h3>Price breakdown</h3><div class="breakdown">' + esc(breakdown) + '</div>' +
      '<h3 style="margin-top:16px">Farm plan</h3>' +
      '<ol class="steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<p class="note">The plan is generated from this protocol’s own record — category, chains, TVL and age. ' +
      'It is a starting position, not financial advice; size it to what you can afford to leave untouched.</p>';
    drawer.hidden = false;
    scrim.hidden = false;
    renderBoard();
  }
  function closeDetail() {
    drawer.hidden = true;
    scrim.hidden = true;
    state.selected = null;
    renderBoard();
  }
  document.getElementById('drawer-close').addEventListener('click', closeDetail);
  scrim.addEventListener('click', closeDetail);
  body.addEventListener('click', function (ev) {
    var btn = ev.target.closest('[data-detail]');
    var tr = ev.target.closest('tr[data-slug]');
    if (btn) openDetail(btn.getAttribute('data-detail'));
    else if (tr) openDetail(tr.getAttribute('data-slug'));
  });

  // --- controls ---------------------------------------------------------------------
  document.getElementById('q').addEventListener('input', function (ev) { state.q = ev.target.value; renderBoard(); });
  catSel.addEventListener('change', function (ev) { state.category = ev.target.value; renderBoard(); });
  chainSel.addEventListener('change', function (ev) { state.chain = ev.target.value; renderBoard(); });
  document.getElementById('min-tvl').addEventListener('change', function (ev) { state.minTvl = Number(ev.target.value); renderBoard(); });
  document.getElementById('watch-only').addEventListener('change', function (ev) { state.watchOnly = ev.target.checked; renderBoard(); });
  document.getElementById('sort').addEventListener('change', function (ev) { state.sort = ev.target.value; renderBoard(); });

  var sbGrowth = document.getElementById('sb-growth');
  var sbShrink = document.getElementById('sb-shrink');
  var sbAge = document.getElementById('sb-age');
  function syncSandbox() {
    sbGrowth.value = state.growthWeight;
    sbShrink.value = state.shrinkK;
    sbAge.value = state.ageWeight;
    document.getElementById('sb-growth-val').textContent = state.growthWeight.toFixed(2);
    document.getElementById('sb-shrink-val').textContent = String(state.shrinkK);
    document.getElementById('sb-age-val').textContent = state.ageWeight.toFixed(2);
  }
  sbGrowth.addEventListener('input', function (ev) { state.growthWeight = Number(ev.target.value); syncSandbox(); renderBoard(); });
  sbShrink.addEventListener('input', function (ev) { state.shrinkK = Number(ev.target.value); syncSandbox(); renderBoard(); });
  sbAge.addEventListener('input', function (ev) { state.ageWeight = Number(ev.target.value); syncSandbox(); renderBoard(); });
  document.getElementById('sb-reset').addEventListener('click', function () {
    state.growthWeight = M.growth_weight; state.shrinkK = M.shrink_k; state.ageWeight = M.age_range;
    syncSandbox(); renderBoard();
  });

  // --- deep links for screenshots: #detail=<slug>, #cat=<category>, #watch=1, #scroll=board ---
  function applyHash() {
    var h = window.location.hash.replace(/^#/, '');
    var scrollToBoard = false;
    h.split('&').forEach(function (part) {
      var kv = part.split('=');
      if (kv[0] === 'cat') { state.category = decodeURIComponent(kv[1] || 'all'); catSel.value = state.category; }
      if (kv[0] === 'watch') { state.watchOnly = kv[1] === '1'; document.getElementById('watch-only').checked = state.watchOnly; }
      if (kv[0] === 'scroll' && kv[1] === 'board') scrollToBoard = true;
      if (kv[0] === 'detail' && kv[1]) setTimeout(function () { openDetail(decodeURIComponent(kv[1])); }, 60);
    });
    renderBoard();
    if (scrollToBoard) {
      setTimeout(function () { document.getElementById('board-panel').scrollIntoView(); }, 80);
    }
  }

  syncSandbox();
  renderBoard();
  applyHash();
})();
