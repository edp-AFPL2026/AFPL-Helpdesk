import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/* Same colours as the status counters, always paired with a text label / number so colour is never the only clue */
export const STATUS_COLORS = { Open: '#d93029', 'In Progress': '#c77d0a', Closed: '#1e8e5a' };

/** Pie of Open / In Progress / Closed. counters = { open, in_progress, closed, total } */
export function StatusPie({ counters, height = 240 }) {
  const rows = [
    { name: 'Open', value: counters.open },
    { name: 'In Progress', value: counters.in_progress },
    { name: 'Closed', value: counters.closed },
  ];
  if (counters.total === 0) return <div className="empty">No complaints to show.</div>;
  // largest-remainder rounding — guarantees percentages always sum to exactly 100
  const pcts = (() => {
    const raw = rows.map((r) => (counters.total ? (r.value / counters.total) * 100 : 0));
    const f = raw.map(Math.floor);
    let rem = 100 - f.reduce((s, v) => s + v, 0);
    raw.map((v, i) => ({ i, frac: v - f[i] }))
       .sort((a, b) => b.frac - a.frac)
       .forEach(({ i }) => { if (rem-- > 0) f[i]++; });
    return f;
  })();
  const ariaLabel = `Ticket status: ${rows.map((r) => `${r.value} ${r.name}`).join(', ')}`;
  return (
    <div className="pie-wrap">
      <div style={{ width: '100%', maxWidth: 260, height, position: 'relative' }} role="img" aria-label={ariaLabel}>
        <div className="pie-center" aria-hidden="true">
          <b>{counters.total}</b>
          <span>tickets</span>
        </div>
        <ResponsiveContainer>
          <PieChart aria-hidden="true">
            <Pie data={rows.filter((r) => r.value > 0)} dataKey="value" nameKey="name" innerRadius="48%" outerRadius="85%" paddingAngle={2} isAnimationActive={false}>
              {rows.filter((r) => r.value > 0).map((r) => (
                <Cell key={r.name} fill={STATUS_COLORS[r.name]} />
              ))}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="pie-legend">
        {rows.map((r, i) => (
          <li key={r.name}>
            <span className="dot" style={{ background: STATUS_COLORS[r.name] }} />
            <span>{r.name}</span>
            <b>{r.value}</b>
            <span className="muted small">{pcts[i]}%</span>
          </li>
        ))}
        <li className="pie-total">
          <span />
          <span>Total</span>
          <b>{counters.total}</b>
          <span />
        </li>
      </ul>
    </div>
  );
}

const PALETTE = ['#3a609c', '#0f9aa8', '#8e6bbf', '#e08a1e', '#d6477f', '#4fa35b', '#5b8def', '#a0785a'];

/**
 * "By category": a donut showing each category's share of all tickets, next to a ranked list.
 * Every list row has the category colour, its ticket count, and a thin bar split by status plus % resolved.
 * rows = [{category, open, in_progress, closed, total}]
 */
export function CategoryBars({ rows }) {
  const data = [...rows].filter((r) => r.total > 0).sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
  if (data.length === 0) return <div className="empty">No complaints to show.</div>;
  const grand = data.reduce((n, r) => n + r.total, 0);
  const colored = data.map((r, i) => ({ ...r, color: PALETTE[i % PALETTE.length] }));
  return (
    <div className="cat-split">
      <div className="cat-donut" role="img" aria-label={`Tickets by category: ${colored.map((r) => `${r.total} ${r.category}`).join(', ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart aria-hidden="true">
            <Pie data={colored} dataKey="total" nameKey="category" innerRadius="66%" outerRadius="100%" paddingAngle={colored.length > 1 ? 3 : 0} cornerRadius={5} stroke="none" isAnimationActive={false}>
              {colored.map((r) => (
                <Cell key={r.category} fill={r.color} />
              ))}
            </Pie>
            <Tooltip formatter={(v, n) => [`${v} tickets`, n]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="cat-donut-center" aria-hidden="true">
          <b>{grand}</b>
          <span>tickets</span>
        </div>
      </div>

      <ul className="cat-rank">
        {colored.map((r) => {
          const resolved = Math.round((r.closed / r.total) * 100);
          return (
            <li key={r.category}>
              <div className="cat-rank-top">
                <span className="cat-dot" style={{ background: r.color }} />
                <span className="cat-name">{r.category}</span>
                <span className="cat-count">{r.total}</span>
              </div>
              <div className="cat-stack" title={`Open ${r.open} · In Progress ${r.in_progress} · Closed ${r.closed}`}>
                {r.open > 0 && <i style={{ flexGrow: r.open, background: STATUS_COLORS.Open }} />}
                {r.in_progress > 0 && <i style={{ flexGrow: r.in_progress, background: STATUS_COLORS['In Progress'] }} />}
                {r.closed > 0 && <i style={{ flexGrow: r.closed, background: STATUS_COLORS.Closed }} />}
              </div>
              <div className="cat-sub">
                <span>
                  {r.open} open · {r.in_progress} in progress · {r.closed} closed
                </span>
                <b>{resolved}% resolved</b>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * General-purpose donut + ranked legend for any {name, value}[] breakdown (asset status, AMC health,
 * vendor mix, ...) - the same visual language as StatusPie above, but with caller-supplied colours and
 * no assumption that the rows are ticket statuses.
 */
export function SimplePie({ rows, colors, height = 220, totalLabel = 'total', fallbackColor = '#9aa7bd' }) {
  const total = rows.reduce((n, r) => n + r.value, 0);
  const shown = rows.filter((r) => r.value > 0);
  if (total === 0) return <div className="empty">No data to show yet.</div>;
  return (
    <div className="pie-wrap">
      <div style={{ width: '100%', maxWidth: 220, height, position: 'relative' }}>
        <div className="pie-center">
          <b>{total}</b>
          <span>{totalLabel}</span>
        </div>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={shown} dataKey="value" nameKey="name" innerRadius="48%" outerRadius="85%" paddingAngle={2} isAnimationActive={false}>
              {shown.map((r) => (
                <Cell key={r.name} fill={colors[r.name] || fallbackColor} />
              ))}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="pie-legend">
        {rows.map((r) => (
          <li key={r.name}>
            <span className="dot" style={{ background: colors[r.name] || fallbackColor }} />
            <span>{r.name}</span>
            <b>{r.value}</b>
            <span className="muted small">{total ? Math.round((r.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * General-purpose single-series bar chart for any {name, value}[] breakdown. `horizontal` swaps to a
 * sideways layout, which reads better once there are more than 5-6 categories (e.g. asset types).
 */
export function SimpleBar({ rows, color = '#3a609c', height = 260, horizontal = false, unit = '' }) {
  if (rows.length === 0) return <div className="empty">No data to show yet.</div>;
  if (horizontal) {
    const h = Math.max(height, rows.length * 34 + 20);
    return (
      <div style={{ width: '100%', height: h }}>
        <ResponsiveContainer>
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 24, left: 8, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e3e8f0" />
            <XAxis type="number" allowDecimals={false} fontSize={12} tickLine={false} axisLine={{ stroke: '#cfd8e6' }} />
            <YAxis type="category" dataKey="name" width={120} fontSize={12} tickLine={false} axisLine={false} />
            <Tooltip cursor={{ fill: 'rgba(58,96,156,.07)' }} formatter={(v) => [`${v}${unit}`, '']} />
            <Bar dataKey="value" fill={color} radius={[0, 6, 6, 0]} maxBarSize={22} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ top: 16, right: 12, left: -18, bottom: 4 }} barCategoryGap="28%">
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3e8f0" />
          <XAxis dataKey="name" fontSize={12} interval={0} tickLine={false} axisLine={{ stroke: '#cfd8e6' }} />
          <YAxis allowDecimals={false} fontSize={12} tickLine={false} axisLine={false} />
          <Tooltip cursor={{ fill: 'rgba(58,96,156,.07)' }} formatter={(v) => [`${v}${unit}`, '']} />
          <Bar dataKey="value" fill={color} radius={[6, 6, 0, 0]} maxBarSize={40} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* Same colours as the priority badges, so the Overdue chart reads as the same visual language as the rest of the app */
export const PRIORITY_COLORS = { Critical: '#d93029', High: '#e8820c', Medium: '#3a609c', Low: '#9aa7bd' };

const overduePeriodLabel = (iso, g) => {
  const d = new Date(`${iso}T00:00:00`);
  return g === 'month'
    ? d.toLocaleDateString([], { month: 'short', year: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
};

/**
 * Overdue backlog over time, stacked by priority.
 *
 * Why an area chart rather than a bar or line: "overdue" is a *stock*, not a flow - on any given day
 * it is the pile of tickets that have blown past their due date and are still sitting open, not an
 * event that happens that day (unlike "tickets opened" or "tickets closed", which the bar chart above
 * already covers well). A filled area makes that accumulation read as a volume that builds up or
 * drains away, the way a reservoir chart does, where a line alone would only trace the outline of the
 * same thing and a bar would visually suggest discrete, independent events. Stacking by priority
 * (Critical drawn on top) shows not just how big the backlog is but how dangerous it is - a backlog
 * that is mostly Low/Medium reads very differently to the eye than one with a thick red band of
 * Critical tickets, even at the same total height.
 *
 * points = [{period, critical, high, medium, low, total}, ...] (OverduePoint from the API)
 */
export function OverdueTrend({ points, granularity = 'day', height = 300 }) {
  if (!points || points.length === 0) return <div className="empty">No overdue data to show.</div>;
  const allZero = points.every((p) => p.total === 0);
  const data = points.map((p) => ({
    name: overduePeriodLabel(p.period, granularity),
    Critical: p.critical,
    High: p.high,
    Medium: p.medium,
    Low: p.low,
  }));
  return (
    <div>
      {allZero && (
        <div className="muted small" style={{ marginBottom: 8 }}>
          No tickets were overdue in this period.
        </div>
      )}
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
          <AreaChart data={data} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
            <defs>
              {Object.entries(PRIORITY_COLORS).map(([k, c]) => (
                <linearGradient key={k} id={`overdue-${k}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={c} stopOpacity={0.75} />
                  <stop offset="95%" stopColor={c} stopOpacity={0.25} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" fontSize={12} interval="preserveStartEnd" />
            <YAxis allowDecimals={false} fontSize={12} />
            <Tooltip />
            <Legend />
            {['Critical', 'High', 'Medium', 'Low'].map((p) => (
              <Area
                key={p}
                type="monotone"
                dataKey={p}
                stackId="1"
                stroke={PRIORITY_COLORS[p]}
                fill={`url(#overdue-${p})`}
                isAnimationActive={false}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
