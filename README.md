# Blaize's Avalanche Bulletin (PWA)

Single-page offline-first PWA combining JAN SW Hokkaido and Niseko Avalanche Info: merged morning summary bubble on top, side-by-side expandable verbatim reports below, and direct links to both originals. Serve this directory over HTTPS or loopback. No build is needed for the committed snapshot. The application uses relative URLs, including under a project subdirectory.

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Open http://127.0.0.1:8765/ online once. The saved indicator appears when the service worker is ready. Airplane mode uses the saved shell, seven-day data and chart images. Local storage backs up text when the browser has the shell but cannot retrieve either JSON file. Clearing site data removes those caches. Save Offline Copy produces an independent HTML file. Interactive features in that file require a browser that runs local JavaScript.

## Updates

- Run `python3 scripts/fetch_bulletins.py` with Python 3.10+ and curl. HTTPS certificate checks stay on throughout. The only data origins are [JAN](https://data.nadare.jp/avalanche_informations?locale=en) and [Niseko](https://niseko.nadare.info/).
- The Actions job polls on the hour and at half hours from 05:30 to 10:30 JST. Scheduled jobs can be delayed. Enable Actions and allow its bot to push data to main. Hosting must publish the new files after those pushes.
- Both JSON files carry the same seven-date window for independent recovery. The marker and sync time identify the last changed snapshot. Refresh reads the hosted copy. Inspect failures before publishing if either site's HTML changes.
- Edit `brand.json` and run `python3 scripts/build_brand.py` to regenerate icons, manifest and cache revision. Rerun after changing static client files. Danger colours and diagram encodings are fixed separately from the brand.
- The lab uses deterministic text matches. Quotes retain the source wording. Absence of a match conveys no assessment. The three-day change compares endpoints, and missing measurements stay blank. Numeric snow changes use reported snowfall amounts. Wind changes use speed only. Gate chips show published sentences without inferring current access.
- Feedback goes only to the clipboard or the device share sheet. There is no feedback service, telemetry collector, sign-in or private storage for field notes.
- `.github/workflows/update-bulletins.yml` commits updated snapshots to `main` and deploys directly to GitHub Pages via `actions/deploy-pages`.
