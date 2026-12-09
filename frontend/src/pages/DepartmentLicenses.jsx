import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, Breadcrumb, Loading, fmtDay, useFetch } from '../components/ui.jsx';

function ExpiryChip({ days }) {
  if (days === null) return <span className="muted small">Perpetual</span>;
  if (days < 0)      return <Badge kind="bk-rejected">Expired {Math.abs(days)}d ago</Badge>;
  if (days === 0)    return <Badge kind="bk-rejected">Expires today</Badge>;
  if (days <= 7)     return <Badge kind="bk-rejected">{days}d left</Badge>;
  if (days <= 30)    return <Badge kind="bk-pending">{days}d left</Badge>;
  return <Badge kind="bk-approved">{days}d left</Badge>;
}

function SeatBar({ used, total }) {
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const bg = pct >= 90 ? '#d93029' : pct >= 70 ? '#c77d0a' : '#1e8e5a';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <div style={{ flex: 1, height: 6, borderRadius: 3, background: 'var(--border)', minWidth: 60 }}>
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 3, background: bg, transition: 'width .4s' }} />
      </div>
      <span className="small muted" style={{ whiteSpace: 'nowrap' }}>{used}/{total}</span>
    </div>
  );
}

function StatTile({ label, value, sub, accent }) {
  return (
    <div className="card" style={{ flex: 1, minWidth: 140, padding: '14px 18px' }}>
      <div style={{ fontSize: '.78rem', color: 'var(--muted)', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: '1.9rem', fontWeight: 800, color: accent || 'var(--fg)', lineHeight: 1 }}>{value}</div>
      {sub && <div style={{ fontSize: '.75rem', color: 'var(--muted)', marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

export default function DepartmentLicenses() {
  const { user } = useAuth();
  const dept = user?.department || '';

  useEffect(() => {
    document.title = 'Department Licenses · Aakar Foundry IT Helpdesk';
  }, []);

  const { data: licenses, loading, error } = useFetch(() => api('/api/licenses/department'), []);
  const [tab, setTab] = useState('all'); // 'all' | 'pool' | 'team'
  const [q, setQ] = useState('');

  const { pool, teamUsed, stats } = useMemo(() => {
    if (!licenses) return { pool: [], teamUsed: [], stats: {} };

    const pool    = licenses.filter((l) => (l.department || '').toLowerCase() === dept.toLowerCase());
    const teamUsed = licenses.filter((l) => (l.department || '').toLowerCase() !== dept.toLowerCase());

    const totalSeats    = licenses.reduce((s, l) => s + l.total_seats, 0);
    const usedSeats     = licenses.reduce((s, l) => s + l.assigned_seats, 0);
    const expiringSoon  = licenses.filter((l) => l.is_expiring_soon).length;
    const expired       = licenses.filter((l) => l.is_expired).length;

    return { pool, teamUsed, stats: { total: licenses.length, totalSeats, usedSeats, expiringSoon, expired } };
  }, [licenses, dept]);

  const rows = useMemo(() => {
    const src = tab === 'pool' ? pool : tab === 'team' ? teamUsed : licenses || [];
    if (!q.trim()) return src;
    const ql = q.trim().toLowerCase();
    return src.filter((l) =>
      `${l.name} ${l.publisher} ${l.license_type} ${l.department || ''}`.toLowerCase().includes(ql)
    );
  }, [licenses, pool, teamUsed, tab, q]);

  if (loading) return <Loading />;

  const TAB_PILL = (key, label, count) => (
    <button
      key={key}
      type="button"
      onClick={() => setTab(key)}
      style={{
        padding: '5px 14px', borderRadius: 20, fontSize: '.82rem', fontWeight: tab === key ? 700 : 500,
        border: tab === key ? '2px solid var(--primary, #3a609c)' : '1.5px solid var(--border)',
        background: tab === key ? 'rgba(58,96,156,.1)' : 'transparent',
        color: tab === key ? 'var(--primary, #3a609c)' : 'var(--fg)',
        cursor: 'pointer',
      }}
    >
      {label} <span style={{ opacity: .65 }}>({count})</span>
    </button>
  );

  return (
    <div>
      <Breadcrumb trail={[['My Department', '/department-dashboard'], ['Licenses']]} />
      <div className="page-head">
        <div>
          <h1>Department Licenses</h1>
          <span className="muted">
            {dept ? `Software licenses assigned to or used by ${dept}` : 'Software licenses for your department'}
          </span>
        </div>
      </div>

      {error && <div className="muted" style={{ marginBottom: 16 }}>Could not load licenses.</div>}

      {/* Stat tiles */}
      {licenses && (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 20 }}>
          <StatTile label="Total licenses" value={stats.total} sub="visible to your dept" />
          <StatTile label="Seat usage" value={`${stats.usedSeats}/${stats.totalSeats}`}
            sub={stats.totalSeats > 0 ? `${Math.round((stats.usedSeats / stats.totalSeats) * 100)}% used` : 'No seat data'} />
          <StatTile label="Dept pool" value={pool.length} sub="tagged to your dept" accent="var(--accent, #3a609c)" />
          <StatTile label="From other depts" value={teamUsed.length} sub="your team holds seats" />
          {(stats.expiringSoon > 0 || stats.expired > 0) && (
            <StatTile
              label="Alerts"
              value={stats.expired + stats.expiringSoon}
              sub={[stats.expired > 0 && `${stats.expired} expired`, stats.expiringSoon > 0 && `${stats.expiringSoon} expiring soon`].filter(Boolean).join(' · ')}
              accent="#c77d0a"
            />
          )}
        </div>
      )}

      <div className="card">
        {/* Filter row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            {TAB_PILL('all',  'All',              licenses?.length  || 0)}
            {TAB_PILL('pool', 'Dept Pool',        pool.length)}
            {TAB_PILL('team', 'Used by My Team',  teamUsed.length)}
          </div>
          <input
            style={{ flex: 1, minWidth: 180, maxWidth: 280, marginLeft: 'auto' }}
            placeholder="Search by name, publisher, type…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        {/* Tab description */}
        {tab === 'pool' && (
          <div className="muted small" style={{ marginBottom: 10, padding: '5px 10px', background: 'rgba(58,96,156,.06)', borderRadius: 6, borderLeft: '3px solid var(--primary, #3a609c)' }}>
            These licenses are tagged to <b>{dept}</b> — your department's own software pool.
          </div>
        )}
        {tab === 'team' && (
          <div className="muted small" style={{ marginBottom: 10, padding: '5px 10px', background: 'rgba(58,96,156,.06)', borderRadius: 6, borderLeft: '3px solid var(--primary, #3a609c)' }}>
            Licenses owned by other departments but currently used by one or more people in <b>{dept}</b>.
          </div>
        )}

        {rows.length === 0 ? (
          <div className="empty">
            {q ? 'No licenses match your search.' : tab === 'pool' ? `No licenses are tagged to ${dept} yet.` : tab === 'team' ? 'No licenses from other departments are used by your team.' : 'No licenses visible to your department.'}
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>License</th>
                  <th>Publisher</th>
                  <th>Type</th>
                  <th>Dept (source)</th>
                  <th>Seat usage</th>
                  <th>Expiry</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => {
                  const isOtherDept = (l.department || '').toLowerCase() !== dept.toLowerCase();
                  return (
                    <tr key={l.id}>
                      <td>
                        <Link to={`/admin/licenses/${l.id}`} style={{ fontWeight: 600 }}>{l.name}</Link>
                        <div className="muted small">{l.code}</div>
                      </td>
                      <td>{l.publisher}</td>
                      <td><span className="muted small">{l.license_type}</span></td>
                      <td>
                        {l.department || <span className="muted">—</span>}
                        {isOtherDept && l.department && (
                          <span style={{ display: 'block', fontSize: '.7rem', color: 'var(--primary, #3a609c)', fontWeight: 600 }}>↑ team has seat</span>
                        )}
                      </td>
                      <td style={{ minWidth: 140 }}>
                        <SeatBar used={l.assigned_seats} total={l.total_seats} />
                      </td>
                      <td><ExpiryChip days={l.days_to_expiry} /></td>
                      <td>
                        <Badge kind={l.is_expired ? 'bk-rejected' : l.is_expiring_soon ? 'bk-pending' : 'bk-approved'}>
                          {l.is_expired ? 'Expired' : l.is_expiring_soon ? 'Expiring soon' : 'Active'}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
