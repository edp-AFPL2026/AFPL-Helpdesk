import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Icon from '../components/icons.jsx';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, qs } from '../api.js';
import { useAuth } from '../auth.jsx';
import { CategoryBars, StatusPie } from '../components/charts.jsx';
import TicketTable, { StatCards } from '../components/TicketTable.jsx';
import { Badge, ErrorBox, Loading, PRIORITIES, PriorityBadge, catLabel, useCategories, useFetch } from '../components/ui.jsx';
import FilterBar from '../components/FilterBar.jsx';
import Select from '../components/Select.jsx';
import DashboardHero from '../components/DashboardHero.jsx';
import StatRing from '../components/StatRing.jsx';
import AmcDashboard from './AmcDashboard.jsx';
import LicenseDashboard from './LicenseDashboard.jsx';

const DEPT_COLORS = ['#3a609c', '#d93029', '#1e8e5a', '#c77d0a', '#7b4fa3', '#0f8a8a', '#b0366b', '#4d7c0f', '#6b7785', '#e8873c'];

const iso = (d) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
const currentMonthRange = () => {
  const now = new Date();
  return { date_from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), date_to: iso(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
};
const DEFAULT_FILTERS = () => ({ department: '', category: '', priority: '', support_id: '', ...currentMonthRange() });

const OVRD = {
  Critical: { bg: 'var(--clr-crit-bg)', fg: 'var(--clr-crit)',  border: 'var(--clr-crit-bd)',  bar: 'var(--clr-crit)' },
  High:     { bg: 'var(--clr-high-bg)', fg: 'var(--clr-high)',  border: 'var(--clr-high-bd)',  bar: 'var(--clr-high)' },
  Medium:   { bg: 'var(--clr-med-bg)',  fg: 'var(--clr-med)',   border: 'var(--clr-med-bd)',   bar: 'var(--clr-med)' },
  Low:      { bg: 'var(--clr-low-bg)',  fg: 'var(--clr-low)',   border: 'var(--clr-low-bd)',   bar: 'var(--clr-low)' },
};

const daysOld = (d) => d ? Math.floor((Date.now() - new Date(d)) / 86400000) : 0;

function OverdueBacklog({ data: od }) {
  if (!od) return <Loading />;
  if (od.total === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '32px 0', gap: 8 }}>
        <div style={{ fontSize: 44 }}>🎉</div>
        <div style={{ fontWeight: 700, fontSize: 'var(--text-base)', color: 'var(--ok)' }}>All clear!</div>
        <div className="muted">No overdue tickets right now — great work!</div>
      </div>
    );
  }
  const items = od.items || [];
  const byP = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  items.forEach((t) => { if (byP[t.priority] !== undefined) byP[t.priority]++; });
  const unassigned = items.filter((t) => !t.assigned_to).length;
  const ages = items.map((t) => daysOld(t.created_at));
  const avgAge = ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 0;
  const maxAge = Math.max(...ages, 1);
  const pTotal = Object.values(byP).reduce((a, b) => a + b, 0);
  return (
    <>
      {/* Priority stat chips */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
        {['Critical', 'High', 'Medium', 'Low'].map((p) => {
          const c = byP[p];
          if (!c) return null;
          const col = OVRD[p];
          return (
            <div key={p} style={{ background: col.bg, border: `1px solid ${col.border}`, borderRadius: 'var(--radius)', padding: '10px 18px', minWidth: 90 }}>
              <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1, color: col.fg }}>{c}</div>
              <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: col.fg, opacity: 0.9, marginTop: 3 }}>{p}</div>
            </div>
          );
        })}
        {unassigned > 0 && (
          <div style={{ background: 'rgba(107,114,128,.08)', border: '1px solid rgba(107,114,128,.2)', borderRadius: 'var(--radius)', padding: '10px 18px', minWidth: 90 }}>
            <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1, color: 'var(--text-secondary)' }}>{unassigned}</div>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--muted-mid)', marginTop: 3 }}>Unassigned</div>
          </div>
        )}
        <div style={{ background: 'rgba(107,114,128,.08)', border: '1px solid rgba(107,114,128,.2)', borderRadius: 'var(--radius)', padding: '10px 18px', minWidth: 90 }}>
          <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1, color: 'var(--text-secondary)' }}>{avgAge}d</div>
          <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--muted-mid)', marginTop: 3 }}>Avg age</div>
        </div>
        <div style={{ background: 'rgba(107,114,128,.08)', border: '1px solid rgba(107,114,128,.2)', borderRadius: 'var(--radius)', padding: '10px 18px', minWidth: 90 }}>
          <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1, color: 'var(--text-secondary)' }}>{maxAge}d</div>
          <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--muted-mid)', marginTop: 3 }}>Oldest</div>
        </div>
      </div>

      {/* Priority distribution bar */}
      <div style={{ display: 'flex', borderRadius: 6, overflow: 'hidden', height: 8, marginBottom: 20, gap: 2 }}>
        {['Critical', 'High', 'Medium', 'Low'].map((p) => {
          const c = byP[p];
          if (!c) return null;
          return <div key={p} title={`${p}: ${c}`} style={{ flex: c / pTotal, background: OVRD[p].bar }} />;
        })}
      </div>

      {/* Ticket list */}
      <div className="table-wrap tt-scroll" style={{ maxHeight: 340 }}>
        <table style={{ tableLayout: 'fixed' }}>
          <thead>
            <tr>
              <th style={{ width: 90 }}>Ticket</th>
              <th style={{ width: '38%' }}>Subject</th>
              <th className="hide-tablet" style={{ width: 110 }}>Department</th>
              <th style={{ width: 120 }}>Assignee</th>
              <th style={{ width: 60, textAlign: 'right' }}>Age</th>
            </tr>
          </thead>
          <tbody>
            {items.map((t) => {
              const age = daysOld(t.created_at);
              const col = OVRD[t.priority] || OVRD.Low;
              return (
                <tr key={t.id} style={{ borderLeft: `3px solid ${col.bar}` }}>
                  <td>
                    <Link to={`/tickets/${t.id}`}><b>{t.code}</b></Link>
                    <div style={{ marginTop: 2 }}><PriorityBadge priority={t.priority} /></div>
                  </td>
                  <td>
                    <Link to={`/tickets/${t.id}`} style={{ fontWeight: 500 }}>{t.title}</Link>
                    <div className="muted small">{catLabel(t.category)}</div>
                  </td>
                  <td className="hide-tablet">
                    <span className="chip">{t.department || '—'}</span>
                  </td>
                  <td>
                    {t.assigned_to
                      ? t.assigned_to.name
                      : <span style={{ color: 'var(--danger)', fontWeight: 600, fontSize: 'var(--text-xs)' }}>⚠ Unassigned</span>}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <span style={{
                      fontWeight: 700, fontSize: 'var(--text-sm)',
                      color: age > 7 ? 'var(--danger)' : age > 3 ? 'var(--clr-high)' : 'var(--text)',
                    }}>{age}d</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {od.total > items.length && (
        <div style={{ textAlign: 'center', marginTop: 10 }}>
          <Link to="/admin/tickets?overdue=1" className="muted small">
            + {od.total - items.length} more overdue tickets →
          </Link>
        </div>
      )}
    </>
  );
}

/** Bar graph: x axis = every category, one bar per department. */
function DepartmentBars({ rows, categories }) {
  const depts = [...new Set(rows.map((r) => r.department))].sort();
  const cats = [...categories, ...[...new Set(rows.map((r) => r.category))].filter((c) => !categories.includes(c))];
  if (rows.length === 0) return <div className="empty">No complaints to show.</div>;
  const data = cats.map((c) => {
    const row = { category: catLabel(c) };
    depts.forEach((d) => {
      row[d] = rows.filter((r) => r.category === c && r.department === d).reduce((n, r) => n + r.total, 0);
    });
    return row;
  });
  return (
    <div style={{ width: '100%', height: 340 }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 16, right: 12, left: -18, bottom: 4 }} barCategoryGap="22%" barGap={3}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3e8f0" />
          <XAxis dataKey="category" fontSize={12} interval={0} tickLine={false} axisLine={{ stroke: '#cfd8e6' }} />
          <YAxis allowDecimals={false} fontSize={12} tickLine={false} axisLine={false} />
          <Tooltip cursor={{ fill: 'rgba(58,96,156,.07)' }} />
          <Legend iconType="circle" />
          {depts.map((d, i) => (
            <Bar key={d} dataKey={d} fill={DEPT_COLORS[i % DEPT_COLORS.length]} maxBarSize={34} radius={[6, 6, 0, 0]} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const periodLabel = (iso, g) => {
  const d = new Date(`${iso}T00:00:00`);
  return g === 'month'
    ? d.toLocaleDateString([], { month: 'short', year: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
};

export default function AdminDashboard() {
  const { names: categories } = useCategories(true);
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'tickets';
  const setTab = (t) => setSp(t === 'tickets' ? {} : { tab: t }, { replace: false });
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [granularity, setGranularity] = useState('day');
  const [team, setTeam] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [data, setData] = useState({ counters: null, timeline: null, overdue: null, assignments: null, byCategory: null, byDepartment: null, deptCat: null });
  const [people, setPeople] = useState([]);
  const [personId, setPersonId] = useState('');
  const [personView, setPersonView] = useState('raised'); // raised | assigned
  const [person, setPerson] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const set = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });

  useEffect(() => {
    api('/api/admin/support').then(setTeam).catch(() => {});
    api('/api/departments/manage').then((d) => setDepartments(d.map((x) => x.name))).catch(() => {});
    api('/api/admin/users?status=approved&limit=500').then((u) => setPeople(u.filter((x) => x.role !== 'admin'))).catch(() => {});
  }, []);

  // true for a plain support member, or a HOD the admin has also made a support member
  const isSupportCapable = (p) => p && (p.role === 'support' || (p.role === 'hod' && p.is_support));

  useEffect(() => {
    if (!personId) return setPerson(null);
    api(`/api/dashboard/person/${personId}`)
      .then((p) => {
        setPerson(p);
        setPersonView(isSupportCapable(people.find((x) => x.id === p.person.id)) ? 'assigned' : 'raised');
      })
      .catch(() => setPerson(null));
  }, [personId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api('/api/dashboard/counters' + qs(filters)),
      api('/api/dashboard/timeline' + qs({ ...filters, granularity })),
      api('/api/dashboard/overdue-timeline' + qs({ ...filters, granularity })),
      api('/api/dashboard/assignments' + qs({ category: filters.category, priority: filters.priority })),
      api('/api/dashboard/department-category' + qs({ department: filters.department, priority: filters.priority, support_id: filters.support_id, date_from: filters.date_from, date_to: filters.date_to })),
      api('/api/dashboard/by-category' + qs({ department: filters.department, priority: filters.priority, support_id: filters.support_id, date_from: filters.date_from, date_to: filters.date_to })),
    ])
      .then(([counters, timeline, overdue, assignments, deptCat, byCategory]) => {
        if (cancelled) return;
        setData({ counters, timeline, overdue, assignments, byCategory, deptCat });
        setError('');
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [filters, granularity]);

  const { data: overdueTickets } = useFetch(
    () => api('/api/tickets' + qs({ overdue: true, all_time: true, limit: 50 })),
    []
  );

  const chart = (data.timeline || []).map((p) => ({
    name: periodLabel(p.period, granularity),
    Opened: p.opened,
    Closed: p.closed,
  }));
  const maxOpen = Math.max(1, ...(data.assignments || []).map((a) => a.open_tickets));
  const unassignedHint = filters.support_id === '';

  return (
    <div className="dash2">
      <div className="page-head">
        <div>
          <h1>Admin Dashboard</h1>
          <span className="muted">{tab === 'tickets' ? 'Live overview of tickets and support workload' : tab === 'amc' ? 'Vendors, AMC contracts and asset coverage at a glance' : 'Expiry status and seat utilization across all active licenses'}</span>
        </div>
      </div>

      <DashboardHero name={user?.name} line="Here's how the helpdesk is doing today — tickets, workload and items requiring attention." />

      <div className="pill-tabs" role="tablist" aria-label="Dashboard view">
        <button type="button" role="tab" aria-selected={tab === 'tickets'} className={tab === 'tickets' ? 'active' : ''} onClick={() => setTab('tickets')}><Icon name="tickets" size={15} /> Tickets</button>
        <button type="button" role="tab" aria-selected={tab === 'amc'} className={tab === 'amc' ? 'active' : ''} onClick={() => setTab('amc')}><Icon name="contract" size={15} /> AMC</button>
        <button type="button" role="tab" aria-selected={tab === 'licenses'} className={tab === 'licenses' ? 'active' : ''} onClick={() => setTab('licenses')}><Icon name="key" size={15} /> Licenses</button>
      </div>

      {tab === 'amc' ? (
        <AmcDashboard />
      ) : tab === 'licenses' ? (
        <LicenseDashboard embedded />
      ) : (
      <>
      <div className="card">
        <FilterBar style={{ marginBottom: 0 }}>
          <div>
            <label>Department</label>
            <Select value={filters.department} onChange={set('department')}>
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label>Category</label>
            <Select value={filters.category} onChange={set('category')}>
              <option value="">All</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {catLabel(c)}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label>Priority</label>
            <Select value={filters.priority} onChange={set('priority')}>
              <option value="">All</option>
              {PRIORITIES.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </Select>
          </div>
          <div>
            <label>Support member</label>
            <Select value={filters.support_id} onChange={set('support_id')}>
              <option value="">All</option>
              {team.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="adm-dash-from">From</label>
            <input id="adm-dash-from" type="date" value={filters.date_from} onChange={set('date_from')} />
          </div>
          <div>
            <label htmlFor="adm-dash-to">To</label>
            <input id="adm-dash-to" type="date" value={filters.date_to} onChange={set('date_to')} />
          </div>
          <button
            className="secondary"
            onClick={() => setFilters(DEFAULT_FILTERS())}
          >
            Reset
          </button>
        </FilterBar>
      </div>

      <ErrorBox error={error} />
      {loading && !data.counters ? (
        <Loading />
      ) : (
        <>
          <div className="dash-stat-row">
            <StatCards
              counters={data.counters}
              onPick={(status) => navigate(`/admin/tickets?status=${encodeURIComponent(status)}`)}
            />
            {data.counters && data.counters.total > 0 && (
              <StatRing
                pct={(data.counters.closed / data.counters.total) * 100}
                label="Resolved"
                sublabel={`${data.counters.closed} of ${data.counters.total} closed`}
                color="var(--ok)"
              />
            )}
          </div>

          <div className="card" style={{ borderLeft: '4px solid #dc2626' }}>
            <div className="row spread" style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <h2 style={{ margin: 0 }}>Overdue Backlog</h2>
                {overdueTickets && overdueTickets.total > 0 && (
                  <span style={{ background: 'var(--danger)', color: '#fff', borderRadius: 'var(--radius-pill)', padding: '2px 12px', fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                    {overdueTickets.total}
                  </span>
                )}
              </div>
              {overdueTickets && overdueTickets.total > 0 && (
                <Link to="/admin/tickets?overdue=1" className="muted small">View all overdue →</Link>
              )}
            </div>
            <OverdueBacklog data={overdueTickets} />
          </div>

          <div className="card">
            <h2>{filters.department ? `Tickets by department — ${filters.department}` : 'Tickets by department'}</h2>
            <DepartmentBars rows={data.deptCat || []} categories={categories} />
          </div>

          <div className="grid2">
            <div className="card">
              <h2>{filters.department ? `${filters.department} — tickets by category` : 'Tickets by category'}</h2>
              <CategoryBars
                rows={data.byCategory || []}
                onCategoryClick={(category) => navigate(`/admin/tickets?category=${encodeURIComponent(category)}`)}
              />
            </div>
            <div className="card">
              <h2>Tickets by person</h2>
              <div className="field" style={{ maxWidth: 300 }}>
                <label>Choose a person</label>
                <Select value={personId} onChange={(e) => setPersonId(e.target.value)}>
                  <option value="">Select…</option>
                  <optgroup label="Support team">
                    {people.filter(isSupportCapable).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.role === 'hod' ? ' (HOD)' : ''}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Users">
                    {people.filter((p) => p.role === 'user').map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.department})
                      </option>
                    ))}
                  </optgroup>
                </Select>
              </div>
              {!person ? (
                <div style={{ padding: '12px 0 4px', color: 'var(--muted)', fontSize: 'var(--text-sm, .85rem)' }}>Select a person above to view their ticket breakdown.</div>
              ) : (
                <>
                  {isSupportCapable(people.find((x) => x.id === person.person.id)) && (
                    <div className="tabs" style={{ marginBottom: 8 }}>
                      <button className={personView === 'assigned' ? 'active' : ''} onClick={() => setPersonView('assigned')}>
                        Assigned to them
                      </button>
                      <button className={personView === 'raised' ? 'active' : ''} onClick={() => setPersonView('raised')}>
                        Raised by them
                      </button>
                    </div>
                  )}
                  <div className="muted small" style={{ marginBottom: 4 }}>
                    {person.person.name} · {personView === 'assigned' ? 'complaints assigned to them to resolve' : 'complaints they raised'}
                  </div>
                  <StatusPie
                    counters={person[personView]}
                    onSliceClick={personView === 'assigned'
                      ? (status) => navigate(`/admin/tickets?status=${encodeURIComponent(status)}&support_id=${person.person.id}&all_time=1`)
                      : (status) => navigate(`/admin/tickets?status=${encodeURIComponent(status)}&raised_by_id=${person.person.id}&all_time=1`)}
                  />
                </>
              )}
            </div>
          </div>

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
                          {a.tickets.slice(0, 5).map((t) => (
                            <Link key={t.id} to={`/tickets/${t.id}`} className="chip" title={t.title}>
                              {t.code} <PriorityBadge priority={t.priority} />
                            </Link>
                          ))}
                          {a.tickets.length > 5 && (
                            <Link to={`/admin/tickets`} className="chip" style={{ background: 'var(--border)', color: 'var(--muted)', fontWeight: 700 }}>
                              +{a.tickets.length - 5} more
                            </Link>
                          )}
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
      </>
      )}
    </div>
  );
}
