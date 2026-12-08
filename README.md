# EPM AI · Energy Portfolio Management (React rebuild)

React 19 + TypeScript + TanStack Router + Vite + Tailwind + shadcn/ui + Recharts.
All data is a seeded simulation (no backend) ported from the original `EPM_AI1.html`.

## Run
```bash
pnpm i
pnpm dev        # http://localhost:5173
pnpm build      # -> dist/
```



## Structure
```
src/
  data/engine.ts     simulation: 96 blocks, plants, merit-order optimise, WK/MO/YR/LT aggregates, DR, catalogs
  data/model.ts      per module × horizon KPIs + chart specs (G(mod, tf)), alerts, home KPIs
  data/insights.ts   sub-metrics, AI recs, workflow steps, lenses, drill-downs, report content
  theme/             ThemeProvider (4 palettes × light/dark/system) + themes.css (generated),
                     legendColors.ts + LegendColorsProvider (shared chart series colours)
  lib/               glossary (35 terms, KPI ⓘ tooltips), horizon (?h= in URL), side-panel context
  components/        AppShell, HorizonRuler, Kpis, Chart/Spark, SidePanel, blocks
  pages/             Overview, Module, Horizon, Reports, Glossary, NotFound
  router.tsx         /  /modules/$moduleId  /horizon  /reports  /glossary   (search: ?h=dr|id|da|wk|mo|yr|lt)
```

## Customise
- Themes: edit `scripts/gen-themes.py`, then `python3 scripts/gen-themes.py` → `src/theme/themes.css`.
- Chart series colours: see "Legend colours" below.
- Router uses browser history with readable URLs (see "Deployment" below).
- Real data: replace the generators in `src/data/engine.ts`; `model.ts`/`insights.ts` only read from it.

## Legend colours (chart series)

Every chart series on every page takes its colour from **one** list, so a series looks the same
everywhere. Users can change them under **Theme menu → Legends** (`/theme/legends`). The list covers
named series (Actual, System Forecast, Rostering, weather, market, supply sources, consumer
categories, venues, drawal, costs, schedule deviation, plant DC/SG, day periods…), general bars and
status colours, and two ordered **palettes** (stacked / line) for series whose names come from the
data (plants, categories). `stackColor(name, i)` / `lineColor(name, i)` give such a series its fixed
colour when its name is a known one (Solar, IEX, Domestic…), else palette slot `i`.

- The list lives in `src/theme/legendColors.ts`: one entry per key with a light-mode and a dark-mode colour.
- Colour a series with `lg("<key>")` (e.g. `stroke={lg("actual")}`). In chart specs (`data/model.ts`,
  `data/insights.ts`) use `color: "lg:<key>"`. Never give such a series a hex value, `cv("--…")` or a
  `--ch-*` token.
- Highcharts: import `Chart` from `@/components/chart/HChart`, not `@highcharts/react`, so `lg()`
  colours are resolved for hover, opacity and export.
- The demand calendar's `--dc-s1…s8`, `--dc-sur/def/surhi/defhi` CSS variables point at the legend
  colours (stack palette, Surplus, Deficit); don't give them hex values again.
- New series: add a key to `LEGENDS` (pick colours that the Legends page reports as visible), then use
  `lg()`. If the series name has another spelling in the code, add it to `ALIASES` in
  `src/theme/legendColors.test.ts`.
- `npm test` fails when a chart series gets its own colour: a legend-named series, a Recharts
  `<Line>/<Bar>/<Area>/<Cell>` or Highcharts series with a hex / `cv("--…")` / `--ch-*` colour, a
  palette token in a `src/data` chart spec, or a new hex palette array. It also fails when the
  default colours are too faint or too close within a group. A line that is deliberately not a legend series can
  carry `// legend-ok: <reason>`.
- User colours are kept in localStorage for now; the settings API replaces `loadLegendOverrides` /
  `saveLegendOverrides` in `src/theme/LegendColorsProvider.tsx`.

## Deployment (readable URLs)

The app uses normal URLs such as `/planning/week-ahead/supply-availability?week=2026-11-09` (no `#`).
Routes are handled in the browser, so the web server must answer **every path** with `index.html`
(SPA fallback); otherwise refreshing a deep link gives a 404. `npm run dev` / `npm run preview` already do this.

- **Nginx**: in the frontend's `server` block: `location / { try_files $uri $uri/ /index.html; }`
- **FastAPI serving `dist/`**: add a catch-all route that returns `index.html` for paths that are not `/api/…` or a real file.

Old links (`/#/horizon?h=wk&mod=supply`) still work: they are moved to the readable form on load.
The URL ↔ route mapping is in `src/lib/prettyUrls.ts`.
