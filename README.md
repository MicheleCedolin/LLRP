# LLRP Solver

Latency location-routing heuristics that run in your browser.

**Open the app: https://michelecedolin.github.io/LLRP/** &nbsp;·&nbsp; [Learn page](https://michelecedolin.github.io/LLRP/learn.html) &nbsp;·&nbsp; [**Get it from the Microsoft Store**](https://apps.microsoft.com/detail/9P8HNWZV2QVK)

The latency location-routing problem (LLRP) asks which depots to open (at most *p*) and how to route vehicles from them to customers so that the **sum of customer arrival times** is as small as possible. Routes are open: a vehicle does not return to its depot.

The solvers are written in C++ and compiled to WebAssembly, so everything runs locally in your browser. Nothing is installed and no instance data is sent to a server; the live page only sends anonymous counts to GoatCounter: page views and a few named events (example loaded, run started, run finished, file downloaded, app installed or opened). Instances, settings and results are never sent; see `privacy.html` for the full list.

## What you can do

- Choose one of 76 built-in benchmark instances (Tuzun-Burke, Prodhon, Barreto) with their best known solutions (sources in [DATA.md](DATA.md)), or upload your own `.inst` file. The app explains the file format and offers a template.
- Pick one of 19 metaheuristics and the local-search operators, set seeds and a time limit, and see the gap to the best known solution, the routes and the convergence.
- Read the Learn page for the problem definition, the mathematical model, the operators and the literature.

## Microsoft Store

LLRP Solver is listed in the Microsoft Store for Windows 10 and 11 as [LLRP Solver](https://apps.microsoft.com/detail/9P8HNWZV2QVK) (Store ID 9P8HNWZV2QVK, free). The Store package opens the same site in its own Microsoft Edge window, so it always shows the current version.

## Branches and source layout

| Branch | Content |
|---|---|
| `main` | the complete source of the web app (this tree) plus `README.md`, `LICENSE`, `CITATION.cff`, `DATA.md`, `THIRD_PARTY_NOTICES.md`. This is the branch that releases (and the Zenodo archive) are taken from. |
| `gh-pages` | the deployed copy of the same site, served by GitHub Pages at the address above. |

Main source files: `index.html`, `app.js`, `worker.js` (user interface and solver jobs), `learn.html` / `learn.js` (Learn page), `guide.html`, `js/` (exact-solution card, HiGHS WebAssembly, PDF report), `data/` (76 benchmark instances, method and operator tables), `wasm/` (prebuilt WebAssembly solvers), `sw.js`, `manifest.webmanifest` and `pwa.js` (installable app), `tests/`, `tools/`.

## Related repository

Research code (C++ engine, experiments, paper material): https://github.com/MicheleCedolin/Latency-Location-Routing-Problem

## How to cite

If you use the app in your work, please cite this repository together with the papers listed on the Learn page (section 6) and, if you use the built-in instances, their original sources ([DATA.md](DATA.md)):

> Cedolin, M. (2026). *LLRP Solver: latency location-routing heuristics in the browser* (version 1.0.0) [Software]. Zenodo. https://doi.org/10.5281/zenodo.25152411

The DOI above stands for all versions and always resolves to the latest one; version 1.0.0 is https://doi.org/10.5281/zenodo.25152412.

GitHub's "Cite this repository" button (right-hand sidebar) gives the same reference as BibTeX or APA, generated from [`CITATION.cff`](CITATION.cff).

## Data and third-party components

The benchmark instances were created by other researchers and are credited in [DATA.md](DATA.md); they are not covered by this project's licence. Third-party components that are bundled with the site are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

The original code and text of this project are released under the [MIT License](LICENSE). The benchmark data ([DATA.md](DATA.md)) and third-party components ([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)) are not covered by it.
