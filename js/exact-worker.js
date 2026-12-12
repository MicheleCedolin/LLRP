/* Web Worker for the exact solver of the LLRP page: HiGHS (WebAssembly, MIT licence, https://highs.dev; highs-js by
 * Ophir Lovasoa) runs here so that the page stays responsive. Nothing leaves the browser.
 *   page -> worker  {type: 'bound', text} | {type: 'mip', text, seconds, start}
 *   worker -> page  {type: 'progress', lb, ub, gap, nodes, seconds} | {type: 'incumbent', sol, source} | {type: 'done', ...} | {type: 'error', message}
 * Stop: the page terminates the worker and keeps the last solution and bound it received. */
'use strict';
importScripts('highs/highs.js', 'exact.js');
let highsP = null;
const getHighs = () => (highsP = highsP || Module({ locateFile: f => 'highs/' + f }));
self.onmessage = async e => {
  const m = e.data;
  try {
    const h = await getHighs(), I = LLRPExact.parse(m.text);
    if (m.type === 'bound') { const r = LLRPExact.lpBound(I, h); self.postMessage(Object.assign({ type: 'done', kind: 'bound' }, r)); }
    else if (m.type === 'mip') {
      const r = LLRPExact.mipSolve(I, h, { seconds: m.seconds, start: m.start,
        report: ev => self.postMessage(Object.assign({ type: 'progress' }, ev)),
        incumbent: (sol, source) => self.postMessage({ type: 'incumbent', sol, source }) });
      self.postMessage(Object.assign({ type: 'done', kind: 'mip' }, r));
    }
  } catch (err) { self.postMessage({ type: 'error', message: String(err && err.message || err) }); }
};
