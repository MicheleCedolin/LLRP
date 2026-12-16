#!/usr/bin/env python3
"""Fills in the result tables of performance.html from results/results.jsonl and results/meta.json.
The text between <!-- results:start --> and <!-- results:end --> is replaced; the rest of the page is left as it is."""
import json, os, re, statistics as st
from collections import OrderedDict
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..', '..'); PAGE = os.path.join(ROOT, 'performance.html')
rows = [json.loads(l) for l in open(os.path.join(HERE, 'results', 'results.jsonl')) if l.strip()]
meta = json.load(open(os.path.join(HERE, 'results', 'meta.json')))
fam = {o['name']: o['family'] for o in json.load(open(os.path.join(ROOT, 'data', 'instances.json')))}
FAM = {'prins': 'Prodhon', 'tuzun': 'Tuzun and Burke', 'barreto': 'Barreto'}
jobs = [l.split() for l in open(os.path.join(HERE, 'jobs.txt')) if l.strip()]
order = [a[1] for a in jobs]
def f(x, d=2): return '–' if x is None else f'{x:,.{d}f}'.replace(',', ' ')
def gapf(x):
    # The best known values are rounded to two decimals, so a run can end a hair below them; show that as 0.00.
    return f'{max(x, 0.0) if x > -0.005 else x:.2f}'
quick = OrderedDict(); exact = {}
for r in sorted(rows, key=lambda r: (order.index(r['inst']), r.get('seed', 0))):
    if r['mode'] == 'quick': quick.setdefault(r['inst'], []).append(r)
    else: exact[r['inst']] = r
out = [f'<p class="small">Measured on {meta["date"]} on a cloud machine ({meta["cpu"]}, {meta["cores"]} cores, Node.js {meta["node"]}), '
       f'{meta["parallel_jobs"]} runs at a time.</p>',
       '<h2 id="quick">Quick start</h2>',
       '<p>Each instance was solved three times (seeds 1, 2 and 3) with the setting that Quick start uses. Gap is the cost above the best known value, in percent.</p>',
       '<div class="tw"><table class="perf"><thead><tr><th>Instance</th><th>Set</th><th>Customers</th><th>Depots</th><th>Best known</th><th>Mean gap %</th><th>Best gap %</th><th>Worst gap %</th><th>Mean time s</th></tr></thead><tbody>']
allg, allt = [], []
for k, rs in quick.items():
    g = [r['gap'] for r in rs]; t = [r['secs'] for r in rs]; allg += g; allt += t; r0 = rs[0]
    out.append(f'<tr><td>{k}</td><td class="l">{FAM.get(fam.get(k), "")}</td><td>{r0["n"]}</td><td>{r0["m"]}</td><td>{f(r0["bks"])}</td><td>{gapf(st.mean(g))}</td><td>{gapf(min(g))}</td><td>{gapf(max(g))}</td><td>{f(st.mean(t), 1)}</td></tr>')
hit = sum(1 for g in allg if g <= 0.005)
out.append(f'</tbody><tfoot><tr><td>All {len(quick)} instances</td><td></td><td></td><td></td><td></td><td>{gapf(st.mean(allg))}</td><td></td><td></td><td>{f(st.mean(allt), 1)}</td></tr></tfoot></table></div>')
out.append(f'<p>{hit} of the {len(allg)} runs ended within 0.005 % of the best known value; the largest gap of a single run was {gapf(max(allg))} %.</p>')
if exact:
    out += ['<h2 id="exact">Solve exactly</h2>',
            '<p>The exact model (a mixed-integer program solved with HiGHS) on four small instances, with a limit of 5 minutes each. '
            'Lower bound is the best proven bound; when it equals the cost, the solution is optimal.</p>',
            '<div class="tw"><table class="perf"><thead><tr><th>Instance</th><th>Best known</th><th>Cost found</th><th>Lower bound</th><th>Time s</th><th>Result</th></tr></thead><tbody>']
    for k in [a[1] for a in jobs if a[0] == 'exact.cjs']:
        r = exact.get(k)
        if not r: continue
        res = 'optimal' if r['status'] == 'optimal' else 'time limit reached, ' + gapf(100 * r['mipgap']) + ' % from the bound'
        out.append(f'<tr><td>{k}</td><td>{f(r["bks"])}</td><td>{f(r["cost"])}</td><td>{f(r["lb"])}</td><td>{f(r["seconds"], 0)}</td><td class="l">{res}</td></tr>')
    out.append('</tbody></table></div>')
html = open(PAGE, encoding='utf-8').read()
new = re.sub(r'(<!-- results:start -->).*?(<!-- results:end -->)', lambda m: m.group(1) + '\n' + '\n'.join(out) + '\n' + m.group(2), html, flags=re.S)
open(PAGE, 'w', encoding='utf-8').write(new); print('performance.html: %d quick runs, %d exact runs' % (len(allg), len(exact)))
