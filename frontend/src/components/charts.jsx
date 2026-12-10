import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Sector, Tooltip, XAxis, YAxis } from 'recharts';

/* Same colours as the status counters, always paired with a text label / number so colour is never the only clue */
export const STATUS_COLORS = { Open: '#d93029', 'In Progress': '#c77d0a', Closed: '#1e8e5a' };

// Active slice pops out slightly and gets a crisp outer ring, so hovering/selecting reads as a deliberate
// "pick" rather than just a colour change - the usual affordance for an interactive donut.
function ActiveSlice(props) {
  const { cx, cy, innerRadius, outerRadius, startAngle, endAngle, fill } = props;
  return (
    <g>
      <Sector cx={cx} cy={cy} innerRadius={innerRadius} outerRadius={outerRadius + 7} startAngle={startAngle} endAngle={endAngle} fill={fill} />
      <Sector cx={cx} cy={cy} innerRadius={outerRadius + 9} outerRadius={outerRadius + 12} startAngle={startAngle} endAngle={endAngle} fill={fill} opacity={0.35} />
    </g>
  );
}

/** Pie of Open / In Progress / Closed. counters = { open, in_progress, closed, total }
 * Interactive: hover or click a slice/legend row to focus it - others dim, and the centre swaps from the
 * grand total to that status's own count and share. Click it again (or the centre) to go back to the total.
 * Pass onSliceClick(name) to also act on the pick (e.g. jump to that status's ticket list). */
export function StatusPie({ counters, height = 240, onSliceClick }) {
  const [hover, setHover] = useState(null);
  const [selected, setSelected] = useState(null);
  // A different dataset (another person, another tab) shouldn't keep a stale slice "picked".
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setSelected(null), [counters.open, counters.in_progress, counters.closed, counters.total]);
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
  const shown = rows.filter((r) => r.value > 0);
  const focused = hover || selected;
  const focusedRow = focused ? rows.find((r) => r.name === focused) : null;
  const focusedPct = focusedRow ? pcts[rows.indexOf(focusedRow)] : null;

  const pick = (name) => {
    const next = selected === name ? null : name;
    setSelected(next);
    if (next && onSliceClick) onSliceClick(next);
  };

  return (
    <div className="pie-wrap">
      <div style={{ width: '100%', maxWidth: 260, height, position: 'relative' }} role="img" aria-label={ariaLabel}>
        <div
          className="pie-center"
          aria-hidden="true"
          style={{ cursor: selected ? 'pointer' : 'default' }}
          title={selected ? 'Click to show the total again' : undefined}
          onClick={() => selected && setSelected(null)}
        >
          <b>{focusedRow ? focusedRow.value : counters.total}</b>
          <span>{focusedRow ? `${focusedRow.name} · ${focusedPct}%` : 'tickets'}</span>
        </div>
        <ResponsiveContainer>
          <PieChart aria-hidden="true">
            <Pie
              data={shown}
              dataKey="value"
              nameKey="name"
              innerRadius="48%"
              outerRadius="85%"
              paddingAngle={2}
              isAnimationActive={false}
              activeIndex={focused ? shown.findIndex((r) => r.name === focused) : undefined}
              activeShape={ActiveSlice}
              onMouseEnter={(_, i) => setHover(shown[i].name)}
              onMouseLeave={() => setHover(null)}
              onClick={(d) => pick(d.name)}
            >
              {shown.map((r) => (
                <Cell
                  key={r.name}
                  fill={STATUS_COLORS[r.name]}
                  style={{ cursor: 'pointer', transition: 'opacity 0.15s' }}
                  opacity={focused && focused !== r.name ? 0.35 : 1}
                />
              ))}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="pie-legend">
        {rows.map((r, i) => (
          <li
            key={r.name}
            onClick={() => r.value > 0 && pick(r.name)}
            onMouseEnter={() => r.value > 0 && setHover(r.name)}
            onMouseLeave={() => setHover(null)}
            style={{
              cursor: r.value > 0 ? 'pointer' : 'default',
              opacity: focused && focused !== r.name ? 0.5 : 1,
              fontWeight: selected === r.name ? 700 : undefined,
              transition: 'opacity 0.15s',
            }}
          >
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
 * Interactive: hover or click a slice/list row to focus it - others dim, and the centre swaps from the
 * grand total to that category's own count. Pass onCategoryClick(category) to act on a click (e.g. jump
 * to that category's ticket list).
 */
export function CategoryBars({ rows, onCategoryClick }) {
  const [hover, setHover] = useState(null);
  const data = [...rows].filter((r) => r.total > 0).sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
  if (data.length === 0) return <div className="empty">No complaints to show.</div>;
  const grand = data.reduce((n, r) => n + r.total, 0);
  const colored = data.map((r, i) => ({ ...r, color: PALETTE[i % PALETTE.length] }));
  const focusedRow = hover ? colored.find((r) => r.category === hover) : null;
  const clickable = !!onCategoryClick;
  return (
    <div className="cat-split">
      <div className="cat-donut" role="img" aria-label={`Tickets by category: ${colored.map((r) => `${r.total} ${r.category}`).join(', ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart aria-hidden="true">
            <Pie
              data={colored}
              dataKey="total"
              nameKey="category"
              innerRadius="66%"
              outerRadius="100%"
              paddingAngle={colored.length > 1 ? 3 : 0}
              cornerRadius={5}
              stroke="none"
              isAnimationActive={false}
              onMouseEnter={(d) => setHover(d.category)}
              onMouseLeave={() => setHover(null)}
              onClick={(d) => clickable && onCategoryClick(d.category)}
            >
              {colored.map((r) => (
                <Cell
                  key={r.category}
                  fill={r.color}
                  style={{ cursor: clickable ? 'pointer' : 'default', transition: 'opacity 0.15s' }}
                  opacity={hover && hover !== r.category ? 0.35 : 1}
                />
              ))}
            </Pie>
            <Tooltip formatter={(v, n) => [`${v} tickets`, n]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="cat-donut-center" aria-hidden="true">
          <b>{focusedRow ? focusedRow.total : grand}</b>
          <span>{focusedRow ? focusedRow.category : 'tickets'}</span>
        </div>
      </div>

      <ul className="cat-rank">
        {colored.map((r) => {
          const resolved = Math.round((r.closed / r.total) * 100);
          return (
            <li
              key={r.category}
              onClick={() => clickable && onCategoryClick(r.category)}
              onMouseEnter={() => setHover(r.category)}
              onMouseLeave={() => setHover(null)}
              style={{
                cursor: clickable ? 'pointer' : 'default',
                opacity: hover && hover !== r.category ? 0.5 : 1,
                transition: 'opacity 0.15s',
              }}
            >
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
 * Each bar is one day/week/month's overdue pile, segmented by priority (Critical on top) so a bar
 * that's mostly a thick red band reads as more dangerous than one of the same height that's mostly
 * Low/Medium - while keeping each period visually distinct and easy to compare one-to-one.
 *
 * points = [{period, critical, high, medium, low, total}, ...] (OverduePoint from the API)
 */
function OverdueTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const total = payload.reduce((s, p) => s + (p.value || 0), 0);
  return (
    <div style={{
      background: 'var(--surface, #fff)', border: '1px solid var(--border)', borderRadius: 10,
      padding: '10px 12px', boxShadow: '0 6px 20px rgba(15,23,42,0.12)', minWidth: 140,
    }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>{label}</div>
      {payload.slice().reverse().map((p) => (
        p.value > 0 && (
          <div key={p.dataKey} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, marginBottom: 2 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: p.color, flexShrink: 0 }} />
            <span style={{ flex: 1, color: 'var(--muted-dark, #475569)' }}>{p.dataKey}</span>
            <b>{p.value}</b>
          </div>
        )
      ))}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
        <span className="muted">Total</span>
        <b>{total}</b>
      </div>
    </div>
  );
}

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
  const latest = points[points.length - 1] || { critical: 0, high: 0, medium: 0, low: 0, total: 0 };
  const summary = [
    ['Critical', latest.critical], ['High', latest.high], ['Medium', latest.medium], ['Low', latest.low],
  ];

  return (
    <div>
      {/* "Right now" strip - gives the flat/empty stretches of the chart some context even when nothing moves */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '6px 14px', borderRadius: 10,
          background: 'var(--surface2, #f1f5f9)', border: '1px solid var(--border)',
        }}>
          <span className="muted small">Overdue right now</span>
          <b style={{ fontSize: 17 }}>{latest.total}</b>
        </div>
        {summary.map(([label, n]) => n > 0 && (
          <div key={label} style={{
            display: 'flex', alignItems: 'center', gap: 7, padding: '6px 12px', borderRadius: 10,
            background: `${PRIORITY_COLORS[label]}14`, border: `1px solid ${PRIORITY_COLORS[label]}33`,
          }}>
            <span style={{ width: 9, height: 9, borderRadius: 3, background: PRIORITY_COLORS[label] }} />
            <span className="small" style={{ color: PRIORITY_COLORS[label], fontWeight: 600 }}>{label}</span>
            <b style={{ fontSize: 13.5 }}>{n}</b>
          </div>
        ))}
      </div>

      {allZero && (
        <div className="muted small" style={{ marginBottom: 8 }}>
          No tickets were overdue in this period.
        </div>
      )}
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 10, right: 16, left: -15, bottom: 0 }} barCategoryGap="22%">
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
            <XAxis dataKey="name" fontSize={12} interval="preserveStartEnd" tickLine={false} axisLine={{ stroke: 'var(--border)' }} padding={{ left: 16, right: 16 }} />
            <YAxis allowDecimals={false} fontSize={12} tickLine={false} axisLine={false} width={28} />
            <Tooltip content={<OverdueTooltip />} cursor={{ fill: 'rgba(58,96,156,.07)' }} />
            <Legend
              iconType="rect" iconSize={10}
              formatter={(value) => <span style={{ fontSize: 12.5, color: 'var(--muted-dark, #475569)' }}>{value}</span>}
            />
            {['Low', 'Medium', 'High', 'Critical'].map((p, i) => (
              <Bar
                key={p}
                dataKey={p}
                stackId="1"
                fill={PRIORITY_COLORS[p]}
                radius={i === 3 ? [4, 4, 0, 0] : 0}
                maxBarSize={40}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
