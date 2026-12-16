// node tools/benchmark/quick.cjs <instance-name> [seconds] [seeds]  -> one JSON line per seed
// The Quick start setting as the page runs it: GRASP with the MJL16 operators and first-improvement descent, budget sized on
// this machine with the page's own calibration (calib.js, pilot runs with the first seed) so that a run takes about 10 s,
// then seeds 1 to 3 with that budget. Each run uses a fresh WebAssembly instance, as the page's worker does.
const path = require('path'), fs = require('fs'), R = path.join(__dirname, '..', '..');
const insts = require(path.join(R, 'data/instances.json')), meth = require(path.join(R, 'data/methods.json')).methods;
const ops = require(path.join(R, 'data/operators.json')).presets.MJL16.join(',');
const Calib = require(path.join(R, 'calib.js'));
const [name, T, NS] = [process.argv[2], +(process.argv[3] || 10), +(process.argv[4] || 3)];
const I = insts.find(o => o.name === name), M = meth.find(m => m.id === 'grasp');
if (!I) { console.error('unknown instance ' + name); process.exit(1); }
const src = fs.readFileSync(path.join(R, 'wasm/llrp_native.js'), 'utf8');
const factory = new Function('module', 'exports', 'require', '__dirname', src + '\n;return (typeof Solver_native!=="undefined"?Solver_native:module.exports);')({ exports: {} }, {}, require, path.join(R, 'wasm'));
const bin = fs.readFileSync(path.join(R, 'wasm/llrp_native.wasm'));
async function run(seed, b) {
  const out = [], t = Date.now();
  const Mo = await factory({ noInitialRun: true, wasmBinary: bin, print: s => out.push(s), printErr: s => out.push(s) });
  Mo.FS.writeFile('/instance.inst', I.text);
  Mo.ccall('run_cli', 'number', ['string'], [['--instance', '/instance.inst', '--algo', 'meta', '--meta', 'grasp', '--method', 'first', '--preset', ops, '--seed', String(seed), M.budget.flag, String(b)].join(' ')]);
  const m = /^(?:final_cost|bestz)\s+(\S+)/m.exec(out.join('\n'));
  return { seconds: (Date.now() - t) / 1000, cost: m ? parseFloat(m[1]) : null };
}
(async () => {
  const cal = await Calib.sizeBudget(async (b) => ({ seconds: (await run(1, b)).seconds, timedOut: false }), { targetSeconds: T, defaultBudget: M.budget.default });
  for (let s = 1; s <= NS; s++) {
    const r = await run(s, cal.budget);
    console.log(JSON.stringify({ app: 'LLRP', mode: 'quick', inst: I.name, n: I.n, m: I.m, bks: I.bks, seed: s, T, budget: cal.budget,
      secs: r.seconds, cost: r.cost, gap: r.cost != null ? 100 * (r.cost - I.bks) / I.bks : null }));
  }
})();
