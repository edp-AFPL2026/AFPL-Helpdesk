import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/icons.jsx';
import { SimplePie, SimpleBar } from '../components/charts.jsx';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { Badge, Breadcrumb, ErrorBox, Loading, downloadBlob, fmtDay, useFetch } from '../components/ui.jsx';

/* ── colour tokens ───────────────────────────────────────────────────────── */
const C = {
  healthy:  '#1e8e5a',
  perpetual:'#3a609c',
  expiring: '#c77d0a',
  expired:  '#d93029',
};
const STATUS_PIE_COLORS = {
  Healthy: C.healthy, Perpetual: C.perpetual,
  'Expiring Soon': C.expiring, Expired: C.expired,
};

/* ── tiny helpers ─────────────────────────────────────────────────────────── */
function daysLeft(iso) {
  if (!iso) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.ceil((new Date(iso) - today) / 86_400_000);
}

function DaysChip({ days }) {
  if (days === null) return <span className="muted small">Perpetual</span>;
  if (days < 0)  return <Badge kind="bk-rejected">Expired {Math.abs(days)}d ago</Badge>;
  if (days === 0) return <Badge kind="bk-rejected">Expires today</Badge>;
  if (days <= 7)  return <Badge kind="bk-rejected">{days}d left</Badge>;
  if (days <= 30) return <Badge kind="bk-pending">{days}d left</Badge>;
  return <Badge kind="bk-approved">{days}d left</Badge>;
}

/* SVG ring for overall seat utilisation */
function UsageRing({ used, total, size = 86 }) {
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  const r = (size - 14) / 2, circ = 2 * Math.PI * r;
  const color = pct >= 90 ? C.expired : pct >= 70 ? C.expiring : C.healthy;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flexShrink: 0 }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth={7} />
      <circle
        cx={size / 2} cy={size / 2} r={r} fill="none"
        stroke={color} strokeWidth={7}
        strokeDasharray={`${(pct / 100) * circ} ${circ}`}
        strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: 'stroke-dasharray .6s ease' }}
      />
      <text x={size / 2} y={size / 2} textAnchor="middle" dominantBaseline="central"
        fontSize={size * 0.19} fontWeight="800" fill="var(--text)">
        {Math.round(pct)}%
      </text>
    </svg>
  );
}

/* Animated horizontal progress bar */
function UsageBar({ used, total }) {
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const bg = pct >= 90 ? C.expired : pct >= 70 ? C.expiring : C.healthy;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <div style={{ flex: 1, height: 7, borderRadius: 'var(--radius-sm)', background: 'var(--border)', minWidth: 80 }}>
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 'var(--radius-sm)', background: bg, transition: 'width .5s ease' }} />
      </div>
      <span className="small muted" style={{ whiteSpace: 'nowrap', minWidth: 70 }}>
        {used}/{total} ({pct}%)
      </span>
    </div>
  );
}

/* Sortable column header */
function SortTh({ col, active, dir, onClick, children, ...rest }) {
  return (
    <th style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap', ...rest.style }} onClick={onClick}>
      {children}{' '}
      <span style={{ opacity: active ? 1 : .28, fontSize: '.75rem' }}>
        {active ? (dir === 'asc' ? '↑' : '↓') : '↕'}
      </span>
    </th>
  );
}

/* ── main component ──────────────────────────────────────────────────────── */
export default function LicenseDashboard({ embedded = false }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.is_asset_manager;
  const isHod = user?.role === 'hod';

  /* alert filter: null | 'expiring' | 'expired' */
  const [alertFilter, setAlertFilter] = useState(null);
  /* utilisation panel view: 'table' | 'chart' */
  const [utilView,   setUtilView]   = useState('table');
  /* table sort */
  const [sortCol, setSortCol] = useState('department');
  const [sortDir, setSortDir] = useState('asc');
  /* department search / dropdown */
  const [deptQ,    setDeptQ]    = useState('');
  const [deptOpen, setDeptOpen] = useState(false);
  const deptRef = useRef(null);

  const { data: stats, loading: sLoading, error: sError } =
    useFetch(() => api('/api/licenses/dashboard/stats'), []);
  const { data: util,  loading: uLoading } =
    useFetch(() => api('/api/licenses/dashboard/utilization'), []);
  const { data: licList, loading: lLoading } =
    useFetch(() => api('/api/licenses?limit=200'), []);

  const toggleAlert = (key) => setAlertFilter((v) => (v === key ? null : key));

  const sort = (col) => {
    if (sortCol === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortCol(col); setSortDir('asc'); }
  };

  /* all department names for dropdown */
  const deptOptions = useMemo(() => {
    if (!util) return [];
    return util.map((r) => r.department).sort((a, b) => a.localeCompare(b));
  }, [util]);

  /* filtered dropdown options (matches what user typed) */
  const deptDropList = useMemo(() => {
    const q = deptQ.trim().toLowerCase();
    return q ? deptOptions.filter((d) => d.toLowerCase().includes(q)) : deptOptions;
  }, [deptOptions, deptQ]);

  const sortedUtil = useMemo(() => {
    if (!util) return [];
    const q = deptQ.trim().toLowerCase();
    // HODs see only their own department in the utilization breakdown
    let rows = isHod && user?.department
      ? util.filter((r) => r.department === user.department)
      : q ? util.filter((r) => r.department.toLowerCase().includes(q)) : [...util];
    if (!isHod && q) rows = rows.filter((r) => r.department.toLowerCase().includes(q));
    return rows.sort((a, b) => {
      const m = sortDir === 'asc' ? 1 : -1;
      if (sortCol === 'department') return m * a.department.localeCompare(b.department);
      return m * ((a[sortCol] ?? 0) - (b[sortCol] ?? 0));
    });
  }, [util, deptQ, sortCol, sortDir]);

  /* alert list changes with the filter buttons */
  const alertRows = stats
    ? alertFilter === 'expired'  ? stats.expired
    : alertFilter === 'expiring' ? stats.expiring_soon
    : [...stats.expiring_soon, ...stats.expired]
    : [];

  const allHealthy = stats
    && stats.expiring_soon.length === 0
    && stats.expired.length === 0;

  /* pie data */
  const pieRows = stats ? [
    { name: 'Healthy',      value: stats.counts.healthy   || 0 },
    { name: 'Perpetual',    value: stats.counts.perpetual || 0 },
    { name: 'Expiring Soon',value: stats.counts.expiring_soon },
    { name: 'Expired',      value: stats.counts.expired },
  ] : [];

  /* license bar: total seats per license, all active, sorted desc */
  const licBarRows = ((licList?.items) || [])
    .filter((l) => l.status === 'active')
    .map((l) => ({ name: l.name, value: l.total_seats, id: l.id }))
    .sort((a, b) => b.value - a.value);

  if (sLoading && !stats) return <Loading />;

  /* ── render ── */
  return (
    <div>
      {/* standalone header — hidden when embedded inside Admin Dashboard */}
      {!embedded && <Breadcrumb trail={[['Licenses', '/admin/licenses'], ['Dashboard']]} />}
      {!embedded && (
        <div className="page-head">
          <div>
            <h1>License Dashboard</h1>
            <span className="muted">Expiry status and seat utilization across all active licenses</span>
          </div>
          {isAdmin && (
            <button
              className="secondary"
              onClick={() =>
                api('/api/licenses/export/csv', { blob: true })
                  .then((b) => downloadBlob(b, `licenses-export-${new Date().toISOString().slice(0, 10)}.xlsx`))
              }
            >
              ⬇ Export Excel
            </button>
          )}
        </div>
      )}

      <ErrorBox error={sError} />

      {stats && (
        <>
          {/* ── 1. KPI strip ───────────────────────────────────────────── */}
          <div className="grid4" style={{ marginBottom: 18 }}>
            {/* Total — navigates to full license list */}
            <div
              className="stat click"
              style={{ borderLeftColor: '#3a609c' }}
              onClick={() => navigate('/admin/licenses')}
              title="View all licenses"
            >
              <b>{stats.counts.total}</b>
              <span>Total Licenses</span>
              {stats.counts.perpetual > 0 && (
                <div className="muted small" style={{ marginTop: 3, fontSize: '.76rem' }}>
                  {stats.counts.perpetual} perpetual
                </div>
              )}
            </div>
            {/* Healthy — clickable, shows only healthy indicator */}
            <div
              className="stat closed click"
              onClick={() => setAlertFilter(null)}
              style={{
                outline: alertFilter === null ? '2px solid #1e8e5a' : '',
                outlineOffset: 2,
                cursor: 'pointer',
              }}
              title="Show all licenses"
            >
              <b style={{ color: '#1e8e5a' }}>{stats.counts.healthy || 0}</b>
              <span>Healthy</span>
            </div>
            {/* Expiring soon */}
            <div
              className="stat prog click"
              onClick={() => toggleAlert('expiring')}
              style={{
                outline: alertFilter === 'expiring' ? `2px solid ${C.expiring}` : '',
                outlineOffset: 2,
              }}
              title="Filter: expiring within 30 days"
            >
              <b style={{ color: C.expiring }}>{stats.counts.expiring_soon}</b>
              <span>Expiring in 30d</span>
            </div>
            {/* Expired */}
            <div
              className="stat open click"
              onClick={() => toggleAlert('expired')}
              style={{
                outline: alertFilter === 'expired' ? `2px solid ${C.expired}` : '',
                outlineOffset: 2,
              }}
              title="Filter: expired licenses"
            >
              <b style={{ color: C.expired }}>{stats.counts.expired}</b>
              <span>Expired</span>
            </div>
          </div>

          {/* ── 2. Two circles side by side ────────────────────────────── */}
          <div className="grid2" style={{ marginBottom: 18 }}>
            {/* Circle 1 — Overall seat utilisation ring */}
            <div className="card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, padding: '24px 20px' }}>
              <h2 style={{ margin: 0, alignSelf: 'flex-start' }}>Overall Seat Utilization</h2>
              <p className="muted small" style={{ margin: '0 0 4px', alignSelf: 'flex-start' }}>
                Seats assigned out of total owned across all active licenses.
              </p>
              <UsageRing used={stats.seats.used} total={stats.seats.total} size={160} />
              <div style={{ textAlign: 'center', lineHeight: 1.6 }}>
                <div>
                  <b style={{ fontSize: '1.4rem' }}>{stats.seats.used}</b>
                  <span className="muted"> / {stats.seats.total} seats used</span>
                </div>
                <div className="muted small">
                  <b style={{ color: C.healthy }}>{stats.seats.free}</b> seats free
                </div>
              </div>
              <div style={{ width: '100%', maxWidth: 340 }}>
                <UsageBar used={stats.seats.used} total={stats.seats.total} />
              </div>
              {!embedded && isAdmin && (
                <Link to="/admin/licenses" className="secondary sm btn">View all licenses →</Link>
              )}
            </div>

            {/* Circle 2 — License health breakdown pie */}
            <div className="card">
              <h2>License health breakdown</h2>
              <p className="muted small" style={{ marginTop: 0 }}>
                Distribution of active licenses by their current expiry status.
              </p>
              <SimplePie rows={pieRows} colors={STATUS_PIE_COLORS} totalLabel="licenses" />
            </div>
          </div>

          {/* ── 3. Full-width bar chart ─────────────────────────────────── */}
          <div className="card" style={{ marginBottom: 18 }}>
            <h2>License seat quantity</h2>
            <p className="muted small" style={{ marginTop: 0 }}>
              Total seats owned per active license — sorted by quantity.
            </p>
            {lLoading ? <Loading /> : licBarRows.length === 0 ? (
              <div className="empty">No active licenses found.</div>
            ) : (
              <div style={{ width: '100%', height: Math.max(300, licBarRows.length * 40 + 80), overflowX: licBarRows.length > 10 ? 'auto' : undefined }}>
                <div style={{ width: '100%', minWidth: licBarRows.length > 10 ? licBarRows.length * 80 : undefined }}>
                  <ResponsiveContainer width="100%" height={Math.max(300, licBarRows.length * 40 + 80)}>
                    <BarChart
                      data={licBarRows}
                      margin={{ top: 16, right: 24, left: 0, bottom: licBarRows.length > 6 ? 100 : 60 }}
                      barCategoryGap="28%"
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3e8f0" />
                      <XAxis
                        dataKey="name"
                        fontSize={12}
                        interval={0}
                        tickLine={false}
                        axisLine={{ stroke: '#cfd8e6' }}
                        angle={-40}
                        textAnchor="end"
                        tick={{ dy: 6 }}
                      />
                      <YAxis
                        allowDecimals={false}
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        label={{ value: 'Seats', angle: -90, position: 'insideLeft', offset: 10, fontSize: 12, fill: 'var(--muted)' }}
                      />
                      <Tooltip
                        cursor={{ fill: 'rgba(58,96,156,.07)' }}
                        formatter={(v) => [`${v} seats`, 'Quantity']}
                      />
                      <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={48}>
                        {licBarRows.map((row) => {
                          const pct = stats?.seats?.total > 0 ? row.value / stats.seats.total : 0;
                          const fill = pct >= 0.3 ? '#3a609c' : pct >= 0.1 ? '#0f9aa8' : '#7b9fd4';
                          return <Cell key={row.id} fill={fill} />;
                        })}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>

          {/* ── 4. Alert panel ─────────────────────────────────────────── */}
          {!allHealthy && (
            <div className="card" style={{
              marginBottom: 18,
              borderLeft: `4px solid ${alertFilter === 'expired' ? C.expired : C.expiring}`,
            }}>
              {/* panel toolbar — filter buttons sit next to the heading for clear proximity */}
              <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <h2 style={{ margin: 0, flex: '0 0 auto' }}>
                  {alertFilter === 'expired'
                    ? 'Expired licenses'
                    : alertFilter === 'expiring'
                      ? 'Expiring soon'
                      : 'Needs attention'}
                </h2>
                <div className="pill-tabs" style={{ flex: '0 0 auto', marginBottom: 0 }}>
                  <button
                    type="button"
                    className={alertFilter === 'expiring' ? 'active' : ''}
                    onClick={() => toggleAlert('expiring')}
                  >
                    <Icon name="alert" size={13} /> Expiring ({stats.expiring_soon.length})
                  </button>
                  <button
                    type="button"
                    className={alertFilter === 'expired' ? 'active' : ''}
                    onClick={() => toggleAlert('expired')}
                  >
                    <Icon name="alert" size={13} /> Expired ({stats.expired.length})
                  </button>
                </div>
                {alertFilter && (
                  <button
                    type="button"
                    className="secondary sm"
                    onClick={() => setAlertFilter(null)}
                    style={{ fontSize: '.78rem' }}
                  >
                    <Icon name="close" size={12} /> Clear
                  </button>
                )}
              </div>

              {alertRows.length === 0 ? (
                <div className="empty">No licenses match the current filter.</div>
              ) : (
                <div className="table-wrap tt-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Code</th>
                        <th>Name</th>
                        <th className="hide-tablet">Publisher</th>
                        <th className="hide-tablet">Department</th>
                        <th style={{ minWidth: 160 }}>Seats</th>
                        <th>Status</th>
                        {isAdmin && <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {alertRows.map((l) => {
                        const days = daysLeft(l.expiry_date);
                        const isExp = days !== null && days < 0;
                        return (
                          <tr
                            key={l.id}
                            onClick={() => navigate(`/admin/licenses/${l.id}`)}
                            style={{
                              cursor: 'pointer',
                              background: isExp
                                ? 'rgba(217,48,41,.04)'
                                : 'rgba(199,125,10,.04)',
                            }}
                          >
                            <td><b>{l.code}</b></td>
                            <td>{l.name}</td>
                            <td className="hide-tablet">{l.publisher}</td>
                            <td className="hide-tablet">
                              {l.department || <span className="muted">—</span>}
                            </td>
                            <td><UsageBar used={l.used_seats} total={l.total_seats} /></td>
                            <td><DaysChip days={days} /></td>
                            {isAdmin && (
                              <td onClick={(e) => e.stopPropagation()}>
                                {isExp && (
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/admin/licenses/${l.id}`)}
                                    className="danger sm"
                                    style={{ whiteSpace: 'nowrap' }}
                                  >
                                    <Icon name="arrow" size={13} /> Renew
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {allHealthy && (
            <div className="card" style={{
              borderLeft: `4px solid ${C.healthy}`,
              marginBottom: 18,
              display: 'flex', alignItems: 'center', gap: 14,
            }}>
              <span style={{ fontSize: 28 }}>✅</span>
              <div>
                <div style={{ fontWeight: 700, color: C.healthy }}>All licenses are healthy</div>
                <div className="muted small">No licenses expired or expiring within the next 30 days.</div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── 5. Department utilisation table ──────────────────────────── */}
      <div className="card">
        <div className="row spread" style={{ marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 style={{ margin: 0 }}>Department utilization</h2>
            <span className="muted small">Seat allocation across all departments</span>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {/* searchable department dropdown — hidden for HODs (they see only their dept) */}
            {!isHod && <div ref={deptRef} style={{ position: 'relative', width: 200 }}>
              <div style={{ position: 'relative' }}>
                <input
                  placeholder="Filter department…"
                  value={deptQ}
                  onChange={(e) => { setDeptQ(e.target.value); setDeptOpen(true); }}
                  onFocus={() => setDeptOpen(true)}
                  onBlur={() => setTimeout(() => setDeptOpen(false), 150)}
                  style={{ width: '100%', paddingRight: 28 }}
                />
                {deptQ ? (
                  <button
                    type="button"
                    onMouseDown={(e) => { e.preventDefault(); setDeptQ(''); setDeptOpen(false); }}
                    style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)',
                      background: 'none', border: 'none', cursor: 'pointer', padding: 0,
                      color: 'var(--muted)', fontSize: 14, lineHeight: 1 }}
                  >✕</button>
                ) : (
                  <span style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                    pointerEvents: 'none', color: 'var(--muted)', fontSize: 12 }}>▾</span>
                )}
              </div>
              {deptOpen && deptDropList.length > 0 && (
                <div style={{
                  position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50,
                  background: 'var(--card)', border: '1px solid var(--border)',
                  borderRadius: 6, boxShadow: '0 4px 16px rgba(0,0,0,.12)',
                  maxHeight: 220, overflowY: 'auto', marginTop: 2,
                }}>
                  {deptDropList.map((d) => (
                    <div
                      key={d}
                      onMouseDown={(e) => { e.preventDefault(); setDeptQ(d); setDeptOpen(false); }}
                      style={{
                        padding: '7px 12px', cursor: 'pointer', fontSize: '.92rem',
                        background: deptQ === d ? 'var(--primary-bg, #e8f0fe)' : '',
                        color: deptQ === d ? 'var(--primary)' : 'var(--text)',
                        fontWeight: deptQ === d ? 600 : 400,
                      }}
                      onMouseEnter={(e) => e.currentTarget.style.background = 'var(--hover, #f0f4fa)'}
                      onMouseLeave={(e) => e.currentTarget.style.background = deptQ === d ? 'var(--primary-bg, #e8f0fe)' : ''}
                    >
                      {d}
                    </div>
                  ))}
                </div>
              )}
            </div>}
            <div className="pill-tabs" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={utilView === 'table' ? 'active' : ''}
                onClick={() => setUtilView('table')}
              >
                <Icon name="list" size={14} /> Table
              </button>
              <button
                type="button"
                className={utilView === 'chart' ? 'active' : ''}
                onClick={() => setUtilView('chart')}
              >
                <Icon name="dashboard" size={14} /> Chart
              </button>
            </div>
          </div>
        </div>

        {uLoading && <Loading />}

        {!uLoading && sortedUtil.length === 0 && (
          <div className="empty">No departments match.</div>
        )}

        {/* Chart view */}
        {!uLoading && sortedUtil.length > 0 && utilView === 'chart' && (
          <SimpleBar
            rows={sortedUtil.map((r) => ({ name: r.department, value: r.used_seats }))}
            color="#3a609c"
            horizontal
            height={Math.max(200, sortedUtil.length * 36 + 20)}
            unit=" seats"
          />
        )}

        {/* Table view */}
        {!uLoading && sortedUtil.length > 0 && utilView === 'table' && (
          <div className="table-wrap tt-scroll">
            <table>
              <thead>
                <tr>
                  <SortTh col="department" active={sortCol === 'department'} dir={sortDir} onClick={() => sort('department')}>Department</SortTh>
                  <SortTh col="licenses"   active={sortCol === 'licenses'}   dir={sortDir} onClick={() => sort('licenses')}>Licenses</SortTh>
                  <SortTh col="total_seats"active={sortCol === 'total_seats'}dir={sortDir} onClick={() => sort('total_seats')}>Total seats</SortTh>
                  <SortTh col="used_seats" active={sortCol === 'used_seats'} dir={sortDir} onClick={() => sort('used_seats')}>Used</SortTh>
                  <SortTh col="free_seats" active={sortCol === 'free_seats'} dir={sortDir} onClick={() => sort('free_seats')}>Free</SortTh>
                  <th style={{ minWidth: 180 }}>Utilization</th>
                </tr>
              </thead>
              <tbody>
                {sortedUtil.map((r) => (
                  <tr key={r.department}>
                    <td><b>{r.department}</b></td>
                    <td>{r.licenses}</td>
                    <td>{r.total_seats}</td>
                    <td>{r.used_seats}</td>
                    <td style={{ color: r.free_seats === 0 ? C.expired : r.free_seats <= 2 ? C.expiring : '' }}>
                      {r.free_seats}
                    </td>
                    <td><UsageBar used={r.used_seats} total={r.total_seats} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
