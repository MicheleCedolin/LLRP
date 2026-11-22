// Time-target budget sizing for the budget-driven metaheuristics.
// The solvers take a budget (restarts, iterations, generations) and stop by themselves, so a run always
// ends with its best solution; nothing is interrupted. To make a run last about T seconds, the page times
// a few short pilot runs on this device, grows the budget until a pilot is long enough to measure, and
// extrapolates the final budget from the two longest pilots (time = fixed + rate * budget).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LLRPCalib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // runOnce(budget, timeoutSeconds) -> Promise<{ seconds, timedOut }>  (one complete run, total wall seconds)
  // opts: { targetSeconds, defaultBudget, minBudget = 1, isCancelled(), onPilot(budget, seconds) }
  // Returns { budget, predicted, pilots, tooSlow, minSeconds, cancelled }.
  async function sizeBudget(runOnce, opts) {
    const T = opts.targetSeconds;
    const bMin = opts.minBudget || 1;
    const cancelled = opts.isCancelled || (() => false);
    const note = opts.onPilot || (() => {});
    const pilots = [];                       // [budget, seconds] of completed pilots
    let spent = 0;

    // Smallest run. The first call also loads and compiles the module, so a quick result is measured twice.
    let r = await runOnce(bMin, T);
    if (cancelled()) return { cancelled: true, pilots };
    if (r.timedOut) return { tooSlow: true, minSeconds: T, pilots, cancelled: false };
    spent += r.seconds;
    if (r.seconds < 0.3) {
      r = await runOnce(bMin, T);
      if (cancelled()) return { cancelled: true, pilots };
      if (r.timedOut) return { tooSlow: true, minSeconds: T, pilots, cancelled: false };
      spent += r.seconds;
    }
    pilots.push([bMin, r.seconds]);
    note(bMin, r.seconds);
    if (r.seconds >= T) return { tooSlow: true, minSeconds: r.seconds, pilots, cancelled: false };

    // Grow the budget until a pilot is long enough (>= 8 % of T) or the pilots have used 40 % of T.
    let b = bMin, t = r.seconds;
    for (let step = 0; step < 6 && t < 0.08 * T && spent < 0.4 * T; step++) {
      const g = Math.min(20, Math.max(2, 0.12 * T / Math.max(t, 0.003)));
      const nb = Math.max(b + 1, Math.round(b * g));
      const q = await runOnce(nb, Math.max(0.5 * T, 0.5));
      if (cancelled()) return { cancelled: true, pilots };
      if (q.timedOut) break;                 // far more expensive than the linear guess: stop growing
      spent += q.seconds;
      b = nb; t = q.seconds;
      pilots.push([b, t]);
      note(b, t);
    }

    // time = a + rate * budget, through the two longest pilots (single pilot: through the origin).
    let a = 0, rate = t / b;
    if (pilots.length >= 2) {
      const [b1, t1] = pilots[pilots.length - 2];
      if (b > b1 && t > t1) { rate = (t - t1) / (b - b1); a = Math.max(0, t - rate * b); }
    }
    const budget = Math.max(bMin, Math.min(Math.floor((T - a) / rate), b * 60));
    return { budget, predicted: a + rate * budget, pilots, tooSlow: false, cancelled: false };
  }

  return { sizeBudget };
});
