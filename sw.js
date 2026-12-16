/* Service worker: makes the site work offline and installable (PWA).
 * Every file the browser needs is downloaded once, at install, into one cache whose name carries a content hash
 * of the whole site (BUILD); requests are then answered from that cache, so the solver, its WebAssembly engine and
 * the bundled instances work without a network connection, and a page never mixes files of two releases.
 * Any change to a site file changes BUILD and therefore this file: the browser installs the new worker in the
 * background and the page offers a "Reload" (see pwa.js). Requests to other sites (GoatCounter) are not touched.
 * The block between the PRECACHE markers is written by `node tools/build_sw.mjs`; do not edit it by hand. */
'use strict';
// @@PRECACHE-BEGIN
const PREFIX = "llrp-";
const BUILD = '67fe60d52335';
const FILES = [
  "app.js",
  "calib.js",
  "data/cite.json",
  "data/instances.json",
  "data/methods.json",
  "data/operators.json",
  "fam-picker.js",
  "family.css",
  "fonts/LICENSE-LibreBaskerville.txt",
  "fonts/libre-baskerville-latin-700-normal.woff2",
  "fonts/libre-baskerville-latin-ext-700-normal.woff2",
  "guide.html",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon.svg",
  "icons/maskable-512.png",
  "index.html",
  "js/cite.js",
  "js/exact-ui.js",
  "js/exact-worker.js",
  "js/exact.js",
  "js/guide.js",
  "js/highs/LICENSE",
  "js/highs/highs.js",
  "js/highs/highs.wasm",
  "js/report-pdf.js",
  "learn.html",
  "learn.js",
  "manifest.webmanifest",
  "performance.html",
  "privacy.html",
  "pwa.js",
  "route-player.js",
  "style.css",
  "vendor/katex/LICENSE",
  "vendor/katex/fonts/KaTeX_AMS-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2",
  "vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2",
  "vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Main-Bold.woff2",
  "vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2",
  "vendor/katex/fonts/KaTeX_Main-Italic.woff2",
  "vendor/katex/fonts/KaTeX_Main-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2",
  "vendor/katex/fonts/KaTeX_Math-Italic.woff2",
  "vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2",
  "vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2",
  "vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Script-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Size1-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Size2-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Size3-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Size4-Regular.woff2",
  "vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2",
  "vendor/katex/katex.min.css",
  "wasm/llrp_fast.js",
  "wasm/llrp_fast.wasm",
  "wasm/llrp_native.js",
  "wasm/llrp_native.wasm",
  "worker.js"
];
// @@PRECACHE-END

const CACHE = PREFIX + BUILD;
const SCOPE = self.registration.scope;
const URLS = FILES.map(f => new URL(f, SCOPE).href);

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CACHE).then(c => c.addAll(URLS.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', ev => {
  ev.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', ev => {
  const d = ev.data || {};
  if (d.type === 'skip-waiting') self.skipWaiting();
});
self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(SCOPE)) return;
  const nav = req.mode === 'navigate';
  url.hash = ''; url.search = '';                   // ?v=… cache busters and shareable links map to the cached file
  if (url.href === SCOPE) url.href = SCOPE + 'index.html';
  ev.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(url.href);
    if (hit) return hit;
    try { return await fetch(req); }
    catch (e) {
      if (nav) { const home = await c.match(SCOPE + 'index.html'); if (home) return home; }
      throw e;
    }
  }));
});
