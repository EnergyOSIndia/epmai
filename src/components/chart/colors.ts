/** Colour keys → CSS variables:
 *   "lg:actual"            → var(--lg-actual)   a chart series: shared legend colour (Theme → Legends)
 *   "--demand", "--c-solar" → var(--ch-demand)  palette tokens for everything else (status, accents)
 *  A series that has a legend key (theme/legendColors.ts) must use "lg:<key>", never a token. */
export const cv = (key: string) =>
  key.startsWith("lg:") ? `var(--lg-${key.slice(3)})` : `var(--ch-${key.replace(/^--/, "")})`;
