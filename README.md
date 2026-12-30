# AlphaSator

Universal 5×5 Sator Square Atlas — an exhaustive combinatorial solver and interactive epigraphic explorer across world languages and writing systems.

**Live demo:** [alphasator.vercel.app](https://alphasator.vercel.app)

## Highlights

- **82 languages analyzed, 60 solved:** **494,163** strict 4-way symmetric 5×5 Sator squares (**178,694** exact 5/5 unaccented), drawn from **1,805,854** normalized 5-letter word forms.
- **7 writing systems solved:** Arabic, Armenian, Cyrillic, Georgian, Greek, Hebrew, and Latin (with script-aware Unicode normalization, RTL layout support, diacritic folding, and final-letter handling).
- **Multi-tier open lexicons:** combines official Scrabble wordlists (Collins CSW24, FILE 2027 RC1, ODS9, ZINGA, Tanglet DE, OpenTaal NL, SJP.PL, LOC 6.0, Netskrafl IS, NSF 2026, TDK/TLA), expanded Hunspell dictionaries (`wooorm/dictionaries`), Wiktionary/Kaikki multilingual lists, and verified Valencian/Catalan data (AVL DNV, IEC DIEC2, DCVB).
- **Custom Dictionary Lab (100% client-side):** upload or paste your own dictionary and solve 5×5 Sator squares directly in your browser using a Web Worker — zero data leaves your device. Supports `.txt`, `.dic + .aff`, `.oxt`, `.zip`, `.gz`, `.csv`, `.tsv`, `.json`, `.jsonl` (Kaikki), `.xml`/`.xdxf`, `.dsl`, `.md`, and `.html`, with JSON and CSV export.
- **Interactive explorer:** hover word definitions, live Wiktionary lookups, axis highlighting, deep-linking (`?lang=&q=&sq=`), and Pompeian 79 AD reference view.

## Scripts

- `npm run dev` — starts the local Vite development server.
- `npm test` — runs Vitest unit and dataset symmetry verification tests.
- `npm run build` — type-checks and builds the production bundle.
- `npm run preview` — serves the production build locally.
- `npm run e2e` — runs headless Chrome CDP end-to-end verification (override browser with `CHROME_PATH`).
- `npm run data:build` — downloads open wordlists, solves 5×5 Sator squares, fetches Wiktionary definitions, and outputs `public/data/index.json` and `public/data/languages/*.json`.

### Optional environment variables

- `ALPHASATOR_CACHE_DIR` — directory used by `scripts/build_alphasator.py` to cache downloaded lexicons (defaults to `.cache/`).
- `SATOR_VALENCIA_JSON` — optional path to a precomputed verified Valencian/Catalan JSON dataset (`avlVerified` / `diec2Verified`) for `ca-valencia` and `ca`.
- `VITE_SENTRY_DSN` — optional Sentry DSN for client-side error reporting (`sendDefaultPii: false`, wrapped in a React `ErrorBoundary`). If unset, Sentry remains inactive.

## Data Notice & Attribution

This repository only stores the derived 5×5 Sator square shards and referenced headword metadata under `public/data/` — it does **not** redistribute full third-party Scrabble or Hunspell dictionaries. Source credits:

- `kamilmielnik/scrabble-dictionaries` (Scrabble lists)
- `wooorm/dictionaries` (Hunspell `.dic`/`.aff` dictionaries)
- `eymenefealtun/all-words-in-all-languages` (Wiktionary/Kaikki & LibreOffice wordlists)
- Wiktionary REST / MediaWiki API for live and cached definitions
- AVL DNV, IEC DIEC2, and DCVB for Valencian and Catalan verification

## Credits

Developed by **Jordi Palau & Fran Yera** (December 2026).

## License

Source code is licensed under the [MIT License](LICENSE).
