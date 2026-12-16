// node tools/benchmark/exact.cjs <instance-name> <seconds>  -> one JSON line
// The page's "Solve exactly" model (HiGHS, cold start) with a time limit.
const path = require('path'), R = path.join(__dirname, '..', '..');
const X = require(path.join(R, 'js/exact.js')), loadHighs = require(path.join(R, 'js/highs/highs.js')), man = require(path.join(R, 'data/instances.json'));
const [name, sec] = [process.argv[2], +process.argv[3]]; const raw = man.find(o => o.name === name); const I = X.parse(raw.text);
(async () => {
  const h = await loadHighs(), t = Date.now(); const r = X.mipSolve(I, h, { seconds: sec });
  console.log(JSON.stringify({ app: 'LLRP', mode: 'exact', inst: name, n: raw.n, m: raw.m, bks: raw.bks, limit: sec, status: r.status, cost: r.cost, lb: r.lb,
    mipgap: r.gap, seconds: r.seconds != null ? r.seconds : (Date.now() - t) / 1000, gap: 100 * (r.cost - raw.bks) / raw.bks }));
})();
