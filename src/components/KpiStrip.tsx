// The `.dc-kpis` strip (styled by DemandCalendar.css, loaded globally): a row of
// KPI cards, each a [label, value, caption, tone] tuple. With `tone` (default)
// the value div carries the tuple's tone class (e.g. "neg" / "pos"); the
// day-box / modal strips pass tone={false} for a plain value — the two exact
// variants found in the 8 copies this consolidates (refactor Step 5).

export function KpiStrip({ items, tone = true }: { items: readonly string[][]; tone?: boolean }) {
  return (
    <section className="dc-kpis">
      {items.map((k) => (
        <div className="dc-kpi" key={k[0]}>
          <div className="l">{k[0]}</div>
          <div className={tone ? "v " + k[3] : "v"}>{k[1]}</div>
          <div className="n">{k[2]}</div>
        </div>
      ))}
    </section>
  );
}
