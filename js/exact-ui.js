/* Exact-solution card of the LLRP Solver page: HiGHS in a Web Worker (js/exact-worker.js), model files for the
 * visitor's own solver and reading their solution files. Uses window.LLRPApp (app.js) and LLRPExact (js/exact.js). */
(function () {
  'use strict';
  const X = window.LLRPExact, $ = id => document.getElementById(id);
  if (!X || !$('ex-card')) return;
  const num = (v, d) => (v === null || v === undefined || !isFinite(v)) ? '–' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const PAL = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#7A5195', '#8C8C1F'];
  let rec = null, I = null, worker = null, busy = false, best = null, lb = -Infinity, hist = [], t0 = 0, result = null, timer = 0;
  const S = () => (window.LLRPApp && window.LLRPApp.state) || {};
  const track = name => { try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: name, title: name, event: true }); } catch (e) { /* counting is optional */ } };
  const pct = g => (isFinite(g) ? num(100 * g, 2) + ' %' : '–');
  const status = t => { $('ex-status').textContent = t; };
  const canSolve = () => (!I ? 'no instance is loaded' : X.checkModelable(I));

  function reset() {
    stop(true); rec = S().inst || null; best = null; lb = -Infinity; hist = []; result = null;
    let perr = '';
    try { I = rec && rec.text ? X.parse(rec.text) : null; } catch (e) { I = null; perr = e && e.message ? e.message : String(e); }
    const m = canSolve();
    $('ex-solve').disabled = $('ex-bound').disabled = !!m; $('ex-solve').title = $('ex-bound').title = m;
    $('ex-lp').disabled = $('ex-mps').disabled = $('ex-solfile').disabled = !I;
    status(perr ? 'Could not read this instance for the exact model: ' + perr : !I ? ((S().instances || []).length ? 'Choose an instance first.' : 'Loading the instance…') : m ? 'Exact solution not available: ' + m : 'Ready: ' + I.n + ' customers, ' + I.m + ' candidate depots, at most ' + I.Ng + ' open, at most ' + I.Nv + ' routes.' + (I.n > 40 ? ' With more than 40 customers a proof of optimality is unlikely within the time limit, but the lower bound and the gap are still valid.' : ''));
    draw();
  }
  function bestHeuristic() {
    const st = S(), geo = st.inst && st.inst.geo, ok = (st.results || []).filter(r => r.ok && isFinite(r.cost) && r.routes);
    if (!ok.length || !geo || !I) return null;
    const b = ok.reduce((a, c) => (c.cost < a.cost ? c : a)), routes = window.LLRPApp.parseRoutes(b.routes, geo).map(r => ({ depot: r.depot, customers: r.cust }));
    const ev = X.evaluate(I, { routes }); return ev.violations.length ? null : ev;
  }
  function draw() {
    $('ex-ub').textContent = best ? num(best.objective, 2) : '–';
    $('ex-lb').textContent = isFinite(lb) ? num(lb, 2) : '–';
    $('ex-gap').textContent = best && isFinite(lb) ? (result && result.proven ? '0 % (optimal)' : pct(X.gapOf(best.objective, lb))) : '–';
    const h = bestHeuristic(); $('ex-heur').textContent = h && isFinite(lb) ? pct(X.gapOf(h.objective, lb)) : '–';
    $('ex-dlsol').disabled = !best;
    drawConv(); drawMap();
  }
  function drawConv() {
    const el = $('ex-conv'), pts = hist.filter(p => isFinite(p.ub) || isFinite(p.lb)), W = 900, H = 280;
    if (!pts.length) { el.innerHTML = '<p class="muted">' + (busy ? 'Starting the solver…' : 'The best solution and the lower bound over time appear here while the solver runs.') + '</p>'; return; }
    const vals = []; pts.forEach(p => { if (isFinite(p.ub)) vals.push(p.ub); if (isFinite(p.lb)) vals.push(p.lb); });
    let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo || Math.abs(hi) * 0.01 || 1) * 0.08; lo -= pad; hi += pad;
    const tmax = Math.max(1, ...pts.map(p => p.s)), L = 64, R = 14, T = 28, B = 28;
    const xp = s => L + (W - L - R) * s / tmax, yp = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    const path = key => { let d = '', prev = null; pts.forEach(p => { const v = p[key]; if (!isFinite(v)) return; d += prev === null ? 'M' + xp(p.s) + ' ' + yp(v) : 'L' + xp(p.s) + ' ' + yp(prev) + 'L' + xp(p.s) + ' ' + yp(v); prev = v; });
      if (prev !== null) d += 'L' + xp(pts[pts.length - 1].s) + ' ' + yp(prev); return d; };
    el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Best solution and lower bound over time">' +
      '<path d="M' + L + ' ' + T + 'V' + (H - B) + 'H' + (W - R) + '" fill="none" stroke="currentColor" opacity=".35"/>' +
      '<text x="' + (L - 6) + '" y="' + yp(hi - pad) + '" text-anchor="end" font-size="12" fill="currentColor">' + num(hi - pad, 2) + '</text>' +
      '<text x="' + (L - 6) + '" y="' + yp(lo + pad) + '" text-anchor="end" font-size="12" fill="currentColor">' + num(lo + pad, 2) + '</text>' +
      '<text x="' + L + '" y="' + (H - 8) + '" font-size="12" fill="currentColor">0 s</text><text x="' + (W - R) + '" y="' + (H - 8) + '" text-anchor="end" font-size="12" fill="currentColor">' + num(tmax, 1) + ' s</text>' +
      '<path d="' + path('ub') + '" fill="none" stroke="var(--accent, #8a1c2b)" stroke-width="2"/><path d="' + path('lb') + '" fill="none" stroke="#0072B2" stroke-width="2"/>' +
      '<text x="' + L + '" y="16" font-size="12" fill="var(--accent, #8a1c2b)">■ best solution (upper bound)</text><text x="' + (L + 220) + '" y="16" font-size="12" fill="#0072B2">■ lower bound</text></svg>';
  }
  function drawMap() {
    const el = $('ex-map');
    if (!best || !I) { el.hidden = true; el.innerHTML = ''; $('ex-info').textContent = ''; return; }
    const W = 480, H = 300, P = 14, pts = I.cus.map(c => [c[0], c[1]]).concat(I.dep), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), sc = Math.min((W - 2 * P) / ((x1 - x0) || 1), (H - 2 * P) / ((y1 - y0) || 1));
    const ox = (W - (x1 - x0) * sc) / 2, oy = (H - (y1 - y0) * sc) / 2, Xp = v => (ox + (v - x0) * sc).toFixed(1), Yp = v => (H - oy - (v - y0) * sc).toFixed(1);
    const open = new Set(best.open_depots); let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Routes of the exact solution">';
    best.routes.forEach((r, k) => { const c = PAL[k % PAL.length], line = [I.dep[r.depot]].concat(r.customers.map(j => I.cus[j]));
      s += '<polyline points="' + line.map(p => Xp(p[0]) + ',' + Yp(p[1])).join(' ') + '" fill="none" stroke="' + c + '" stroke-width="1.6"><title>route ' + (k + 1) + ': depot ' + (r.depot + 1) + ', latency ' + num(r.latency, 2) + '</title></polyline>';
      r.customers.forEach(j => { s += '<circle cx="' + Xp(I.cus[j][0]) + '" cy="' + Yp(I.cus[j][1]) + '" r="3" fill="' + c + '"><title>customer ' + (j + 1) + '</title></circle>'; }); });
    I.dep.forEach((d, k) => { s += '<rect x="' + (Xp(d[0]) - 5) + '" y="' + (Yp(d[1]) - 5) + '" width="10" height="10" fill="' + (open.has(k) ? 'currentColor' : 'none') + '" stroke="currentColor"' + (open.has(k) ? '' : ' stroke-dasharray="2 2"') + '><title>depot ' + (k + 1) + (open.has(k) ? ' (open)' : '') + '</title></rect>'; });
    el.innerHTML = s + '</svg>'; el.hidden = false;
    $('ex-info').textContent = 'Total latency ' + num(best.objective, 2) + ' · open depots ' + best.open_depots.map(d => d + 1).join(', ') + ' · ' + best.routes.length + ' route(s): ' + best.routes.map(r => 'D' + (r.depot + 1) + ' → ' + r.customers.map(j => j + 1).join(' ')).join(' | ');
  }
  function setBusy(b) {
    busy = b; $('ex-stop').disabled = !b;
    if (b) $('ex-solve').disabled = $('ex-bound').disabled = $('ex-solfile').disabled = true;
    else { const m = canSolve(); $('ex-solve').disabled = $('ex-bound').disabled = !!m; $('ex-solfile').disabled = !I; }
  }
  function stop(silent) {
    if (worker) { worker.terminate(); worker = null; }
    clearInterval(timer);
    if (busy && !silent) status('Stopped after ' + num((Date.now() - t0) / 1000, 1) + ' s. ' + (best ? 'Best solution ' + num(best.objective, 2) + ', lower bound ' + (isFinite(lb) ? num(lb, 2) : '–') + '.' : ''));
    setBusy(false);
  }
  const push = () => hist.push({ s: (Date.now() - t0) / 1000, ub: best ? best.objective : Infinity, lb });
  const take = sol => { if (sol && (!best || sol.objective < best.objective - 1e-9)) { best = sol; push(); } };

  function start(kind) {
    if (!I || busy) return;
    const secs = Math.min(3600, Math.max(5, +$('ex-secs').value || 600));
    best = null; lb = -Infinity; hist = []; result = null; t0 = Date.now();
    try { worker = new Worker('js/exact-worker.js'); } catch (e) { status('Could not start the exact solver: ' + e.message); return; }
    setBusy(true); draw(); status('Loading HiGHS (about 4 MB, once per visit) and building the model…');
    const h = kind === 'mip' && $('ex-warm').checked ? bestHeuristic() : null;
    worker.onmessage = e => {
      const m = e.data;
      if (m.type === 'progress') { if (isFinite(m.lb)) lb = Math.max(lb, m.lb); push();
        status('Solving: best ' + (best ? num(best.objective, 2) : '–') + ', bound ' + (isFinite(lb) ? num(lb, 2) : '–') + ', gap ' + (best && isFinite(lb) ? pct(X.gapOf(best.objective, lb)) : '–') + ', ' + m.nodes + ' nodes, ' + num((Date.now() - t0) / 1000, 1) + ' s of ' + secs + ' s.'); }
      else if (m.type === 'incumbent') take(m.sol);
      else if (m.type === 'done') {
        result = m;
        if (m.kind === 'bound') { lb = Math.max(lb, m.lb); push(); status('Lower bound of the linear relaxation: ' + num(m.lb, 2) + ' (' + num(m.seconds, 1) + ' s). Every solution has at least this total latency.'); }
        else { take(m.sol); lb = m.proven && best ? best.objective : Math.max(lb, m.lb); push();
          status((m.proven ? 'Optimal: ' + num(best.objective, 2) + ' (proven by HiGHS)' : m.status === 'infeasible' ? 'No feasible solution (check Nv, Ng and Q)' : 'Stopped at the ' + m.status + ': best ' + (best ? num(best.objective, 2) : '–') + ', lower bound ' + num(lb, 2) + ', gap ' + (best ? pct(X.gapOf(best.objective, lb)) : '–')) +
            '. ' + num(m.seconds, 1) + ' s, ' + m.nodes + ' branch-and-bound nodes, ' + m.vars.toLocaleString('en-US') + ' variables.' + (best && isFinite(I.bks) && !m.proven ? ' Best known value ' + num(I.bks, 2) + '.' : '')); }
        worker.terminate(); worker = null; clearInterval(timer); setBusy(false);
      } else if (m.type === 'error') { status('Exact solver error: ' + m.message); stop(true); }
      draw();
    };
    worker.onerror = e => { status('Exact solver error: ' + (e.message || 'the worker failed') + '.'); stop(true); draw(); };
    timer = setInterval(() => { if (busy && (Date.now() - t0) / 1000 > secs + 60) { status('The solver did not stop at the time limit; stopped.'); stop(true); draw(); } }, 1000);
    track(kind === 'mip' ? 'exact-llrp' : 'bound-llrp');
    worker.postMessage(kind === 'mip' ? { type: 'mip', text: rec.text, seconds: secs, start: h ? { routes: h.routes.map(r => ({ depot: r.depot, customers: r.customers })) } : null } : { type: 'bound', text: rec.text });
  }
  function download(name, text) { track('download-llrp-' + name.split('.').pop());
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
  const base = () => 'llrp_' + String(I && I.name || 'instance').replace(/[^\w.-]+/g, '_');
  function exportModel(kind) { if (!I) return; const M = X.model(I); download(base() + (kind === 'lp' ? '.lp' : '.mps'), kind === 'lp' ? X.writeLP(M) : X.writeMPS(M));
    status('Model written: ' + M.vars.length.toLocaleString('en-US') + ' variables, ' + M.rows.length.toLocaleString('en-US') + ' constraints. Solve it with your own solver and load the solution file below.'); }

  $('ex-solve').addEventListener('click', () => start('mip'));
  $('ex-bound').addEventListener('click', () => start('bound'));
  $('ex-stop').addEventListener('click', () => stop(false));
  $('ex-lp').addEventListener('click', () => exportModel('lp'));
  $('ex-mps').addEventListener('click', () => exportModel('mps'));
  $('ex-dlsol').addEventListener('click', () => { if (!best) return;
    const lines = best.routes.map((r, k) => 'Route ' + (k + 1) + ' (depot ' + (r.depot + 1) + '): ' + r.customers.map(j => j + 1).join(' ') + '  latency ' + r.latency.toFixed(4));
    download(base() + '.exact.sol', lines.join('\n') + '\nTotal latency ' + best.objective.toFixed(4) + '\n# ' + (result && result.proven ? 'optimal (proven by HiGHS)' : 'best found; lower bound ' + (isFinite(lb) ? lb.toFixed(4) : '-')) + '\n'); });
  /* read by the PDF report (app.js): what this card shows now, or null before any exact run */
  window.LLRPExactState = () => (best || isFinite(lb) ? { instance: rec && rec.name, best: best ? best.objective : null, feasible: best ? !(best.violations && best.violations.length) : null,
    lb: isFinite(lb) ? lb : null, proven: !!(result && result.proven), kind: result ? result.kind : busy ? 'running' : 'file', status: result ? result.status : '', seconds: result ? result.seconds : null, nodes: result ? result.nodes : null, running: busy } : null);
  $('ex-solfile').addEventListener('change', async () => {
    const f = $('ex-solfile').files[0]; if (!f || !I) return;
    try { const r = X.solutionFromFile(I, X.model(I), await f.text()); stop(true); result = null; hist = []; lb = -Infinity; best = r.sol;
      status('Solution file ' + f.name + ': ' + r.sol.routes.length + ' routes, total latency ' + num(r.sol.objective, 2) + (r.sol.violations.length ? '; NOT feasible: ' + r.sol.violations.slice(0, 3).join('; ') : '; feasible') + '.'); }
    catch (err) { status('Could not read the solution file: ' + err.message + '.'); }
    $('ex-solfile').value = ''; draw(); });

  let seen = null;
  const sync = () => { const st = S(); if (st.inst !== seen) { seen = st.inst; reset(); } };
  document.addEventListener('llrp-instance', () => setTimeout(sync, 0));   // sent by app.js whenever an instance is selected
  setInterval(sync, 500);                                                  // fallback, e.g. for an instance loaded from a file
  reset();
})();
