# EPM AI

## Chart series colours
Every chart series on every page takes its colour only from the shared registry in
`src/theme/legendColors.ts`: `lg("<key>")` in components, `"lg:<key>"` in chart specs (`src/data/*`),
`stackColor(name, i)` / `lineColor(name, i)` for series named by the data. Never hex, `cv("--…")`,
`--ch-*` or a new palette array for a series (UI chrome such as axes, grids and buttons is fine).
Highcharts charts import `Chart` from `@/components/chart/HChart`. A new series gets a new key in
`DEFS` first (the Legends page and `npm test` check its visibility). `npm test` enforces
this (`src/theme/legendColors.test.ts`). Details: README → "Legend colours".
