/* Checks of the LLRP exact solver (node tests/exact_node.cjs [--quick]; OUT=file.jsonl writes the log).
 * 1. Random instances with n <= 8 (fixed seeds): MIP optimum = exhaustive optimum (dynamic programming over customer
 *    subsets: best open path from every depot, then partitions into at most Nv routes over at most Ng depots).
 * 2. The .lp and .mps files give the same optimum in HiGHS; a solution file is read back.
 * 3. Warm start is accepted; the LP bound never exceeds the optimum. */
const assert = require('assert'), fs = require('fs'), path = require('path');
const X = require(path.join(__dirname, '..', 'js', 'exact.js')), loadHighs = require(path.join(__dirname, '..', 'js', 'highs', 'highs.js'));
const quick = process.argv.includes('--quick');
let passed = 0; const test = async (name, f) => { await f(); passed++; console.log('[ ok ] ' + name); };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function randomInstance(seed, n, m) {
  const r = rng(seed), cus = [], dep = [];
  for (let d = 0; d < m; d++) dep.push([Math.round(r() * 100), Math.round(r() * 100)]);
  for (let j = 0; j < n; j++) cus.push([Math.round(r() * 100), Math.round(r() * 100), 1 + Math.floor(r() * 9)]);
  const tot = cus.reduce((s, c) => s + c[2], 0), Q = Math.max(Math.max(...cus.map(c => c[2])), Math.ceil(tot / (1 + Math.floor(r() * 3))));
  const minR = Math.ceil(tot / Q), Nv = Math.min(n, minR + Math.floor(r() * 3)), Ng = 1 + Math.floor(r() * m);
  return { name: 'rand' + seed, n, m, Q, Nv, Ng, dep, cus };
}
function bruteForce(I) {
  const { n, m } = I, N = 1 << n, dd = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), q = I.cus.map(c => c[2]);
  const P = Array.from({ length: N }, () => new Float64Array(n).fill(Infinity)), cnt = s => { let k = 0; while (s) { k += s & 1; s >>= 1; } return k; };
  for (let v = 0; v < n; v++) P[1 << v][v] = 0;
  for (let S = 1; S < N; S++) { const k = cnt(S); if (k < 2) continue; for (let v = 0; v < n; v++) if (S >> v & 1) { const R = S & ~(1 << v); let b = Infinity; for (let w = 0; w < n; w++) if (R >> w & 1) b = Math.min(b, dd(I.cus[v], I.cus[w]) * (k - 1) + P[R][w]); P[S][v] = b; } }
  const route = Array.from({ length: m }, () => new Float64Array(N).fill(Infinity));
  for (let S = 1; S < N; S++) { let load = 0; for (let v = 0; v < n; v++) if (S >> v & 1) load += q[v]; if (load > I.Q + 1e-9) continue; const k = cnt(S);
    for (let d = 0; d < m; d++) { let b = Infinity; for (let v = 0; v < n; v++) if (S >> v & 1) b = Math.min(b, dd(I.dep[d], I.cus[v]) * k + P[S][v]); route[d][S] = b; } }
  let best = Infinity;
  for (let D = 1; D < 1 << m; D++) { if (cnt(D) > I.Ng) continue;
    const r1 = new Float64Array(N).fill(Infinity); for (let S = 1; S < N; S++) for (let d = 0; d < m; d++) if (D >> d & 1) r1[S] = Math.min(r1[S], route[d][S]);
    let F = new Float64Array(N).fill(Infinity); F[0] = 0;
    for (let k = 1; k <= I.Nv; k++) { const G = F.slice(); for (let S = 1; S < N; S++) { const low = S & -S; for (let T = S; T; T = (T - 1) & S) if (T & low) { const v = F[S & ~T] + r1[T]; if (v < G[S]) G[S] = v; } } F = G; }
    best = Math.min(best, F[N - 1]); }
  return best;
}
(async () => {
  const h = await loadHighs(); const cases = []; let seed = 1;
  for (const [n, m] of [[4, 2], [5, 2], [6, 2], [6, 3], [7, 2], [7, 3], [8, 2], [8, 3]]) for (let k = 0; k < (quick ? 1 : 6); k++) cases.push(randomInstance(seed++, n, m));
  const log = [];
  await test(cases.length + ' random instances (n <= 8, fixed seeds): MIP optimum = exhaustive optimum (or both infeasible), solution feasible and its latency re-evaluated', () => {
    for (const I of cases) {
      const bf = bruteForce(I), r = X.mipSolve(I, h, { seconds: 60 });
      const rec = { id: I.name, n: I.n, m: I.m, Q: I.Q, Nv: I.Nv, Ng: I.Ng, brute: isFinite(bf) ? +bf.toFixed(6) : 'infeasible', mip: r.sol ? +r.sol.objective.toFixed(6) : null, status: r.status, seconds: +r.seconds.toFixed(3) };
      log.push(rec); console.log(JSON.stringify(rec));
      if (!isFinite(bf)) { assert.strictEqual(r.status, 'infeasible', I.name + ': no feasible solution exists but the MIP says ' + r.status); continue; }
      assert.ok(r.proven, I.name + ' not proven: ' + r.status);
      assert.strictEqual(r.sol.violations.length, 0, I.name + ': ' + r.sol.violations.join('; '));
      assert.ok(Math.abs(r.sol.objective - bf) < 1e-6 * Math.max(1, bf), I.name + ': mip ' + r.sol.objective + ' vs exhaustive ' + bf);
    }
  });
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, log.map(o => JSON.stringify(o)).join('\n') + '\n');
  await test('the .lp and .mps files give the same optimum; a solution file is read back', () => {
    const I = cases[cases.length - 1], M = X.model(I), r = X.mipSolve(I, h, { seconds: 60 });
    for (const [fmt, txt] of [['lp', X.writeLP(M)], ['mps', X.writeMPS(M)]]) {
      const md = h.createModel({ format: fmt, data: txt }); md.options.set({ output_flag: false, mip_rel_gap: 1e-9, mip_abs_gap: 1e-9 }); md.run();
      assert.ok(Math.abs(md.getObjectiveValue() - r.cost) < 1e-5 * Math.max(1, r.cost), fmt + ' ' + md.getObjectiveValue() + ' vs ' + r.cost);
      const cv = md.getSolution().colValue, text = Array.from(cv, (v, c) => md.getColName(c) + ' ' + v).join('\n'); md.dispose();
      const back = X.solutionFromFile(I, M, text); assert.ok(Math.abs(back.sol.objective - r.cost) < 1e-5 * Math.max(1, r.cost));
    }
  });
  await test('warm start is accepted and the LP bound never exceeds the optimum', () => {
    for (const I of cases.slice(-4)) { const r = X.mipSolve(I, h, { seconds: 60 }); let got = null; const r2 = X.mipSolve(I, h, { seconds: 60, start: r.sol, incumbent: (s, how) => { if (how === 'start') got = s.objective; } });
      assert.ok(got !== null && Math.abs(got - r.cost) < 1e-9); assert.ok(Math.abs(r2.cost - r.cost) < 1e-6 * Math.max(1, r.cost));
      const b = X.lpBound(I, h); assert.ok(b.lb <= r.cost + 1e-6, I.name + ' lb ' + b.lb + ' > ' + r.cost); }
  });
  console.log(passed + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
