import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, qs } from '../api.js';
import { StatCards } from '../components/TicketTable.jsx';
import { Badge, CATEGORIES, ErrorBox, Loading, PRIORITIES, PriorityBadge, catLabel } from '../components/ui.jsx';

const periodLabel = (iso, g) => {
  const d = new Date(`${iso}T00:00:00`);
  return g === 'month'
    ? d.toLocaleDateString([], { month: 'short', year: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
};

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [filters, setFilters] = useState({ category: '', priority: '', support_id: '', date_from: '', date_to: '' });
  const [granularity, setGranularity] = useState('day');
  const [team, setTeam] = useState([]);
  const [data, setData] = useState({ counters: null, timeline: null, assignments: null });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const set = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });

  useEffect(() => {
    api('/api/admin/support').then(setTeam).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api('/api/dashboard/counters' + qs(filters)),
      api('/api/dashboard/timeline' + qs({ ...filters, granularity })),
      api('/api/dashboard/assignments' + qs({ category: filters.category, priority: filters.priority })),
    ])
      .then(([counters, timeline, assignments]) => {
        if (cancelled) return;
        setData({ counters, timeline, assignments });
        setError('');
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [filters, granularity]);

  const chart = (data.timeline || []).map((p) => ({
    name: periodLabel(p.period, granularity),
    Opened: p.opened,
    Closed: p.closed,
  }));
  const maxOpen = Math.max(1, ...(data.assignments || []).map((a) => a.open_tickets));
  const unassignedHint = filters.support_id === '';

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Admin Dashboard</h1>
          <span className="muted">Live overview of tickets and support workload</span>
        </div>
        <Link to="/admin/users" className="btn secondary" style={{ background: '#fff', color: 'var(--primary)', border: '1px solid var(--primary)' }}>
          Pending approvals →
        </Link>
      </div>

      <div className="card">
        <div className="inline-filters" style={{ marginBottom: 0 }}>
          <div>
            <label>Category</label>
            <select value={filters.category} onChange={set('category')}>
              <option value="">All</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {catLabel(c)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>Priority</label>
            <select value={filters.priority} onChange={set('priority')}>
              <option value="">All</option>
              {PRIORITIES.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </div>
          <div>
            <label>Support member</label>
            <select value={filters.support_id} onChange={set('support_id')}>
              <option value="">All</option>
              {team.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>From</label>
            <input type="date" value={filters.date_from} onChange={set('date_from')} />
          </div>
          <div>
            <label>To</label>
            <input type="date" value={filters.date_to} onChange={set('date_to')} />
          </div>
          <button
            className="secondary"
            onClick={() => setFilters({ category: '', priority: '', support_id: '', date_from: '', date_to: '' })}
          >
            Clear
          </button>
        </div>
      </div>

      <ErrorBox error={error} />
      {loading && !data.counters ? (
        <Loading />
      ) : (
        <>
          <StatCards
            counters={data.counters}
            onPick={(status) => navigate(`/admin/tickets?status=${encodeURIComponent(status)}`)}
          />

          <div className="card">
            <div className="row spread">
              <h2>Tickets opened vs closed</h2>
              <div className="tabs" style={{ margin: 0, border: 0 }}>
                {['day', 'week', 'month'].map((g) => (
                  <button key={g} className={granularity === g ? 'active' : ''} onClick={() => setGranularity(g)}>
                    Per {g}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ width: '100%', height: 300 }}>
              <ResponsiveContainer>
                <BarChart data={chart} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" fontSize={12} interval="preserveStartEnd" />
                  <YAxis allowDecimals={false} fontSize={12} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="Opened" fill="#d93029" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Closed" fill="#3a609c" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="muted small">Dates are in UTC. Range defaults to the last 30 days / 12 weeks / 12 months unless you set From / To.</div>
          </div>

          <div className="card">
            <h2>Assignments and workload</h2>
            {unassignedHint && (
              <p className="muted small" style={{ marginTop: 0 }}>
                Open and in-progress tickets per support member. Unassigned tickets appear under{' '}
                <Link to="/admin/tickets?unassigned=1">All Tickets → Unassigned</Link>.
              </p>
            )}
            {data.assignments && data.assignments.length === 0 && <div className="empty">No support members yet. Add them under Users.</div>}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Support member</th>
                    <th>Team</th>
                    <th>Availability</th>
                    <th style={{ width: 160 }}>Workload</th>
                    <th>Tickets</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.assignments || []).map((a) => (
                    <tr key={a.support_id}>
                      <td>
                        <b>{a.support_name}</b>
                      </td>
                      <td>
                        <div className="chips">
                          {a.sub_types.map((s) => (
                            <span key={s} className="chip">
                              {s}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <Badge kind={`av-${a.availability}`}>{a.availability === 'on_leave' ? 'On leave' : 'Available'}</Badge>
                      </td>
                      <td>
                        <div className="row" style={{ flexWrap: 'nowrap' }}>
                          <div className="bar" style={{ flex: 1 }}>
                            <i style={{ width: `${(a.open_tickets / maxOpen) * 100}%` }} />
                          </div>
                          <b>{a.open_tickets}</b>
                        </div>
                      </td>
                      <td>
                        <div className="chips">
                          {a.tickets.map((t) => (
                            <Link key={t.id} to={`/tickets/${t.id}`} className="chip" title={t.title}>
                              {t.code} <PriorityBadge priority={t.priority} />
                            </Link>
                          ))}
                          {a.tickets.length === 0 && <span className="muted small">None</span>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
