// LLRP Solver web front end. Runs entirely in the browser: solver jobs go to worker.js (WebAssembly).
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  /* a gap in percent with d decimals; a value that rounds to zero is shown as 0 (a best known value rounded to
     2 decimals can put a run a hair below it, which would otherwise read -0.000 %) */
  const pct = (v, d) => { const s = v.toFixed(d); return /^-0\.?0*$/.test(s) ? s.slice(1) : s; };
  const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
  // Operator presets: the operators each cited paper describes exactly (Learn page, section 6).
  // "All papers" is the union of those sets. Approximate counterparts (ds, oropt2) are not included.
  const OM_PRESET = ['relocate', 'swap11', '2opt', '2opt*', 'swap21', 'swap22', 'dexch', 'rdepot'];
  const LIT_PRESETS = [
    { key: 'mjl2016', label: 'MJL16', cite: 'Moshref-Javadi and Lee (2016)', ops: ['relocate', 'swap11', '2opt', '2opt*'] },
    { key: 'ng2022',  label: 'NG22',  cite: 'Nucamendi-Guillén et al. (2022)', ops: ['relocate', 'swap11', '2opt'] },
    { key: 'om2023',  label: 'OM23',  cite: 'Osorio-Mora, Rey, Toth and Vigo (2023, ITOR)', ops: OM_PRESET },
    { key: 'om2023a', label: 'OM23a', cite: 'Osorio-Mora, Escobar and Toth (2023, COR)', ops: OM_PRESET },
    { key: 'zou2024', label: 'Z24',   cite: 'Zou, Hao and Wu (2024)', ops: ['relocate', 'swap11', 'swap21', 'swap22', '2opt', '2opt*', 'swapstar'] },
    { key: 'union',   label: 'All papers', cite: 'all five papers together', ops: ['relocate', 'swap11', 'swap21', 'swap22', '2opt', '2opt*', 'swapstar', 'dexch', 'rdepot'] },
  ];

  const S = {
    instances: [],
    llrp: null,          // methods.json: llrp_fast entry
    methods: [],         // methods.json: metaheuristics
    llrpOps: [],         // operators.json: llrp_ops
    metaOps: [],         // operators.json: meta_named
    presets: {},         // operators.json: presets
    inst: null,          // selected instance record
    algo: 'grasp',
    fields: [],          // parameter inputs for the current algorithm
    budget: null,        // budget field (metaheuristics only)
    opChecks: [],       // llrp_fast operator checkboxes
    metaChecks: [],     // metaheuristic operator checkboxes
    worker: null,
    pending: null,
    running: false,
    cancelled: false,
    results: [],
    logs: [],
  };
  window.LLRPApp = { state: S, parseRoutes: (t, g) => parseRoutes(t, g) };   // for the exact-solution card (js/exact-ui.js)

  // ---------- small helpers ----------
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const k of Object.keys(attrs || {})) {
      const v = attrs[k];
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    }
    for (const c of kids) if (c != null) n.append(c);
    return n;
  }
  function fmtSec(s) {
    if (!isFinite(s)) return '-';
    if (s < 60) return s.toFixed(1) + ' s';
    if (s < 3600) return (s / 60).toFixed(1) + ' min';
    return (s / 3600).toFixed(2) + ' h';
  }
  function intIn(v, lo, hi) {
    const x = Number(v);
    return (Number.isInteger(x) && x >= lo && x <= hi) ? x : null;
  }
  function numIn(v, lo, hi) {
    const x = Number(v);
    return (isFinite(x) && x >= lo && x <= hi) ? x : null;
  }
  // Native metaheuristics: 'time' sizes the budget to the time target, 'fixed' uses the budget field.
  function isTimeMode() { return S.algo !== 'llrp_fast' && $('mode-select').value === 'time'; }
  function applyMode() {
    const isLLRP = S.algo === 'llrp_fast';
    $('mode-field').hidden = isLLRP;
    $('time-field').hidden = !(isLLRP || isTimeMode());
    $('time-label').textContent = isLLRP ? 'Time limit per run (seconds)' : 'Time per run (seconds)';
    if (S.budget) {
      S.budget.input.disabled = isTimeMode();
      S.budget.input.title = isTimeMode() ? 'Set automatically in time-target mode (switch to Fixed budget to enter it)' : '';
    }
  }
  function status(text, bad) {
    const s = $('status');
    s.textContent = text;
    s.classList.toggle('error', !!bad);
  }
  function parseCost(out) {
    const m = /^(?:final_cost|bestz)\s+(\S+)/m.exec(out);
    return m ? parseFloat(m[1]) : NaN;
  }
  function lastLine(out) {
    const lines = (out || '').trim().split('\n');
    const s = lines[lines.length - 1] || '';
    return s.length > 120 ? s.slice(0, 117) + '...' : s;
  }
  function methodById(id) {
    return S.methods.find((m) => m.id === id);
  }
  function download(name, text, mime) {
    track('download-llrp-' + (/template/.test(name) ? 'template' : /_log/.test(name) ? 'log' : name.split('.').pop()));
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- instance handling ----------
  const EXAMPLE_NAME = 'Demo-8';
  const EXAMPLE_INST = [
    'LLRP_INSTANCE 1', 'name Demo-8', 'n 8', 'm 3', 'Q 20', 'Nv 3', 'Ng 2',
    'depots', '10 10', '50 10', '30 50',
    'customers', '12 25 5', '18 40 8', '35 30 6', '42 22 7', '55 35 9', '28 18 4', '8 45 6', '47 48 5',
  ].join('\n') + '\n';
  function parseInstance(text) {
    const lines = text.split(/\r?\n/).map((s) => s.trim());
    if (!/^LLRP_INSTANCE\b/.test(lines[0] || '')) return { error: 'The first line must be "LLRP_INSTANCE 1".' };
    const head = {};
    let i = 1;
    for (; i < lines.length; i++) {
      const t = lines[i];
      if (!t) continue;
      if (t === 'depots') break;
      const sp = t.split(/\s+/);
      if (sp.length < 2) return { error: 'Malformed header line: "' + t + '".' };
      head[sp[0]] = sp.slice(1).join(' ');
    }
    if (i >= lines.length) return { error: 'Missing "depots" section.' };
    const n = parseInt(head.n, 10), m = parseInt(head.m, 10), Q = parseFloat(head.Q);
    if (!(n > 0) || !(m > 0) || !(Q > 0)) return { error: 'The header must give positive n, m and Q.' };
    const NvH = parseInt(head.Nv, 10), NgH = parseInt(head.Ng, 10);
    if (!(NvH > 0)) return { error: 'The header needs a line "Nv" with the number of vehicles, for example "Nv 3".' };
    if (!(NgH > 0)) return { error: 'The header needs a line "Ng" with the maximum number of open depots, for example "Ng 2".' };
    if (NgH > m) return { error: 'Ng (maximum open depots, ' + NgH + ') cannot be larger than m (' + m + ').' };
    let depots = 0, customers = 0, section = 'depots';
    const geoDep = [], geoCus = [];
    for (i = i + 1; i < lines.length; i++) {
      const t = lines[i];
      if (!t) continue;
      if (t === 'customers') { section = 'customers'; continue; }
      const v = t.split(/\s+/);
      const need = section === 'depots' ? 2 : 3;
      if (v.length < need || v.slice(0, need).some((x) => !isFinite(Number(x)))) {
        return { error: 'Bad ' + section + ' line: "' + t + '".' };
      }
      if (section === 'depots') { depots++; geoDep.push([Number(v[0]), Number(v[1])]); }
      else { customers++; geoCus.push([Number(v[0]), Number(v[1]), Number(v[2])]); }
    }
    if (depots !== m) return { error: 'Expected ' + m + ' depot lines, found ' + depots + '.' };
    if (customers !== n) return { error: 'Expected ' + n + ' customer lines, found ' + customers + '.' };
    let totalDemand = 0;
    for (let k = 0; k < geoCus.length; k++) {
      const dem = geoCus[k][2];
      if (dem < 0) return { error: 'Customer ' + (k + 1) + ' has a negative demand (' + dem + ').' };
      if (dem > Q) return { error: 'Customer ' + (k + 1) + ' has demand ' + dem + ', larger than the vehicle capacity Q = ' + Q + '. No vehicle can serve it.' };
      totalDemand += dem;
    }
    if (totalDemand > NvH * Q) {
      return { error: 'Total demand ' + totalDemand + ' is larger than Nv x Q = ' + (NvH * Q) + '. Increase Nv or Q.' };
    }
    const bks = parseFloat(head.bks);
    return {
      rec: {
        name: head.name || 'Uploaded instance', family: 'uploaded', n, m, Q,
        Nv: head.Nv ? Number(head.Nv) : undefined,
        Ng: head.Ng ? Number(head.Ng) : undefined,
        bks: isFinite(bks) ? bks : NaN, text,
        geo: { depots: geoDep, customers: geoCus },
      },
    };
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  function sv(tag, attrs, text) {
    const n = document.createElementNS(SVG_NS, tag);
    for (const k of Object.keys(attrs || {})) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  }

  // Instance map in the style of the CLRP lab: customers as dots, candidate depots as squares.
  function drawInstMap(rec) {
    const box = $('inst-map');
    box.textContent = '';
    const geo = rec && rec.geo;
    if (!geo || !geo.customers.length) return;
    const W = 480, H = 300, P = 14;
    const pts = geo.customers.concat(geo.depots.map((d) => [d[0], d[1]]));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const sc = Math.min((W - 2 * P) / ((x1 - x0) || 1), (H - 2 * P) / ((y1 - y0) || 1));
    const ox = (W - (x1 - x0) * sc) / 2, oy = (H - (y1 - y0) * sc) / 2;
    const X = (v) => ox + (v - x0) * sc, Y = (v) => H - oy - (v - y0) * sc;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', rec.n + ' customers and ' + rec.m + ' candidate depots');
    svg.append(sv('rect', { x: 0, y: 0, width: W, height: H, rx: 6, class: 'map-bg' }));
    geo.customers.forEach((c, i) => {
      const dot = sv('circle', { cx: X(c[0]).toFixed(1), cy: Y(c[1]).toFixed(1), r: rec.n > 120 ? 2.2 : 3, class: 'map-cust' });
      dot.append(sv('title', {}, 'customer ' + (i + 1) + ', demand ' + c[2]));
      svg.append(dot);
    });
    geo.depots.forEach((d, i) => {
      const sq = sv('rect', { x: (X(d[0]) - 5).toFixed(1), y: (Y(d[1]) - 5).toFixed(1), width: 10, height: 10, class: 'map-depot' });
      sq.append(sv('title', {}, 'candidate depot ' + (i + 1)));
      svg.append(sq);
    });
    box.append(svg);
  }

  // Routes of the best run, from the solver's routes file (name,algo,seed,route,depot,customers,arrivals,length,load,latency,distance).
  const fmt2 = (v) => (isFinite(v) ? Number(v).toFixed(2) : '-');
  const ROUTE_PAL = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#7A5195', '#8C8C1F'];
  // Two formats: llrp_fast writes a CSV file; llrp_native prints one "rt_route" line per route.
  function parseRoutes(text, geo) {
    return (text || '').split(/\r?\n/).filter(Boolean).map((line) => {
      if (line.indexOf('rt_route ') === 0) {
        const t = line.split(/\s+/);
        const depot = Number(t[2]);
        const s = t.indexOf('seq'), l = t.indexOf('latency');
        const cust = t.slice(s + 1, l).map(Number);
        const load = geo ? cust.reduce((a, c) => a + geo.customers[c][2], 0) : NaN;
        return { rid: 0, depot, cust, n: cust.length, load, latency: Number(t[l + 1]), dist: NaN };
      }
      const f = line.split(',');
      if (f.length < 11) return null;
      return {
        rid: Number(f[3]), depot: Number(f[4]),
        cust: f[5].split('->').map((x) => Number(x.trim())),
        n: Number(f[7]), load: Number(f[8]), latency: Number(f[9]), dist: Number(f[10]),
      };
    }).filter(Boolean).map((r, i) => Object.assign(r, { rid: i + 1 }));      // numbered 1, 2, ... in the order the solver lists them
  }

  function drawRouteMap(results) {
    const box = $('route-map');
    const tbl = $('route-table');
    box.textContent = '';
    tbl.textContent = '';
    const geo = S.inst && S.inst.geo;
    const ok = results.filter((r) => r.ok && isFinite(r.cost) && r.routes);
    if (!ok.length || !geo) {
      box.append(el('p', { class: 'muted', text: 'No routes were returned by the solver for this run.' }));
      return;
    }
    const best = ok.reduce((a, b) => (b.cost < a.cost ? b : a));
    const routes = parseRoutes(best.routes, geo);
    if (!routes.length) return;
    const W = 480, H = 300, P = 14;
    const pts = geo.customers.map((c) => [c[0], c[1]]).concat(geo.depots);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const sc = Math.min((W - 2 * P) / ((x1 - x0) || 1), (H - 2 * P) / ((y1 - y0) || 1));
    const ox = (W - (x1 - x0) * sc) / 2, oy = (H - (y1 - y0) * sc) / 2;
    const X = (v) => ox + (v - x0) * sc, Y = (v) => H - oy - (v - y0) * sc;
    const color = {};
    routes.forEach((r) => { if (!(r.depot in color)) color[r.depot] = ROUTE_PAL[Object.keys(color).length % ROUTE_PAL.length]; });
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Routes of the best run, seed ' + best.seed);
    svg.append(sv('rect', { x: 0, y: 0, width: W, height: H, rx: 6, class: 'map-bg' }));
    for (const r of routes) {
      const d = geo.depots[r.depot];
      const path = [d].concat(r.cust.map((c) => geo.customers[c])).concat([d]);
      const p = sv('path', {
        d: path.map((q, i) => (i ? 'L' : 'M') + X(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join(''),
        fill: 'none', stroke: color[r.depot], 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-opacity': 0.9, class: 'rp-static',
      });
      p.append(sv('title', {}, 'route ' + r.rid + ' from depot ' + (r.depot + 1) + ': ' + r.n + ' customers, load ' + r.load + ', latency ' + fmt2(r.latency)));
      svg.append(p);
    }
    geo.customers.forEach((c, i) => {
      const dot = sv('circle', { cx: X(c[0]).toFixed(1), cy: Y(c[1]).toFixed(1), r: geo.customers.length > 120 ? 2.2 : 3, class: 'map-cust rp-static' });
      dot.append(sv('title', {}, 'customer ' + (i + 1) + ', demand ' + c[2]));
      svg.append(dot);
    });
    geo.depots.forEach((d, i) => {
      const open = i in color;
      const sz = open ? 12 : 9;
      const sq = sv('rect', { x: (X(d[0]) - sz / 2).toFixed(1), y: (Y(d[1]) - sz / 2).toFixed(1), width: sz, height: sz,
        fill: open ? color[i] : 'none', stroke: open ? '#10252E' : '#7F9199', 'stroke-width': open ? 2 : 1.5,
        'stroke-dasharray': open ? '' : '3 2' });
      sq.append(sv('title', {}, 'depot ' + (i + 1) + (open ? ' (open)' : ' (closed)')));
      svg.append(sq);
      if (open) svg.append(sv('text', { x: (X(d[0]) + 9).toFixed(1), y: (Y(d[1]) - 8).toFixed(1), class: 'map-lbl' }, String(i + 1)));
    });
    box.append(svg, el('p', { class: 'muted', text: 'Seed ' + best.seed + ' (lowest cost of ' + ok.length + ' successful run(s)). Filled squares are open depots, dashed squares are closed candidates.' }));
    loadReplay(svg, routes, geo, color, X, Y);
    const hasLen = routes.some((r) => isFinite(r.dist));             // llrp_native does not report route lengths
    const head = el('tr', {}, ...['Route', 'Depot', 'Customers', 'Load', 'Latency'].concat(hasLen ? ['Length'] : []).map((t) => el('th', { text: t })));
    const rows = routes.map((r) => el('tr', {},
      el('td', { text: String(r.rid) }), el('td', { text: String(r.depot + 1) }),
      el('td', { text: r.cust.map((c) => c + 1).join(' ') }), el('td', { text: isFinite(r.load) ? String(r.load) : '-' }),
      el('td', { text: fmt2(r.latency) }), ...(hasLen ? [el('td', { text: isFinite(r.dist) ? fmt2(r.dist) : '-' })] : [])));
    const totalLat = routes.reduce((a, r) => a + r.latency, 0);
    tbl.append(el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows))),
      el('p', { class: 'muted', text: 'Sum of route latencies ' + totalLat.toFixed(2) + ' (solver cost ' + best.cost.toFixed(2) + '). Route, depot and customer numbers start at 1, in the order of the instance file.' }));
  }

  // Anytime trace of one run as [seconds, cost] pairs. llrp_fast: trace CSV (name,algo,seed,iter,cpu_s,cost);
  // llrp_native: "trace_pt seconds trials cost" lines. A last point at the end of the run closes the step line.
  function parseTrace(fileText, output, wall) {
    let pts = [];
    if (fileText) {
      pts = fileText.split(/\r?\n/).filter(Boolean).map((l) => l.split(',')).filter((f) => f.length >= 6)
        .map((f) => [Number(f[4]), Number(f[5])]);
    } else {
      pts = (output || '').split(/\r?\n/).filter((l) => l.indexOf('trace_pt ') === 0)
        .map((l) => l.split(/\s+/)).map((t) => [Number(t[1]), Number(t[3])]);
    }
    pts = pts.filter((p) => isFinite(p[0]) && isFinite(p[1]));
    if (pts.length && wall > pts[pts.length - 1][0]) pts.push([wall, pts[pts.length - 1][1]]);
    return pts;
  }

  // Convergence of every seed: log-scale gap to the BKS when one is given, otherwise cost. Median over seeds in bold.
  function drawConvergence(results) {
    const box = $('conv-chart');
    box.textContent = '';
    const runs = results.filter((r) => r.ok && r.trace && r.trace.length);
    if (!runs.length) { box.append(el('p', { class: 'muted', text: 'No convergence data for these runs.' })); return; }
    const bks = S.inst.bks;
    const useGap = isFinite(bks) && bks > 0;
    const val = (z) => (useGap ? Math.max(0.01, 100 * (z - bks) / bks) : z);
    const T = Math.max(1e-6, ...runs.map((r) => r.trace[r.trace.length - 1][0]));
    const series = runs.map((r) => ({ seed: r.seed, pts: r.trace.map(([t, z]) => [t, val(z)]), last: Math.min(...r.trace.map((p) => p[1])) }));
    const all = series.flatMap((x) => x.pts.map((p) => p[1]));
    const W = 480, H = 280, L = 58, R = 12, TP = 12, B = 34;
    let Y;
    if (useGap) {
      const ymin = 0.01, ymax = Math.pow(10, Math.ceil(Math.log10(Math.max(...all, 0.1))));
      Y = (v) => TP + (1 - (Math.log10(v) - Math.log10(ymin)) / (Math.log10(ymax) - Math.log10(ymin))) * (H - TP - B);
    } else {
      const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.05 || 1;
      Y = (v) => TP + (1 - (v - (lo - pad)) / ((hi + pad) - (lo - pad))) * (H - TP - B);
    }
    // Auto-scaled time axis: ticks every "nice" step of at least 1 s; the axis ends at the next tick after the longest run.
    const stepRaw = Math.max(1, T / 5);
    const mag = Math.pow(10, Math.floor(Math.log10(stepRaw)));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= stepRaw) || 10 * mag;
    const TAX = Math.max(step, Math.ceil(T / step) * step);
    const X = (t) => L + (t / TAX) * (W - L - R);
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Convergence of every seed');
    if (useGap) {
      const ymin = 0.01, ymax = Math.pow(10, Math.ceil(Math.log10(Math.max(...all, 0.1))));
      for (let e = Math.log10(ymin); e <= Math.log10(ymax) + 1e-9; e++) {
        const v = Math.pow(10, e);
        svg.append(sv('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'map-axis', 'stroke-width': 0.6 }),
          sv('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'map-lbl' }, v >= 1 ? String(v) : String(v)));
      }
      svg.append(sv('line', { x1: L, x2: W - R, y1: Y(0.01), y2: Y(0.01), class: 'map-ref' }),
        sv('text', { x: W - R - 4, y: Y(0.01) - 5, 'text-anchor': 'end', class: 'map-lbl' }, 'BKS (drawn at 0.01 %)'));
    } else {
      for (let k = 0; k <= 4; k++) {
        const v = Math.min(...all) + ((Math.max(...all) - Math.min(...all)) * k) / 4;
        svg.append(sv('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'map-lbl' }, String(Math.round(v))));
      }
    }
    for (let t = 0; t <= TAX + 1e-9; t += step) {
      svg.append(sv('text', { x: X(t), y: H - B + 16, 'text-anchor': 'middle', class: 'map-lbl' }, String(Math.round(t))));
    }
    svg.append(sv('line', { x1: L, x2: L, y1: TP, y2: H - B, class: 'map-axis' }), sv('line', { x1: L, x2: W - R, y1: H - B, y2: H - B, class: 'map-axis' }));
    svg.append(sv('text', { x: (L + W - R) / 2, y: H - 4, 'text-anchor': 'middle', class: 'map-lbl' }, 'seconds'));
    svg.append(sv('text', { x: 14, y: (TP + H - B) / 2, 'text-anchor': 'middle', class: 'map-lbl', transform: 'rotate(-90 14 ' + (TP + H - B) / 2 + ')' },
      useGap ? 'gap to BKS (%)' : 'cost'));
    for (const sr of series) {
      let d = '';
      sr.pts.forEach(([t, v], i) => { d += i ? 'H' + X(t).toFixed(1) + 'V' + Y(v).toFixed(1) : 'M' + X(t).toFixed(1) + ' ' + Y(v).toFixed(1); });
      const last = sr.pts[sr.pts.length - 1];
      d += 'H' + X(T).toFixed(1);
      const p = sv('path', { d, fill: 'none', class: 'conv-seed', 'stroke-width': 1.3 });
      p.append(sv('title', {}, 'seed ' + sr.seed + ': final ' + (useGap ? pct(100 * (sr.last - bks) / bks, 3) + ' %' : sr.last.toFixed(4))));
      svg.append(p);
    }
    // median over seeds on a fine time grid (only where at least half of the seeds have a value)
    const grid = Array.from({ length: 120 }, (_, i) => (i / 119) * T), med = [];
    for (const tt of grid) {
      const vals = [];
      for (const sr of series) { let v = null; for (const p of sr.pts) { if (p[0] <= tt) v = p[1]; else break; } if (v !== null) vals.push(v); }
      if (vals.length >= Math.ceil(series.length / 2)) {
        vals.sort((a, b) => a - b);
        med.push([tt, vals.length % 2 ? vals[(vals.length - 1) / 2] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2]);
      }
    }
    if (med.length) svg.append(sv('path', { d: med.map(([tt, v], i) => (i ? 'L' : 'M') + X(tt).toFixed(1) + ' ' + Y(v).toFixed(1)).join(''), fill: 'none', class: 'conv-med', 'stroke-width': 2.6 }));
    box.append(svg, el('p', { class: 'muted', text: (useGap ? 'Gap to the best known solution on a log scale' : 'Cost (no best known value given)') +
      '. Each thin line is one seed; the thick line is the median. Time: wall-clock seconds in your browser (llrp_fast: CPU time).' }));
  }

  // Gap of each run to the best known solution; one dot per seed, median as a bar.
  function drawGapStrip(results) {
    const box = $('gap-strip');
    box.textContent = '';
    const g = results.filter((r) => r.ok && isFinite(r.gap)).map((r) => ({ seed: r.seed, v: r.gap }));
    if (g.length < 2) return;
    const W = 480, H = 80, L = 16, R = 16;
    const lo = Math.min(0, ...g.map((x) => x.v)), hi = Math.max(0.01, ...g.map((x) => x.v));
    const X = (v) => L + ((v - lo) / ((hi - lo) || 1)) * (W - L - R);
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Gap of each run to the best known solution');
    svg.append(sv('line', { x1: L, x2: W - R, y1: 46, y2: 46, class: 'map-axis' }));
    if (lo <= 0) svg.append(sv('line', { x1: X(0), x2: X(0), y1: 16, y2: 60, class: 'map-ref' }), sv('text', { x: X(0) + 4, y: 14, class: 'map-lbl' }, 'BKS'));
    g.forEach((p, i) => {
      const dot = sv('circle', { cx: X(p.v).toFixed(1), cy: 46 - ((i % 3) - 1) * 7, r: 4, class: 'map-dot' });
      dot.append(sv('title', {}, 'seed ' + p.seed + ': ' + pct(p.v, 3) + ' %'));
      svg.append(dot);
    });
    const vals = g.map((x) => x.v).sort((a, b) => a - b);
    const med = vals.length % 2 ? vals[(vals.length - 1) / 2] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2;
    svg.append(sv('line', { x1: X(med), x2: X(med), y1: 30, y2: 62, class: 'map-med' }), sv('text', { x: X(med), y: 76, 'text-anchor': 'middle', class: 'map-lbl' }, 'median ' + pct(med, 2) + ' %'));
    box.append(svg);
  }

  function renderFacts(rec) {
    const dl = $('inst-facts');
    dl.textContent = '';
    const items = [
      ['Name', rec.name], ['Family', rec.family], ['Customers (n)', rec.n], ['Depots (m)', rec.m],
      ['Capacity (Q)', rec.Q], ['Vehicles (Nv)', rec.Nv], ['Open depots at most (Ng)', rec.Ng],
      ['Best known solution', isFinite(rec.bks) ? Number(rec.bks).toFixed(2) : 'not given'],
    ];
    for (const [k, v] of items) {
      if (v === undefined || v === null || v === '') continue;
      dl.append(el('dt', { text: k }), el('dd', { text: String(v) }));
    }
  }

  function selectInstanceRec(rec) {
    S.inst = rec;
    document.dispatchEvent(new CustomEvent('llrp-instance', { detail: rec }));   // the exact card (js/exact-ui.js) listens
    if (!rec.geo && rec.text) { const p = parseInstance(rec.text); if (p.rec) rec.geo = p.rec.geo; }
    renderFacts(rec);
    drawInstMap(rec);
    updateEstimate();
  }

  function fillInstances() {
    const sel = $('inst-select');
    sel.textContent = '';
    const groups = {};
    S.instances.forEach((r, idx) => {
      const fam = r.family.charAt(0).toUpperCase() + r.family.slice(1);
      if (!groups[fam]) {
        groups[fam] = el('optgroup', { label: fam });
        sel.append(groups[fam]);
      }
      groups[fam].append(el('option', { value: String(idx), text: r.name + '  (n=' + r.n + ', m=' + r.m + ')' }));
    });
  }

  // ---------- algorithm selection ----------
  function fillAlgorithms() {
    const sel = $('algo-select');
    sel.textContent = '';
    const groups = {};
    for (const m of S.methods) {
      if (!groups[m.category]) {
        groups[m.category] = el('optgroup', { label: m.category });
        sel.append(groups[m.category]);
      }
      groups[m.category].append(el('option', { value: m.id, text: m.label }));
    }
  }

  function addNumField(box, spec) {
    const attrs = { type: 'number', step: spec.type === 'i' ? '1' : 'any', value: String(spec.default) };
    if (spec.min != null) attrs.min = String(spec.min);
    if (spec.max != null) attrs.max = String(spec.max);
    const input = el('input', attrs);
    box.append(el('label', { class: 'field' },
      el('span', { text: spec.label }), el('code', { text: spec.flag }), input));
    const f = { kind: 'num', flag: spec.flag, spec, input };
    S.fields.push(f);
    return f;
  }

  function addChoiceField(box, c) {
    const select = el('select', {});
    for (const v of c.values) select.append(el('option', { value: v, text: v, selected: v === c.default }));
    box.append(el('label', { class: 'field' },
      el('span', { text: c.label }), el('code', { text: c.flag }), select));
    S.fields.push({ kind: 'choice', flag: c.flag, input: select });
  }

  function buildParamsUI(m, isLLRP) {
    const box = $('algo-params');
    box.textContent = '';
    S.fields = [];
    S.budget = null;
    if (!isLLRP) {
      S.budget = addNumField(box, {
        flag: m.budget.flag, label: m.budget.label + ' (budget)', type: 'i',
        min: 1, max: null, default: Math.round(m.budget.default),
      });
    }
    if (isLLRP) for (const c of m.choices) addChoiceField(box, c);
    for (const p of m.params) addNumField(box, p);
    if (!isLLRP && !m.params.length) box.append(el('p', { class: 'muted', text: 'No tunable parameters; the budget is the only setting.' }));
    box.append(el('button', {
      type: 'button', class: 'btn ghost', text: 'Restore defaults',
      onclick: () => { buildParamsUI(m, isLLRP); updateEstimate(); },
    }));
    applyMode();
  }

  function selectAlgo(id) {
    S.algo = id;
    $('algo-select').value = id;
    const isLLRP = id === 'llrp_fast';
    const m = isLLRP ? S.llrp : methodById(id);
    $('algo-desc').textContent = m.description;
    $('ls-llrp').hidden = !isLLRP;
    $('ls-meta').hidden = isLLRP;
    buildParamsUI(m, isLLRP);
    updateEstimate();
  }

  // ---------- local search operators ----------
  function updateOpsCount() {
    const n = S.opChecks.filter((c) => c.input.checked).length;
    $('ops-count').textContent = n + ' of ' + S.opChecks.length + ' selected';
  }

  function fillLLRPOps() {
    const grid = $('ops-grid');
    grid.textContent = '';
    S.opChecks = S.llrpOps.map((op) => {
      const input = el('input', { type: 'checkbox', checked: true });
      grid.append(el('label', { class: 'op' }, input,
        el('span', { class: 'op-name', text: op.id }),
        el('span', { class: 'op-group', text: op.group }),
        el('small', { text: op.text })));
      return { id: op.id, input };
    });
    // Preset buttons, inserted before the count label
    const actions = document.querySelector('#ls-llrp .chips-actions');
    const countEl = $('ops-count');
    for (const p of LIT_PRESETS) {
      actions.insertBefore(el('button', { type: 'button', class: 'btn ghost', 'data-ops': p.key, title: 'Operators described in ' + p.cite + ' (' + p.ops.length + ' operators)', 'aria-label': p.label + ': operators described in ' + p.cite, text: p.label }), countEl);
    }
    grid.addEventListener('change', updateOpsCount);
    updateOpsCount();
  }

  function setLLRPOps(ids) {
    for (const c of S.opChecks) c.input.checked = ids.includes(c.id);
    updateOpsCount();
  }

  function fillMetaOps() {
    const grid = $('meta-ops');
    grid.textContent = '';
    S.metaChecks = S.metaOps.map((op) => {
      const input = el('input', { type: 'checkbox', checked: false });
      input.addEventListener('change', () => { $('preset-select').value = 'custom'; });
      grid.append(el('label', { class: 'op' }, input,
        el('span', { class: 'op-name', text: op.id }),
        el('small', { text: op.text })));
      return { id: op.id, input };
    });
  }

  function fillPresets() {
    const sel = $('preset-select');
    sel.textContent = '';
    for (const name of Object.keys(S.presets)) sel.append(el('option', { value: name, text: name }));
    sel.append(el('option', { value: 'custom', text: 'custom (checked operators)' }));
    sel.value = 'MJL16';
    applyPreset('MJL16');
  }

  function applyPreset(name) {
    if (name === 'custom') return;
    const list = S.presets[name] || [];
    for (const c of S.metaChecks) c.input.checked = list.includes(c.id);
  }

  // ---------- estimate ----------
  function updateEstimate() {
    if (!S.inst) return;
    const seeds = intIn($('seeds').value, 1, 20) || 1;
    let per, note;
    if (S.algo === 'llrp_fast') {
      per = Number($('time-limit').value);
      S.perRun = per;
      note = 'Time limited: each run stops at the limit, so the estimate is the limit itself.';
    } else if (isTimeMode()) {
      const T = numIn($('time-limit').value, 1, 3600);
      if (T === null) { $('estimate').textContent = '-'; $('estimate-note').textContent = 'Time per run must be between 1 and 3600 seconds.'; return; }
      const seeds2 = intIn($('seeds').value, 1, 20) || 1;
      per = T;
      S.perRun = T;
      const total2 = 0.25 * T + T * seeds2;
      $('estimate').textContent = fmtSec(T) + ' per run, about ' + fmtSec(total2) + ' total';
      $('estimate-note').textContent = 'Time target: the budget is sized on this device so each run takes about this long (usually within 20 %; population methods often end earlier), after a short calibration of about 25 % of one run. Every run ends with its best solution.' + (total2 > 600 ? ' Long run: keep this tab open until it finishes.' : '');
      return;
    } else {
      const m = methodById(S.algo);
      const n = S.inst.n;
      const base = m.time.t50 * Math.pow(n / 50, m.time.alpha);
      const b = S.budget ? Number(S.budget.input.value) : m.budget.default;
      per = base * (b / m.budget.default);
      S.perRun = per;
      note = 'Model: t50 * (n/50)^alpha * (budget / default budget). Other parameter changes are not modelled.';
    }
    const total = per * seeds;
    $('estimate').textContent = fmtSec(per) + ' per run, ' + fmtSec(total) + ' total';
    $('estimate-note').textContent = note + (total > 600 ? ' Long run: keep this tab open until it finishes.' : '') + ' Estimates are roughly +/- 50%.';
  }

  // ---------- run plan ----------
  function collectFields() {
    const args = [];
    for (const f of S.fields) {
      if (f.kind === 'choice') { args.push(f.flag, f.input.value); continue; }
      const s = f.spec;
      const raw = f.input.value.trim();
      const v = Number(raw);
      if (raw === '' || !isFinite(v)) return { error: s.label + ': enter a number.' };
      if (s.type === 'i' && !Number.isInteger(v)) return { error: s.label + ': must be an integer.' };
      if (s.min != null && v < s.min) return { error: s.label + ': must be at least ' + s.min + '.' };
      if (s.max != null && v > s.max) return { error: s.label + ': must be at most ' + s.max + '.' };
      args.push(f.flag, String(v));
    }
    return { args };
  }

  function buildPlan() {
    if (!S.inst) return { error: 'Choose an instance first.' };
    const seeds = intIn($('seeds').value, 1, 20);
    if (seeds === null) return { error: 'Number of seeds must be an integer from 1 to 20.' };
    const first = intIn($('first-seed').value, 0, 2147483647);
    if (first === null) return { error: 'First seed must be a non-negative integer.' };
    const fields = collectFields();
    if (fields.error) return { error: fields.error };
    const seedList = [];
    for (let i = 0; i < seeds; i++) seedList.push(first + i);

    if (S.algo === 'llrp_fast') {
      const ops = S.opChecks.filter((c) => c.input.checked).map((c) => c.id);
      if (!ops.length) return { error: 'Select at least one local search operator.' };
      const T = numIn($('time-limit').value, 1, 3600);
      if (T === null) return { error: 'Time limit must be between 1 and 3600 seconds.' };
      return {
        solver: 'llrp_fast', seeds: seedList,
        argsFor: (seed) => ['--ops', ops.join(','), '--time', String(T), '--seed', String(seed)].concat(fields.args),
      };
    }

    const names = S.metaChecks.filter((c) => c.input.checked).map((c) => c.id);
    const presetSel = $('preset-select').value;
    if (presetSel === 'custom' && !names.length) return { error: 'Select at least one local search operator.' };
    // Always send the checked operators: presets are expanded to operator lists in the page, native takes lists.
    const preset = names.join(',');
    const descent = $('descent-select').value;
    const mm = methodById(S.algo);
    const timeMode = isTimeMode();
    let target = null;
    if (timeMode) {
      target = numIn($('time-limit').value, 1, 3600);
      if (target === null) return { error: 'Time per run must be between 1 and 3600 seconds.' };
    }
    // The budget value in the argument list is replaced by the calibrated one in time-target mode.
    const withBudget = (args, b) => {
      if (b == null) return args;
      const i = args.indexOf(mm.budget.flag);
      const out = args.slice();
      if (i >= 0) out[i + 1] = String(b); else out.push(mm.budget.flag, String(b));
      return out;
    };
    return {
      solver: 'llrp_native', seeds: seedList, timeMode, target, defaultBudget: mm.budget.default,
      fieldBudget: S.budget ? Number(S.budget.input.value) : mm.budget.default,
      argsFor: (seed, b) => withBudget(['--algo', 'meta', '--meta', S.algo, '--method', descent, '--preset', preset, '--seed', String(seed)].concat(fields.args), b),
    };
  }

  // ---------- worker ----------
  function callWorker(solver, instanceText, args) {
    return new Promise((resolve) => {
      S.pending = resolve;
      const w = S.worker;
      w.onmessage = (e) => { S.pending = null; resolve(e.data); };
      w.onerror = (e) => {
        S.pending = null;
        resolve({ rc: -1, output: '[error] ' + (e.message || 'worker failed'), seconds: 0 });
      };
      w.postMessage({ id: Date.now(), solver, instanceText, args });
    });
  }

  // Same as callWorker, but a pilot run that exceeds its time limit is abandoned (its result is not needed).
  function callWorkerTimed(solver, instanceText, args, timeoutSec) {
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const finish = (v) => { if (done) return; done = true; clearTimeout(timer); S.pending = null; resolve(v); };
      S.pending = finish;
      timer = setTimeout(() => {
        if (S.worker) S.worker.terminate();
        S.worker = new Worker('worker.js');
        finish({ timedOut: true, rc: -1, output: '[pilot abandoned]', seconds: timeoutSec });
      }, timeoutSec * 1000);
      const w = S.worker;
      w.onmessage = (e) => finish(e.data);
      w.onerror = (e) => finish({ rc: -1, output: '[error] ' + (e.message || 'worker failed'), seconds: 0 });
      w.postMessage({ id: Date.now(), solver, instanceText, args });
    });
  }

  function scoreReply(reply, seed, budget) {
    const out = reply.output || '';
    const cost = parseCost(out);
    const feas = /^feasible\s+(\d)/m.exec(out);
    let st = 'ok';
    if (!isFinite(cost)) st = 'error: ' + lastLine(out);
    else if (feas && feas[1] === '0') st = 'infeasible';
    const bks = S.inst.bks;
    const gap = (isFinite(bks) && bks > 0 && isFinite(cost)) ? 100 * (cost - bks) / bks : NaN;
    const rtLines = out.split(/\r?\n/).filter((x) => x.indexOf('rt_route ') === 0).join('\n');
    const trace = parseTrace(reply.trace, out, reply.seconds || 0);
    return { seed, cost, gap, wall: reply.seconds || 0, budget, status: st, ok: st === 'ok', routes: reply.routes || rtLines, trace };
  }

  function renderResults() {
    const tb = $('results');
    tb.textContent = '';
    drawGapStrip(S.results);
    if (!S.results.length) {
      tb.append(el('tr', {}, el('td', { colspan: '6', class: 'muted', text: 'No runs yet.' })));
      return;
    }
    for (const r of S.results) {
      tb.append(el('tr', {},
        el('td', { text: String(r.seed) }),
        el('td', { text: isFinite(r.cost) ? r.cost.toFixed(4) : '-' }),
        el('td', { text: isFinite(r.gap) ? pct(r.gap, 3) + ' %' : '-' }),
        el('td', { text: r.wall.toFixed(2) + ' s' }),
        el('td', { text: r.budget != null ? String(r.budget) : '-' }),
        el('td', { text: r.status, class: r.ok ? '' : 'bad' })));
    }
  }

  function summary() {
    const ok = S.results.filter((r) => r.ok && isFinite(r.cost));
    if (!ok.length) return '';
    const costs = ok.map((r) => r.cost);
    const best = Math.min(...costs);
    const mean = costs.reduce((a, b) => a + b, 0) / costs.length;
    const sd = costs.length > 1 ? Math.sqrt(costs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (costs.length - 1)) : 0;
    let s = 'Best ' + best.toFixed(4);
    if (isFinite(S.inst.bks)) s += ' (gap ' + pct(100 * (best - S.inst.bks) / S.inst.bks, 3) + ' %)';
    s += ', mean ' + mean.toFixed(4) + ' +/- ' + sd.toFixed(4) + ' over ' + ok.length + ' run(s).';
    return s;
  }

  /* Route replay (route-player.js). Latency counts the time at which each customer is reached, so a vehicle's clock is the
   * straight-line distance driven from its depot (unrounded); the routes are open: the drive back to the depot is not counted
   * and is not replayed. Every vehicle leaves at time 0, so the replay shows who is served when. */
  let replayDraw = null, autoplayNext = false;
  const player = window.RoutePlayer ? RoutePlayer.controls($('route-play'), {
    onFrame: (t, f, atEnd) => { if (replayDraw) replayDraw(f, atEnd); }, unit: 'time', fmt: (v) => v.toFixed(1),
  }) : null;
  function loadReplay(svg, routes, geo, color, X, Y) {
    if (!player) return;
    const tl = RoutePlayer.timeline(routes.map((r) => ({
      pts: [geo.depots[r.depot]].concat(r.cust.map((c) => geo.customers[c])).map((p) => [p[0], p[1]]),
      close: false, color: color[r.depot], label: 'route ' + r.rid, ids: [null].concat(r.cust.map((c) => c + 1)),
    })));
    replayDraw = RoutePlayer.svgLayer(svg, X, Y, { labels: true, maxLabels: 40, fmt: (v) => v.toFixed(1) });
    if (autoplayNext && !S.running) { autoplayNext = false; player.load(tl, 0); setTimeout(() => player.play(true), 300); } else player.load(tl);
  }
  function clearReplay() { if (player) player.load(null); replayDraw = null; }

  /* "Try an example": Gaskell21-5, GRASP with its default budget, 3 seeds, then the replay of the best routes */
  async function tryExample() {
    if (!S.running) track('example-llrp');
    if (S.running || !S.instances) return;
    if (document.body.classList.contains('quick')) setMode('expert', true);   // the example uses its own setting (GRASP, fixed budget); show it
    const idx = S.instances.findIndex((r) => r.name === 'Gaskell21-5');
    if (idx < 0) return;
    $('inst-file').value = ''; setMsg('');
    $('inst-select').value = String(idx); if (S.picker) S.picker.refresh(); selectInstanceRec(S.instances[idx]);
    selectAlgo('grasp');
    if (S.defaultPreset && $('preset-select').value !== S.defaultPreset) { $('preset-select').value = S.defaultPreset; applyPreset(S.defaultPreset); }
    $('mode-select').value = 'fixed'; applyMode();
    $('first-seed').value = '1'; $('seeds').value = '3'; updateEstimate();
    autoplayNext = true;
    await run();
    autoplayNext = false;
    $('route-map').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function setBusy(busy) {
    $('try-ex').disabled = busy;
    $('run-btn').disabled = busy;
    $('cancel-btn').disabled = !busy;
    $('mode-quick').disabled = $('mode-expert').disabled = busy;
  }

  function setProgress(done, total) {
    $('bar').style.width = (total ? (100 * done / total) : 0) + '%';
  }

  // Anonymous usage counts (GoatCounter): only the event name is sent, never instances, settings or results.
  // Events: solve-llrp (run started), solved-llrp (run finished, not cancelled), example-llrp (Try an example),
  // download-llrp-<csv|pdf|log|template>; pwa.js adds install-llrp and open-app-llrp.
  function track(name) { try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: name, title: name, event: true }); } catch (e) { /* counting is optional */ } }

  async function run() {
    if (S.running) return;
    const plan = buildPlan();
    if (plan.error) { status(plan.error, true); return; }
    track('solve-llrp');
    S.running = true;
    S.cancelled = false;
    S.results = [];
    const instLine = '# LLRP web solver log\n# instance: ' + S.inst.name + ' (n=' + S.inst.n + ', m=' + S.inst.m +
      ', BKS=' + (isFinite(S.inst.bks) ? S.inst.bks : 'not given') + ')\n# solver: ' + plan.solver +
      '\n# algorithm: ' + (S.algo === 'llrp_fast' ? 'llrp_fast' : S.algo) + '\n';
    S.logs = [instLine];
    const isFast = S.algo === 'llrp_fast', optText = (id) => { const o = $(id).selectedOptions && $(id).selectedOptions[0]; return o ? o.textContent : ''; };
    S.runInfo = { algo: S.algo, label: isFast ? S.llrp.label : (methodById(S.algo) || {}).label || S.algo, seeds: plan.seeds.slice(), timeMode: !!plan.timeMode, target: plan.target,
      timeLimit: isFast ? Number($('time-limit').value) : null, descent: isFast ? '' : optText('descent-select'), preset: isFast ? '' : optText('preset-select'),
      ops: (isFast ? S.opChecks : S.metaChecks).filter((c) => c.input.checked).map((c) => c.id), budgetLabel: isFast ? '' : ((methodById(S.algo) || {}).budget || {}).label || 'Budget',
      budget: null, args: null };
    setBusy(true);
    clearReplay();
    renderResults();
    $('log-box').hidden = true; $('log-box').open = false;
    setProgress(0, plan.seeds.length);
    S.worker = new Worker('worker.js');

    // Time-target mode: size the budget from short pilot runs on this device (same budget for every seed).
    let budget = null;
    let calMsg = '';
    if (plan.timeMode) {
      status('Calibrating: timing short runs on this device...');
      const cal = await LLRPCalib.sizeBudget(async (b, to) => {
        const rep = await callWorkerTimed('llrp_native', S.inst.text, plan.argsFor(plan.seeds[0], b), to);
        return { seconds: rep.seconds || 0, timedOut: !!rep.timedOut };
      }, {
        targetSeconds: plan.target, defaultBudget: plan.defaultBudget,
        isCancelled: () => S.cancelled,
        onPilot: (b, s) => status('Calibrating: budget ' + b + ' took ' + s.toFixed(2) + ' s...'),
      });
      if (cal.tooSlow) {
        if (S.worker) S.worker.terminate();
        S.worker = null; S.pending = null; S.running = false;
        setBusy(false);
        status('Even the smallest run of this method takes ' + (cal.minSeconds >= plan.target ? 'more than ' : 'about ') + cal.minSeconds.toFixed(1) +
          ' s on this instance, longer than the ' + plan.target + ' s target. Raise the time, choose another method, or use Fixed budget.', true);
        return;
      }
      if (!cal.cancelled) {
        budget = cal.budget;
        calMsg = 'pilots ' + cal.pilots.map((p) => p[0] + ':' + p[1].toFixed(2) + 's').join(' ') + ', predicted ' + cal.predicted.toFixed(2) + ' s';
        S.logs[0] += '# mode: time target ' + plan.target + ' s; budget ' + budget + ' (' + calMsg + ')\n';
      }
    } else if (plan.solver === 'llrp_native') {
      budget = plan.fieldBudget;
      S.logs[0] += '# mode: fixed budget ' + budget + '\n';
    }

    const total = plan.seeds.length;
    for (let k = 0; k < total; k++) {
      if (S.cancelled) break;
      const seed = plan.seeds[k];
      let args = plan.argsFor(seed, plan.timeMode ? budget : null);
      if (k === 0) { S.runInfo.args = args.slice(); S.runInfo.budget = budget; }
      if (plan.solver === 'llrp_fast') args = args.concat(['--out', '/r', '--out-level', '1']);
      const head = 'Running seed ' + seed + ' (' + (k + 1) + ' of ' + total + ')' + (budget != null ? ', budget ' + budget : '');
      const per = isFinite(S.perRun) && S.perRun > 0 ? S.perRun : null, t0 = performance.now();
      const tick = () => {                                             // the engine reports nothing until a run ends, so show the elapsed time
        const sec = (performance.now() - t0) / 1000;
        status(head + ' · ' + fmtSec(sec) + ' elapsed' + (per && sec <= 1.5 * per ? ' of about ' + fmtSec(per) : ''));   // drop the estimate once it is clearly off
        setProgress(k + (per ? Math.min(0.95, sec / per) : 0), total);
      };
      tick();
      const ticker = setInterval(tick, 500);
      const reply = await callWorker(plan.solver, S.inst.text, args).finally(() => clearInterval(ticker));
      if (S.cancelled) break;
      const rec = scoreReply(reply, seed, budget);
      S.results.push(rec);
      S.logs.push('=== seed ' + seed + ' ===\n$ ' + plan.solver + ' --instance <instance> ' + args.join(' ') + '\n' + (reply.output || '') + '\n');
      renderResults();
      setProgress(k + 1, total);
    }

    if (S.worker) S.worker.terminate();
    S.worker = null;
    S.pending = null;
    S.running = false;
    setBusy(false);
    if (S.cancelled) {
      status('Cancelled after ' + S.results.length + ' run(s). ' + summary(), false);
    } else {
      if (S.results.length) track('solved-llrp');
      status('Finished: ' + S.results.length + ' run(s). ' + summary() + (plan.timeMode && budget != null ? ' Budget used: ' + budget + ' (enter it under Fixed budget to reproduce exactly).' : ''), false);
    }
    drawRouteMap(S.results);
    drawConvergence(S.results);
    const has = S.results.length > 0;
    $('csv-btn').disabled = !has;
    $('pdf-btn').disabled = !has;
    $('log-btn').disabled = !has;
    $('log').textContent = S.logs.join('\n');
    $('log-box').hidden = !has;
  }

  function cancel() {
    if (!S.running) return;
    S.cancelled = true;
    if (S.worker) { S.worker.terminate(); S.worker = null; }
    if (S.pending) {
      const r = S.pending;
      S.pending = null;
      r({ rc: -1, output: '[cancelled]', seconds: 0 });
    }
    status('Cancelling...');
  }

  function exportCSV() {
    const inst = S.inst.name;
    const head = 'instance,algorithm,seed,cost,gap_percent,wall_seconds,budget,status';
    const rows = S.results.map((r) => [
      inst, S.algo, r.seed,
      isFinite(r.cost) ? r.cost : '',
      isFinite(r.gap) ? r.gap.toFixed(6) : '',
      r.wall.toFixed(3),
      r.budget != null ? r.budget : '',
      '"' + r.status.replace(/"/g, '""') + '"',
    ].join(','));
    download('llrp_results_' + inst.replace(/[^A-Za-z0-9_-]+/g, '_') + '.csv', [head].concat(rows).join('\n') + '\n', 'text/csv');
  }

  /* One-page PDF report (js/report-pdf.js): settings, best routes, convergence, runs, exact result, how to repeat and cite.
   * The page build is the hash in the name of the offline cache (sw.js); empty when the page runs without it. */
  const pageBuild = async () => { try { const k = (await caches.keys()).filter((n) => /^llrp-[0-9a-f]{12}$/.test(n)); return k.length === 1 ? k[0].slice(5) : ''; } catch (e) { return ''; } };
  let citeJson = null;
  async function buildReport() {
    const P = window.ReportPDF, I = S.inst, info = S.runInfo || { label: S.algo, seeds: S.results.map((r) => r.seed), ops: [] }, R = S.results.slice();
    const ok = R.filter((r) => r.ok && isFinite(r.cost)), bks = I.bks, hasBks = isFinite(bks) && bks > 0, geo = I.geo;
    const f = (v, d) => (v === undefined || v === null || !isFinite(v) ? '–' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
    const g = (v) => (isFinite(v) ? f(Math.abs(v) < 5e-4 ? 0 : v, 3) + ' %' : '–');   // a best known value rounded to 2 decimals can give -0.000 %
    let best = null; for (const r of ok) if (!best || r.cost < best.cost) best = r;
    if (citeJson === null) { try { citeJson = await fetch('data/cite.json').then((r) => r.json()); } catch (e) { citeJson = {}; } }
    const build = await pageBuild(), sd = info.seeds;
    const seeds = sd.length > 1 ? sd[0] + '–' + sd[sd.length - 1] + ' (' + sd.length + ' runs)' : sd[0] + ' (1 run)';
    const effort = info.algo === 'llrp_fast' ? info.timeLimit + ' s per run' : info.timeMode ? 'time target ' + info.target + ' s; ' + info.budgetLabel.toLowerCase() + ' ' + (info.budget != null ? info.budget : '–') + ' (calibrated)' : info.budgetLabel + ' ' + (info.budget != null ? info.budget : '–');
    const meta = [['Instance', I.name], ['Customers / depots', I.n + ' / ' + I.m], ['Vehicles / open depots', (I.Nv != null ? I.Nv : '–') + ' / ' + (I.Ng != null ? I.Ng : '–')],
      ['Vehicle capacity', I.Q != null ? String(I.Q) : '–'], ['Best known value', hasBks ? f(bks, 2) : 'none given'], ['Method', info.label]];
    if (info.algo !== 'llrp_fast') meta.push(['Operators / descent', (info.preset || 'own list') + ' · ' + (info.descent || '–')]);
    meta.push(['Effort', effort], ['Seeds', seeds], ['Page build', build || 'not recorded']);
    let summary = 'No run finished successfully.';
    if (ok.length) { const c = ok.map((r) => r.cost), m = c.reduce((a, b) => a + b, 0) / c.length, s = c.length > 1 ? Math.sqrt(c.reduce((a, b) => a + (b - m) * (b - m), 0) / (c.length - 1)) : 0;
      summary = 'Best total latency ' + f(best.cost, 4) + (hasBks ? ' (gap ' + g(100 * (best.cost - bks) / bks) + ')' : '') + ' · mean ' + f(m, 4) + ' ± ' + f(s, 4) + ' (sd) over ' + ok.length + ' of ' + R.length + ' runs'; }
    const rep = { title: 'LLRP Solver – run report', subtitle: 'Made on ' + P.stamp() + ' · ' + (citeJson.url || location.href.split(/[?#]/)[0]).replace(/^https?:\/\//, ''), meta, summary,
      author: 'Michele Cedolin', creator: 'LLRP Solver', cite: P.citeFrom(citeJson.show ? citeJson : null),
      footer: 'Made in your browser by LLRP Solver; the instance and the settings did not leave this device.' };
    const routes = best && geo ? parseRoutes(best.routes, geo) : [];
    if (routes.length) {
      const color = {}; routes.forEach((r) => { if (!(r.depot in color)) color[r.depot] = ROUTE_PAL[Object.keys(color).length % ROUTE_PAL.length]; });
      rep.map = { title: 'Routes of the best run (seed ' + best.seed + ')', caption: Object.keys(color).length + ' open depot(s), ' + routes.length + ' route(s), one colour per depot. Routes are open: the drive back to the depot is not counted.',
        customers: geo.customers.map((c) => [c[0], c[1]]), depots: geo.depots.map((d, i) => ({ x: d[0], y: d[1], open: i in color, color: color[i] })),
        routes: routes.map((r) => ({ pts: [geo.depots[r.depot]].concat(r.cust.map((c) => geo.customers[c])).map((p) => [p[0], p[1]]), color: color[r.depot] })) };
    }
    const runs = ok.filter((r) => r.trace && r.trace.length);
    if (runs.length) {
      const val = (z) => (hasBks ? Math.max(0.01, 100 * (z - bks) / bks) : z), T = Math.max(...runs.map((r) => r.trace[r.trace.length - 1][0]));
      const ser = (r, color, width) => { let m = Infinity; return { pts: r.trace.map(([t, z]) => [t, val((m = Math.min(m, z)))]), color, width, extendTo: T }; };
      rep.chart = { title: 'Convergence', caption: (runs.length > 1 ? 'Best value so far in each run; seed ' + best.seed + ' in colour.' : 'Best value so far.') + (hasBks ? ' Gap on a log scale, floored at 0.01 %.' : ''),
        xLabel: 'time (s)', yLabel: hasBks ? 'gap to best known (%)' : 'best total latency so far', logY: hasBks,
        series: runs.filter((r) => r !== best).map((r) => ser(r, '#A9A9A9', 0.6)).concat(runs.includes(best) ? [ser(best, '#8A1C2B', 1.4)] : []) };
    }
    rep.table = { title: 'Runs', head: ['Seed', 'Total latency', 'Gap', 'Wall time', 'Budget', 'Status'], align: ['r', 'r', 'r', 'r', 'r', 'l'], widths: [0.8, 1.6, 1.1, 1.1, 1, 2.4], best: R.indexOf(best),
      rows: R.map((r) => [r.seed, f(r.cost, 4), g(r.gap), f(r.wall, 2) + ' s', r.budget != null ? String(r.budget) : '–', r.status]) };
    rep.blocks = [];
    const ex = window.LLRPExactState ? window.LLRPExactState() : null;
    if (ex && ex.instance === I.name && !ex.running) {
      const line = ex.kind === 'bound' ? 'Lower bound of the linear relaxation ' + f(ex.lb, 2) + ' (' + f(ex.seconds, 1) + ' s): every solution has at least this total latency.'
        : ex.kind === 'mip' ? (ex.proven ? 'Optimal total latency ' + f(ex.best, 2) + ', proven in ' + f(ex.seconds, 1) + ' s (' + ex.nodes + ' branch-and-bound nodes).' : ex.best !== null ? 'Best ' + f(ex.best, 2) + ', lower bound ' + (ex.lb !== null ? f(ex.lb, 2) : '–') + (ex.lb ? ', gap ' + f(100 * (ex.best - ex.lb) / ex.best, 2) + ' %' : '') + ' (stopped at the ' + ex.status + ', ' + f(ex.seconds, 1) + ' s).' : 'No solution found (' + ex.status + ').')
        : ex.best !== null ? 'Solution read from a file: total latency ' + f(ex.best, 2) + ', ' + (ex.feasible ? 'feasible' : 'not feasible') + '.' : '';
      if (line) rep.blocks.push({ title: 'Exact solution (HiGHS in the browser)', lines: [line] });
    }
    if (info.args) rep.blocks.push({ title: 'Settings', lines: [(info.algo === 'llrp_fast' ? 'Solver llrp_fast' : 'Solver llrp_native') + ', arguments for seed ' + sd[0] + ': ' + info.args.join(' ') + (sd.length > 1 ? ' (the other seeds change only --seed).' : '')] });
    rep.blocks.push({ title: 'Repeat this run', lines: [info.algo === 'llrp_fast' ? 'Choose the same method, operators, time limit and seeds. With a time limit the number of iterations depends on the speed of the device, so another device can give other values.'
      : info.timeMode ? 'Enter the calibrated budget under Fixed budget with the same method, operators and seeds: a fixed budget gives the same values again.' : 'The same method, operators, budget and seeds give the same values again.'] });
    return rep;
  }
  async function exportPDF() {
    if (!S.results.length || !window.ReportPDF) return;
    const rep = await buildReport(), bytes = window.ReportPDF.build(rep);
    download('llrp_report_' + S.inst.name.replace(/[^A-Za-z0-9_-]+/g, '_') + '.pdf', bytes, 'application/pdf');
  }
  window.LLRPApp.buildReport = buildReport;

  // ---------- events ----------
  function bindEvents() {
    $('mode-select').addEventListener('change', () => { applyMode(); updateEstimate(); });
    $('inst-select').addEventListener('change', (e) => {
      $('inst-file').value = '';
      setMsg('');
      selectInstanceRec(S.instances[Number(e.target.value)]);
    });

    $('inst-file').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      if (file.size > MAX_UPLOAD_BYTES) { setMsg('File is larger than 5 MB.', true); return; }
      const reader = new FileReader();
      reader.onload = () => {
        const r = parseInstance(String(reader.result));
        if (r.error) { setMsg(r.error, true); return; }
        const rec = Object.assign({ file: file.name }, r.rec);
        selectInstanceRec(rec); if (S.picker) { $('inst-select').value = ''; S.picker.refresh(); }
        setMsg('Loaded ' + file.name + ': ' + rec.n + ' customers, ' + rec.m + ' depots.', false);
      };
      reader.onerror = () => setMsg('Could not read the file.', true);
      reader.readAsText(file);
    });

    const exBox = $('tpl-example');
    if (exBox) exBox.textContent = EXAMPLE_INST;
    const dl = $('tpl-download');
    if (dl) dl.addEventListener('click', () => download('llrp_template.inst', EXAMPLE_INST, 'text/plain'));
    const useEx = $('tpl-use');
    if (useEx) useEx.addEventListener('click', () => {
      const r = parseInstance(EXAMPLE_INST);
      if (r.error) { setMsg(r.error, true); return; }
      $('inst-file').value = '';
      selectInstanceRec(Object.assign({ file: EXAMPLE_NAME + '.inst' }, r.rec)); if (S.picker) { $('inst-select').value = ''; S.picker.refresh(); }
      setMsg('Loaded the example: ' + r.rec.n + ' customers, ' + r.rec.m + ' depots. Scroll down to choose a heuristic and run.', false);
    });

    $('algo-select').addEventListener('change', (e) => selectAlgo(e.target.value));

    $('ls-llrp').addEventListener('click', (e) => {
      const key = e.target && e.target.getAttribute && e.target.getAttribute('data-ops');
      if (!key) return;
      if (key === 'all') setLLRPOps(S.opChecks.map((c) => c.id));
      else if (key === 'none') setLLRPOps([]);
      else {
        const p = LIT_PRESETS.find((x) => x.key === key);
        if (p) setLLRPOps(p.ops);
      }
    });

    $('preset-select').addEventListener('change', (e) => applyPreset(e.target.value));

    $('run-btn').addEventListener('click', run);
    $('try-ex').addEventListener('click', tryExample);
    $('mode-quick').addEventListener('click', () => { if (!S.running) setMode('quick'); });
    $('mode-expert').addEventListener('click', () => { if (!S.running) setMode('expert'); });
    $('cancel-btn').addEventListener('click', cancel);
    $('csv-btn').addEventListener('click', exportCSV);
    $('pdf-btn').addEventListener('click', exportPDF);
    $('log-btn').addEventListener('click', () => download('llrp_solver_log.txt', S.logs.join('\n'), 'text/plain'));

    document.addEventListener('input', updateEstimate);
    document.addEventListener('change', updateEstimate);
  }

  function setMsg(text, bad) {
    const m = $('inst-msg');
    m.textContent = text;
    m.classList.toggle('error', !!bad);
  }

  // ---------- init ----------
  async function loadJSON(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(path + ' (HTTP ' + r.status + ')');
    return r.json();
  }

  async function init() {
    try {
      const [inst, methods, ops] = await Promise.all([
        loadJSON('data/instances.json'), loadJSON('data/methods.json'), loadJSON('data/operators.json'),
      ]);
      S.instances = inst;
      S.llrp = methods.llrp_fast;
      S.methods = methods.methods;
      S.llrpOps = ops.llrp_ops;
      S.metaOps = ops.meta_named;
      S.presets = ops.presets;
    } catch (e) {
      status('Could not load the data files: ' + e.message + '. Open this page through a web server, not from a local file.', true);
      return;
    }
    fillInstances();
    // benchmark cards and table (fam-picker.js); they set #inst-select, whose change event loads the instance
    if (window.FamPicker) S.picker = FamPicker.mount({ select: $('inst-select'), mount: $('inst-picker'),
      sets: [{ id: 'prins', title: 'Prodhon set', cite: 'Prins et al.; see Learn, section 6.3' }, { id: 'tuzun', title: 'Tuzun and Burke set', cite: 'Tuzun and Burke 1999' }, { id: 'barreto', title: 'Barreto set', cite: 'Barreto et al. 2007' }],
      items: S.instances.map((r, idx) => ({ value: String(idx), name: r.name, set: r.family, n: r.n, m: r.m, bks: r.bks })) });
    fillAlgorithms();
    fillLLRPOps();
    fillMetaOps();
    fillPresets();
    S.defaultPreset = $('preset-select').value;
    bindEvents();
    $('inst-select').value = '0'; if (S.picker) S.picker.refresh();
    selectInstanceRec(S.instances[0]);
    selectAlgo('grasp');
    { let m = 'quick'; try { m = localStorage.getItem('llrp-mode') || 'quick'; } catch (e) { /* storage not available */ }
      setMode(m === 'expert' ? 'expert' : 'quick', true); }
    status('Ready.');
  }

  // ---------- quick start / expert ----------
  // Quick start hides steps 2 and 3 and the run settings, and runs one fixed setting with the page defaults: GRASP with
  // the MJL16 operators and first-improvement descent, time target 10 s, 3 seeds. In a screening on 2026-12-15 (5 s per run,
  // 5 instances with 100 to 200 customers, 2 seeds) GRASP, VNS and ILS ended on average 2.7 to 2.9 % above the best known
  // solutions, LNS, ALNS and IG 3.4 to 4.3 %, tabu search and simulated annealing 6.7 to 7.2 %; GRASP is also the default.
  const QUICK = { algo: 'grasp', seeds: 3, seconds: 10 };
  function setMode(m, keep) {
    const quick = m === 'quick';
    document.body.classList.toggle('quick', quick);
    $('mode-quick').setAttribute('aria-pressed', String(quick));
    $('mode-expert').setAttribute('aria-pressed', String(!quick));
    const num = { 'n-run': quick ? 2 : 4, 'n-res': quick ? 3 : 5, 'n-ex': quick ? 4 : 6 };
    for (const c of Object.keys(num)) document.querySelectorAll('.' + c).forEach((e) => { e.textContent = String(num[c]); });
    $('mode-note').textContent = quick ? 'One recommended setting. Switch to Expert to choose the heuristic, the operators and the parameters.'
      : 'All ' + S.methods.length + ' heuristics, their parameters and the local search operators.';
    if (quick && !S.running) {
      selectAlgo(QUICK.algo);
      if (S.defaultPreset) { $('preset-select').value = S.defaultPreset; applyPreset(S.defaultPreset); }
      $('descent-select').value = 'first';
      $('mode-select').value = 'time';
      $('first-seed').value = '1'; $('seeds').value = String(QUICK.seeds); $('time-limit').value = String(QUICK.seconds);
      applyMode(); updateEstimate();
      const lit = LIT_PRESETS.find((x) => x.label === S.defaultPreset);
      $('quick-card').textContent = '';
      $('quick-card').append(el('strong', { text: 'Recommended setting. ' }),
        document.createTextNode('GRASP (randomised greedy construction followed by local search, restarted) with the ' + S.defaultPreset + ' operators' +
          (lit ? ' described by ' + lit.cite : '') + ', ' + QUICK.seeds + ' seeds of about ' + QUICK.seconds + ' s each. '),
        el('a', { href: 'learn.html', text: 'How it works' }));
    }
    if (!keep) { try { localStorage.setItem('llrp-mode', m); } catch (e) { /* storage not available */ } }
  }

  init();
})();
