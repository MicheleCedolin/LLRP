/* Exact solver for small LLRP instances (latency location-routing), HiGHS mixed-integer model.
 *
 * Problem (as on the Learn page): choose at most Ng depots, serve every customer once by open routes that start at an
 * open depot and end at their last customer, at most Nv routes, route demand at most Q; minimise the total latency, the
 * sum over customers of their arrival time (Euclidean distance, not rounded, from the start of the route).
 *
 * Model: two-index arcs x (depot -> customer, customer -> customer), depots y, a "waiting customers" flow g and a load
 * flow h. g on an arc is the number of customers still to be visited from that arc on, so the latency equals
 * sum d_ij g_ij; at every customer g drops by one, which also rules out subtours. h on an arc is the demand still to be
 * served, at most Q. A route can hold at most K customers, where K is the largest number of smallest demands that fit
 * in Q and is also at most n - Nv' + 1 (Nv' = least number of routes the demand needs), so g_ij <= K x_ij.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LLRPExact = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const INF = Infinity;
  const LIMITS = { mipArcs: 12000 };

  /* instance from the text format of the app (header, "depots", "customers") */
  function parse(text) {
    const lines = String(text).replace(/\r/g, '').split('\n').map(s => s.trim());
    const head = {}; let i = 1;
    for (; i < lines.length && lines[i] !== 'depots'; i++) { if (!lines[i]) continue; const sp = lines[i].split(/\s+/); head[sp[0]] = sp.slice(1).join(' '); }
    const dep = [], cus = []; let sec = 'depots';
    for (i++; i < lines.length; i++) { const t = lines[i]; if (!t) continue; if (t === 'customers') { sec = 'customers'; continue; } const v = t.split(/\s+/).map(Number); if (sec === 'depots') dep.push([v[0], v[1]]); else cus.push([v[0], v[1], v[2]]); }
    return { name: head.name || 'instance', n: cus.length, m: dep.length, Q: +head.Q, Nv: +head.Nv, Ng: +head.Ng, bks: +head.bks, dep, cus };
  }
  const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const arcCount = I => I.m * I.n + I.n * (I.n - 1);
  function checkModelable(I) {
    const a = arcCount(I);
    if (a > LIMITS.mipArcs) return 'This instance has ' + I.n + ' customers and ' + I.m + ' depots: ' + a + ' arcs, more than the ' + LIMITS.mipArcs + ' arcs the exact solver accepts.';
    return '';
  }
  function maxPerRoute(I) {
    const q = I.cus.map(c => c[2]).sort((a, b) => a - b), tot = q.reduce((s, x) => s + x, 0);
    let k = 0, t = 0; while (k < q.length && t + q[k] <= I.Q + 1e-9) t += q[k++];
    const minRoutes = Math.max(1, Math.ceil(tot / I.Q - 1e-9));
    return Math.max(1, Math.min(k, I.n - minRoutes + 1));
  }

  function model(I) {
    const { n, m, Q } = I, q = I.cus.map(c => c[2]), K = maxPerRoute(I);
    const vars = [], rows = [], arcs = [];
    const add = v => { vars.push(v); return vars.length - 1; };
    const Y = I.dep.map((_, d) => add({ name: 'y_d' + (d + 1), lb: 0, ub: 1, cost: 0, type: 'B' }));
    const inA = Array.from({ length: n }, () => []), outA = Array.from({ length: n }, () => []), depOut = Array.from({ length: m }, () => []);
    const addArc = (from, to, dd, fromDepot) => {
      const nm = (fromDepot ? 'd' + (from + 1) : 'c' + (from + 1)) + '_c' + (to + 1);
      const x = add({ name: 'x_' + nm, lb: 0, ub: 1, cost: 0, type: 'B' });
      const g = add({ name: 'g_' + nm, lb: 0, ub: fromDepot ? K : K - 1, cost: dd, type: 'C' });
      const hq = fromDepot ? Q : Q - q[from];
      const hc = add({ name: 'h_' + nm, lb: 0, ub: hq, cost: 0, type: 'C' });
      const a = { from, to, fromDepot, x, g, h: hc, d: dd }; arcs.push(a); inA[to].push(a);
      if (fromDepot) depOut[from].push(a); else outA[from].push(a);
      rows.push({ idx: [g, x], val: [1, -(fromDepot ? K : K - 1)], lo: -INF, hi: 0, name: 'gub_' + nm });
      rows.push({ idx: [g, x], val: [1, -1], lo: 0, hi: INF, name: 'glb_' + nm });
      rows.push({ idx: [hc, x], val: [1, -hq], lo: -INF, hi: 0, name: 'hub_' + nm });
      rows.push({ idx: [hc, x], val: [1, -q[to]], lo: 0, hi: INF, name: 'hlb_' + nm });
      if (fromDepot) rows.push({ idx: [x, Y[from]], val: [1, -1], lo: -INF, hi: 0, name: 'open_' + nm });
    };
    for (let d = 0; d < m; d++) for (let j = 0; j < n; j++) addArc(d, j, d2(I.dep[d], I.cus[j]), true);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j && q[i] + q[j] <= Q + 1e-9) addArc(i, j, d2(I.cus[i], I.cus[j]), false);
    for (let j = 0; j < n; j++) {
      const a = inA[j], o = outA[j];
      rows.push({ idx: a.map(z => z.x), val: a.map(() => 1), lo: 1, hi: 1, name: 'in_c' + (j + 1) });
      if (o.length) rows.push({ idx: o.map(z => z.x), val: o.map(() => 1), lo: -INF, hi: 1, name: 'out_c' + (j + 1) });
      rows.push({ idx: a.map(z => z.g).concat(o.map(z => z.g)), val: a.map(() => 1).concat(o.map(() => -1)), lo: 1, hi: 1, name: 'wait_c' + (j + 1) });
      rows.push({ idx: a.map(z => z.h).concat(o.map(z => z.h)), val: a.map(() => 1).concat(o.map(() => -1)), lo: q[j], hi: q[j], name: 'load_c' + (j + 1) });
      /* a customer with an outgoing arc has one more customer after it: g in >= 1 + x out */
      if (o.length) rows.push({ idx: a.map(z => z.g).concat(o.map(z => z.x)), val: a.map(() => 1).concat(o.map(() => -1)), lo: 1, hi: INF, name: 'chain_c' + (j + 1) });
    }
    const st = arcs.filter(a => a.fromDepot);
    rows.push({ idx: st.map(a => a.x), val: st.map(() => 1), lo: Math.max(1, Math.ceil(q.reduce((s, x) => s + x, 0) / Q - 1e-9)), hi: I.Nv, name: 'fleet' });
    rows.push({ idx: st.map(a => a.g), val: st.map(() => 1), lo: n, hi: n, name: 'waiting' });
    rows.push({ idx: Y.slice(), val: Y.map(() => 1), lo: 1, hi: I.Ng, name: 'depots' });
    for (let d = 0; d < m; d++) { const s = depOut[d]; if (s.length) rows.push({ idx: s.map(a => a.x).concat([Y[d]]), val: s.map(() => 1).concat([-1]), lo: 0, hi: INF, name: 'used_d' + (d + 1) }); }
    return { name: I.name, vars, rows, arcs, Y, n, m, K,
      comment: ['LLRP instance ' + I.name + ': ' + n + ' customers, ' + m + ' depots, Q = ' + Q + ', Nv = ' + I.Nv + ', Ng = ' + I.Ng + ', Euclidean distances (not rounded), open routes'] };
  }

  /* routes from column values */
  function decode(I, M, val) {
    const next = new Map(), routes = [];
    for (const a of M.arcs) if (val[a.x] > 0.5) { if (a.fromDepot) routes.push({ depot: a.from, customers: [a.to] }); else next.set(a.from, a.to); }
    for (const r of routes) { let c = r.customers[0], guard = 0; while (next.has(c) && guard++ <= I.n) { c = next.get(c); r.customers.push(c); } }
    return evaluate(I, { routes });
  }
  /* cost and feasibility of a solution {routes:[{depot, customers}]} (0-based) */
  function evaluate(I, sol) {
    const viol = [], seen = new Array(I.n).fill(0), open = new Set(); let lat = 0, dist = 0;
    const routes = (sol.routes || []).filter(r => r.customers && r.customers.length).map(r => {
      let t = 0, load = 0, rl = 0, p = I.dep[r.depot];
      if (!p) viol.push('route from an unknown depot ' + (r.depot + 1));
      for (const c of r.customers) { const C = I.cus[c]; if (!C) { viol.push('unknown customer ' + (c + 1)); continue; } t += d2(p, C); rl += t; load += C[2]; seen[c]++; p = C; }
      if (load > I.Q + 1e-9) viol.push('route from depot ' + (r.depot + 1) + ' carries ' + load + ' > Q = ' + I.Q);
      open.add(r.depot); lat += rl; dist += t;
      return { depot: r.depot, customers: r.customers.slice(), load, latency: rl, length: t };
    });
    seen.forEach((k, c) => { if (k !== 1) viol.push('customer ' + (c + 1) + (k ? ' is visited ' + k + ' times' : ' is not visited')); });
    if (routes.length > I.Nv) viol.push(routes.length + ' routes > Nv = ' + I.Nv);
    if (open.size > I.Ng) viol.push(open.size + ' open depots > Ng = ' + I.Ng);
    return { open_depots: [...open].sort((a, b) => a - b), routes, objective: lat, distance: dist, violations: viol };
  }
  /* column values of a feasible solution (warm start) */
  function values(I, M, sol) {
    const v = new Float64Array(M.vars.length), key = new Map(M.arcs.map(a => [(a.fromDepot ? 'd' : 'c') + a.from + '_' + a.to, a]));
    const s = evaluate(I, sol); if (s.violations.length) return null;
    for (const d of s.open_depots) v[M.Y[d]] = 1;
    for (const r of s.routes) {
      let prev = 'd' + r.depot, left = r.customers.length, load = r.load;
      for (const c of r.customers) { const a = key.get(prev + '_' + c); if (!a) return null; v[a.x] = 1; v[a.g] = left; v[a.h] = load; left--; load -= I.cus[c][2]; prev = 'c' + c; }
    }
    return Array.from(v);
  }

  function toHighs(M, h, relax) {
    const nr = M.rows.length, starts = new Int32Array(nr + 1); let nz = 0;
    M.rows.forEach((r, k) => { starts[k] = nz; nz += r.idx.length; }); starts[nr] = nz;
    const indices = new Int32Array(nz), vals = new Float64Array(nz); let p = 0;
    M.rows.forEach(r => { for (let k = 0; k < r.idx.length; k++) { indices[p] = r.idx[k]; vals[p++] = r.val[k]; } });
    const hi = h.infinity, fix = x => (x === INF ? hi : x === -INF ? -hi : x);
    return { numCols: M.vars.length, numRows: nr,
      colCost: Float64Array.from(M.vars, v => v.cost), colLower: Float64Array.from(M.vars, v => fix(v.lb)), colUpper: Float64Array.from(M.vars, v => fix(v.ub)),
      rowLower: Float64Array.from(M.rows, r => fix(r.lo)), rowUpper: Float64Array.from(M.rows, r => fix(r.hi)),
      matrix: { format: 'csr', numRows: nr, numCols: M.vars.length, starts, indices, values: vals },
      integrality: Int32Array.from(M.vars, v => (relax || v.type === 'C' ? 0 : 1)) };
  }
  const gapOf = (ub, lb) => (isFinite(ub) && isFinite(lb) && ub > 0 ? Math.max(0, (ub - lb) / ub) : INF);

  /* LP relaxation bound */
  function lpBound(I, h) {
    const t0 = Date.now(), M = model(I), mdl = h.createModel(toHighs(M, h, true));
    try { mdl.options.set({ output_flag: false }); mdl.run(); const ok = mdl.getModelStatus() === h.constants.modelStatus.optimal;
      return { lb: ok ? mdl.getObjectiveValue() : -INF, status: ok ? 'optimal' : 'LP status ' + mdl.getModelStatus(), seconds: (Date.now() - t0) / 1000, vars: M.vars.length, rows: M.rows.length };
    } finally { mdl.dispose(); }
  }

  /* MIP. o: {seconds, start, report, incumbent, shouldStop} */
  function mipSolve(I, h, o) {
    o = o || {};
    const M = model(I), mdl = h.createModel(toHighs(M, h)), cb = h.constants.callbackType, t0 = Date.now();
    let last = 0, ub = INF, lbSeen = -INF, best = null;
    try {
      mdl.options.set({ output_flag: false, time_limit: o.seconds || 60, mip_rel_gap: 1e-6, mip_abs_gap: 1e-6 });
      if (o.start) { const v = values(I, M, o.start); if (v) { try { mdl.setSolution({ colValue: v }); best = evaluate(I, o.start); ub = best.objective; if (o.incumbent) o.incumbent(best, 'start'); } catch (e) { /* rejected */ } } }
      const progress = (d, force) => {
        if (isFinite(d.mip_dual_bound)) lbSeen = Math.max(lbSeen, d.mip_dual_bound);
        if (isFinite(d.mip_primal_bound) && d.mip_primal_bound < 1e20) ub = Math.min(ub, d.mip_primal_bound);
        const now = Date.now(); if (o.report && (force || now - last > 250)) { last = now; o.report({ lb: lbSeen, ub, gap: gapOf(ub, lbSeen), nodes: Number(d.mip_node_count || 0), seconds: (now - t0) / 1000 }); }
      };
      mdl.run({
        [cb.mipImprovingSolution](ev) { const d = ev.data; progress(d, true); if (d.mip_solution && o.incumbent) { try { best = decode(I, M, d.mip_solution); o.incumbent(best, 'highs'); } catch (e) { /* ignore */ } } },
        [cb.mipLogging](ev) { progress(ev.data, false); },
        [cb.mipInterrupt](ev) { progress(ev.data, false); if (o.shouldStop && o.shouldStop()) ev.interrupt(); },
      });
      const st = mdl.getModelStatus(), S = h.constants.modelStatus;
      let lb = Number(mdl.info.get('mip_dual_bound')); if (!isFinite(lb)) lb = lbSeen;
      let sol = null;
      try { const cv = mdl.getSolution().colValue; if (cv && cv.length === M.vars.length && mdl.info.get('primal_solution_status') === 2) sol = decode(I, M, cv); } catch (e) { sol = null; }
      if (!sol || (best && best.objective < sol.objective)) sol = sol || best;
      const proven = st === S.optimal && !!sol, cost = sol ? sol.objective : INF;
      const res = { status: proven ? 'optimal' : st === S.infeasible ? 'infeasible' : st === S.timeLimit ? 'time limit' : st === S.interrupted ? 'stopped' : 'status ' + st,
        proven, sol, cost, lb: proven ? cost : lb, nodes: Number(mdl.info.get('mip_node_count') || 0), seconds: (Date.now() - t0) / 1000, vars: M.vars.length, rows: M.rows.length };
      res.gap = proven ? 0 : gapOf(res.cost, res.lb);
      return res;
    } finally { mdl.dispose(); }
  }

  /* files */
  const num = x => (Number.isInteger(x) ? String(x) : String(+x.toPrecision(15)));
  function writeLP(M) {
    const L = M.comment.map(c => '\\ ' + c), term = (c, k, first) => (c < 0 ? ' - ' : first ? ' ' : ' + ') + (Math.abs(c) === 1 ? '' : num(Math.abs(c)) + ' ') + M.vars[k].name;
    let obj = ''; M.vars.forEach((v, k) => { if (v.cost) obj += term(v.cost, k, !obj); });
    L.push('Minimize', ' obj:' + (obj || ' 0'), 'Subject To');
    M.rows.forEach(r => { const e = r.idx.map((k, t) => term(r.val[t], k, t === 0)).join('');
      if (r.lo === r.hi) L.push(' ' + r.name + ':' + e + ' = ' + num(r.lo)); else { if (r.lo > -INF) L.push(' ' + r.name + '_lo:' + e + ' >= ' + num(r.lo)); if (r.hi < INF) L.push(' ' + r.name + '_hi:' + e + ' <= ' + num(r.hi)); } });
    L.push('Bounds'); M.vars.forEach(v => { if (v.type === 'C') L.push(' 0 <= ' + v.name + ' <= ' + num(v.ub)); });
    L.push('Binaries'); M.vars.forEach(v => { if (v.type === 'B') L.push(' ' + v.name); }); L.push('End');
    return L.join('\n') + '\n';
  }
  function writeMPS(M) {
    const L = M.comment.map(c => '* ' + c); L.push('NAME          ' + String(M.name).replace(/\s+/g, '_'), 'ROWS', ' N  obj');
    const R = []; M.rows.forEach(r => { if (r.lo === r.hi) R.push({ r, t: 'E', rhs: r.lo, nm: r.name }); else { if (r.lo > -INF) R.push({ r, t: 'G', rhs: r.lo, nm: r.name + '_lo' }); if (r.hi < INF) R.push({ r, t: 'L', rhs: r.hi, nm: r.name + '_hi' }); } });
    R.forEach(x => L.push(' ' + x.t + '  ' + x.nm));
    const col = M.vars.map(() => []); R.forEach(x => x.r.idx.forEach((k, t) => col[k].push([x.nm, x.r.val[t]])));
    L.push('COLUMNS'); let intOn = false;
    M.vars.forEach((v, k) => { const isI = v.type === 'B'; if (isI !== intOn) { L.push('    MARKER                 \'MARKER\'                 ' + (isI ? '\'INTORG\'' : '\'INTEND\'')); intOn = isI; }
      if (v.cost) L.push('    ' + v.name + '  obj  ' + num(v.cost)); col[k].forEach(([r, c]) => L.push('    ' + v.name + '  ' + r + '  ' + num(c))); if (!v.cost && !col[k].length) L.push('    ' + v.name + '  obj  0'); });
    if (intOn) L.push('    MARKER                 \'MARKER\'                 \'INTEND\'');
    L.push('RHS'); R.forEach(x => { if (x.rhs) L.push('    RHS  ' + x.nm + '  ' + num(x.rhs)); });
    L.push('BOUNDS'); M.vars.forEach(v => L.push(v.type === 'B' ? ' BV BND  ' + v.name : ' UP BND  ' + v.name + '  ' + num(v.ub))); L.push('ENDATA');
    return L.join('\n') + '\n';
  }
  /* solution file: lines "name value" (HiGHS, Gurobi, CPLEX-style); only the x columns are needed */
  function solutionFromFile(I, M, text) {
    const byName = new Map(M.vars.map((v, k) => [v.name, k])), val = new Float64Array(M.vars.length); let found = 0;
    for (const line of String(text).split(/\r?\n/)) { const p = line.trim().split(/\s+/); if (p.length < 2) continue; let k = byName.get(p[0]), v = Number(p[1]);
      if (k === undefined && p.length >= 3 && byName.has(p[1])) { k = byName.get(p[1]); v = Number(p[2]); } if (k !== undefined && isFinite(v)) { val[k] = v; found++; } }
    if (!found) throw new Error('No variable of this model was found in the file.');
    return { sol: decode(I, M, val), found };
  }

  return { LIMITS, parse, arcCount, checkModelable, maxPerRoute, model, decode, evaluate, values, toHighs, lpBound, mipSolve, writeLP, writeMPS, solutionFromFile, gapOf };
});
