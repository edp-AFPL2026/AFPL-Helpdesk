import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useAuth } from '../auth.jsx';
import { CategoryBars, OverdueTrend, StatusPie } from '../components/charts.jsx';
import TicketTable, { StatCards } from '../components/TicketTable.jsx';
import FilterBar from '../components/FilterBar.jsx';
import DashboardHero from '../components/DashboardHero.jsx';
import NoticeBanner from '../components/NoticeBanner.jsx';
import StatRing from '../components/StatRing.jsx';
import { Badge, ErrorBox, Loading, PRIORITIES, catLabel, useCategories, fmtDay, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

const WARRANTY_WINDOW_DAYS = 30; // matches the admin side's own "expiring soon" window
const PREVIEW_ROWS = 6; // a dashboard gives the points that matter at a glance - the full list lives on its own page

/** Warranty standing worked out from warranty_end, with the days-left count alongside it so the table
 * can show "in 12 days" rather than just a badge. `days` is null when there's nothing recorded. */
function warrantyStatus(a) {
  if (!a.warranty_end) return { kind: 'muted', label: 'Not recorded', days: null };
  const days = Math.ceil((new Date(a.warranty_end) - new Date()) / 86400000);
  if (days < 0) return { kind: 'bk-rejected', label: 'Expired', days };
  if (days <= WARRANTY_WINDOW_DAYS) return { kind: 'bk-pending', label: 'Expiring soon', days };
  return { kind: 'bk-approved', label: 'Under warranty', days };
}

function amcRowBadge(r) {
  if (r.isExpired) return { kind: 'bk-rejected', label: 'Expired' };
  if (r.isExpiringSoon) return { kind: 'bk-pending', label: 'Expiring soon' };
  if (r.status === 'renewed') return { kind: 'bk-cancelled', label: 'Renewed' };
  if (r.status === 'cancelled') return { kind: 'bk-cancelled', label: 'Cancelled' };
  return { kind: 'bk-approved', label: 'Active' };
}

// `/api/assets/mine/amc` gives one row per asset+contract already (MyAssetAmcOut); `/api/amc/department`
// gives one row per contract with a `.assets` list (AMCContractOut) - normalized to the same row shape
// here so a single panel component can render either.
const normalizeMineAmc = (myAmc) => (myAmc || []).map((c) => ({
  key: `${c.asset_id}-${c.amc_id}`, amcId: c.amc_id,
  assetTag: c.asset_tag, assetType: c.asset_type,
  amcCode: c.amc_code, amcTitle: c.title, sapCode: c.sap_code,
  endDate: c.end_date, status: c.status, isExpired: c.is_expired, isExpiringSoon: c.is_expiring_soon,
}));

const normalizeContractAmc = (contracts) => {
  const rows = [];
  for (const c of contracts || []) {
    for (const a of c.assets && c.assets.length ? c.assets : [null]) {
      rows.push({
        key: `${a ? a.id : 'none'}-${c.id}`, amcId: c.id,
        assetTag: a ? a.tag : null, assetType: a ? a.type : null,
        amcCode: c.code, amcTitle: c.title, sapCode: c.sap_code,
        endDate: c.end_date, status: c.status, isExpired: c.is_expired, isExpiringSoon: c.is_expiring_soon,
      });
    }
  }
  return rows;
};

// Click-to-sort column heading for the two preview tables below. Small, local, client-side sort - these
// tables only ever hold a short preview, so there's no need to round-trip to the server for it.
const SORT_ARROW = { '': '⇅', asc: '▲', desc: '▼' };
function SortTh({ col, label, className, sort, setSort }) {
  const dir = sort.col === col ? sort.dir : '';
  const next = dir === '' ? 'asc' : dir === 'asc' ? 'desc' : '';
  return (
    <th className={className}>
      <button type="button" className="sort-btn" onClick={() => setSort(next === '' ? { col: '', dir: '' } : { col, dir: next })}>
        {label} <span className={dir ? 'on' : ''}>{SORT_ARROW[dir]}</span>
      </button>
    </th>
  );
}

const cmp = (x, y) => (x == null && y == null ? 0 : x == null ? 1 : y == null ? -1 : x < y ? -1 : x > y ? 1 : 0);

/** A self-contained warranty/AMC health summary: a stat row, an "attention needed" callout that only
 * appears when something's actually due, and the soonest-to-expire assets/contracts - each table capped
 * to a short preview with a "view all" link to the full page, the same at-a-glance shape as the admin AMC
 * dashboard. Every row is clickable through to that asset's or contract's own detail page, and either
 * table's columns can be clicked to re-sort the preview. Used both for a HOD's whole department and for
 * any role's own assigned assets. */
function AssetsAmcPanel({ icon, heading, subtitle, assets, amcRows, assetDetailBase, amcDetailBase, viewAllAssetsHref, viewAllAmcHref, loading }) {
  const navigate = useNavigate();
  const [assetSort, setAssetSort] = useState({ col: '', dir: '' });
  const [amcSort, setAmcSort] = useState({ col: '', dir: '' });
  if (loading) return <div className="card"><Loading /></div>;

  const assetsWithWarranty = assets.map((a) => ({ ...a, _warranty: warrantyStatus(a) }));
  const sortedAssets = [...assetsWithWarranty].sort((x, y) => {
    if (assetSort.col) {
      const dir = assetSort.dir === 'desc' ? -1 : 1;
      if (assetSort.col === 'tag') return dir * cmp(x.tag, y.tag);
      if (assetSort.col === 'type') return dir * cmp(x.type, y.type);
      if (assetSort.col === 'location') return dir * cmp(x.location, y.location);
    }
    return (x._warranty.days ?? Infinity) - (y._warranty.days ?? Infinity); // default: soonest warranty expiry first
  });
  const sortedAmc = [...amcRows].sort((x, y) => {
    if (amcSort.col) {
      const dir = amcSort.dir === 'desc' ? -1 : 1;
      if (amcSort.col === 'asset') return dir * cmp(x.assetTag, y.assetTag);
      if (amcSort.col === 'contract') return dir * cmp(x.amcTitle, y.amcTitle);
    }
    return cmp(x.endDate, y.endDate); // default: soonest AMC expiry first
  });

  const warrantyExpiringCount = assetsWithWarranty.filter((a) => a._warranty.days != null && a._warranty.days >= 0 && a._warranty.days <= WARRANTY_WINDOW_DAYS).length;
  const warrantyExpiredCount = assetsWithWarranty.filter((a) => a._warranty.days != null && a._warranty.days < 0).length;
  const amcIds = new Set(amcRows.map((r) => r.amcId));
  const expiringAmcIds = new Set(amcRows.filter((r) => r.isExpiringSoon && !r.isExpired).map((r) => r.amcId));
  const expiredAmcIds = new Set(amcRows.filter((r) => r.isExpired).map((r) => r.amcId));
  const needsAttention = warrantyExpiringCount + warrantyExpiredCount + expiringAmcIds.size + expiredAmcIds.size;

  // The actual items behind the count above - each its own clickable pill straight to the asset's or
  // contract's detail page, soonest/most-overdue first, rather than making someone go hunting for which
  // ones they were.
  const attentionAssets = assetsWithWarranty
    .filter((a) => a._warranty.days != null && a._warranty.days <= WARRANTY_WINDOW_DAYS)
    .sort((x, y) => x._warranty.days - y._warranty.days);
  const attentionAmc = amcRows
    .filter((r) => r.isExpired || r.isExpiringSoon)
    .sort((x, y) => cmp(x.endDate, y.endDate));

  const healthPct = assets.length ? Math.round(((assets.length - warrantyExpiringCount - warrantyExpiredCount) / assets.length) * 100) : 100;

  const stats = [
    [assets.length === 1 ? 'Asset' : 'Assets', assets.length, '', '💻'],
    ['Warranty expiring', warrantyExpiringCount, warrantyExpiringCount ? 'prog' : '', '⏳'],
    ['Warranty expired', warrantyExpiredCount, warrantyExpiredCount ? 'closed' : '', '⚠️'],
    ['AMC contracts', amcIds.size, '', '🛠️'],
    ['AMC expiring', expiringAmcIds.size, expiringAmcIds.size ? 'prog' : '', '⏳'],
    ['AMC expired', expiredAmcIds.size, expiredAmcIds.size ? 'closed' : '', '⚠️'],
  ];

  return (
    <>
      <div className="row spread" style={{ margin: '4px 0 12px', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0 }}>{icon} {heading}</h2>
          <span className="muted small">{subtitle}</span>
        </div>
        {assets.length > 0 && (
          <StatRing pct={healthPct} label="Healthy" sublabel="no warranty issue" color={healthPct < 60 ? 'var(--accent)' : healthPct < 85 ? 'var(--warn)' : 'var(--ok)'} />
        )}
      </div>
      <div className="grid3" style={{ marginBottom: 16 }}>
        {stats.map(([label, n, cls, ic]) => (
          <div key={label} className={`stat ${cls}`}>
            <span className="stat-icon" aria-hidden="true">{ic}</span>
            <b>{n}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>

      {needsAttention > 0 && (
        <div className="card" style={{ borderLeft: '4px solid var(--accent)' }}>
          <h2>⏰ Needs attention ({needsAttention})</h2>
          <p className="muted small" style={{ marginTop: 0, marginBottom: 0 }}>
            {warrantyExpiredCount + warrantyExpiringCount > 0 && `${warrantyExpiredCount + warrantyExpiringCount} asset(s) with warranty expired or expiring within ${WARRANTY_WINDOW_DAYS} days`}
            {warrantyExpiredCount + warrantyExpiringCount > 0 && expiredAmcIds.size + expiringAmcIds.size > 0 && ', and '}
            {expiredAmcIds.size + expiringAmcIds.size > 0 && `${expiredAmcIds.size + expiringAmcIds.size} AMC contract(s) expired or expiring soon`}.
          </p>
          <div className="attention-list">
            {attentionAssets.map((a) => (
              <button
                key={`asset-${a.id}`} type="button" className="attention-chip"
                onClick={() => navigate(`${assetDetailBase}/${a.id}`)}
              >
                <Badge kind={a._warranty.kind}>{a._warranty.label}</Badge>
                <span>
                  {a.tag}
                  <span className="muted small"> · {a.type}{a.brand ? ` · ${a.brand}` : ''} · warranty{' '}
                    {a._warranty.days < 0 ? `expired ${-a._warranty.days}d ago` : `in ${a._warranty.days}d`}
                  </span>
                </span>
              </button>
            ))}
            {attentionAmc.map((r) => {
              const b = amcRowBadge(r);
              return (
                <button
                  key={`amc-${r.key}`} type="button" className="attention-chip"
                  onClick={() => navigate(`${amcDetailBase}/${r.amcId}`)}
                >
                  <Badge kind={b.kind}>{b.label}</Badge>
                  <span>
                    {r.amcCode} — {r.amcTitle}
                    {r.assetTag ? <span className="muted small"> · {r.assetTag}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="card">
        <div className="row spread">
          <h2>💻 Assets - soonest warranty expiry first</h2>
          {assets.length > PREVIEW_ROWS && <Link to={viewAllAssetsHref} className="muted small">View all {assets.length} →</Link>}
        </div>
        {assets.length === 0 ? (
          <div className="empty">No assets to show.</div>
        ) : (
          <div className="table-wrap">
            <table className="assets-amc-tbl">
              <thead>
                <tr>
                  <SortTh col="tag" label="Tag" sort={assetSort} setSort={setAssetSort} />
                  <SortTh col="type" label="Type / Brand" sort={assetSort} setSort={setAssetSort} />
                  <th className="hide-tablet">SAP code</th>
                  <SortTh col="location" label="Location" className="hide-tablet hide-phone" sort={assetSort} setSort={setAssetSort} />
                  <th>Warranty</th>
                </tr>
              </thead>
              <tbody>
                {sortedAssets.slice(0, PREVIEW_ROWS).map((a) => (
                  <tr key={a.id} onClick={() => navigate(`${assetDetailBase}/${a.id}`)} style={{ cursor: 'pointer' }}>
                    <td><span className="row-link">{a.tag}</span></td>
                    <td>
                      <span><b>{a.type}</b>{a.brand ? ` · ${a.brand}${a.model ? ' ' + a.model : ''}` : ''}</span>
                    </td>
                    <td className="hide-tablet">{a.sap_product_code || '-'}</td>
                    <td className="hide-tablet hide-phone">{a.location || '-'}</td>
                    <td>
                      {a._warranty.days == null ? (
                        <span className="muted">Not recorded</span>
                      ) : (
                        <div className="warranty-cell">
                          <Badge kind={a._warranty.kind}>{a._warranty.label}</Badge>
                          <span className="muted small">{fmtDay(a.warranty_end)}{a._warranty.days >= 0 ? ` · ${a._warranty.days}d left` : ''}</span>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="row spread">
          <h2>🛠️ AMC - soonest expiry first</h2>
          {amcIds.size > PREVIEW_ROWS && <Link to={viewAllAmcHref} className="muted small">View all {amcIds.size} →</Link>}
        </div>
        {amcRows.length === 0 ? (
          <div className="empty">No AMC contracts cover these assets.</div>
        ) : (
          <div className="table-wrap">
            <table className="assets-amc-tbl">
              <thead>
                <tr>
                  <SortTh col="asset" label="Asset" sort={amcSort} setSort={setAmcSort} />
                  <SortTh col="contract" label="AMC contract" sort={amcSort} setSort={setAmcSort} />
                  <th className="hide-tablet">SAP code</th>
                  <th>Ends</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {sortedAmc.slice(0, PREVIEW_ROWS).map((r) => {
                  const b = amcRowBadge(r);
                  return (
                    <tr key={r.key} onClick={() => navigate(`${amcDetailBase}/${r.amcId}`)} style={{ cursor: 'pointer' }}>
                      <td>{r.assetTag ? <>{r.assetTag} <span className="muted small">({r.assetType})</span></> : <span className="muted">-</span>}</td>
                      <td><span className="row-link">{r.amcCode}</span> — {r.amcTitle}</td>
                      <td className="hide-tablet">{r.sapCode || '-'}</td>
                      <td>{fmtDay(r.endDate)}</td>
                      <td><Badge kind={b.kind}>{b.label}</Badge></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

/** The "Assets" tab of every role's own Dashboard. A HOD already has a dedicated full page for their
 * department (Department Assets), so here the department-wide warranty/AMC picture leads - that's what
 * "Department Dashboard" promises - with the HOD's own personally-assigned handful placed afterwards, as
 * a secondary section rather than the headline. Every other role only ever has their own assigned assets,
 * so for them this is just the one section. */
function AssetsTab({ isHod }) {
  const { data: deptAssets, loading: deptAssetsLoading } = useFetch(() => (isHod ? api('/api/assets/department') : Promise.resolve([])), [isHod]);
  const { data: deptAmc, loading: deptAmcLoading } = useFetch(() => (isHod ? api('/api/amc/department') : Promise.resolve([])), [isHod]);
  const { data: myAssets, loading: myAssetsLoading } = useFetch(() => api('/api/assets/mine'), []);
  const { data: myAmc, loading: myAmcLoading } = useFetch(() => api('/api/assets/mine/amc'), []);

  return (
    <>
      {isHod && (
        <AssetsAmcPanel
          icon="🏢" heading="Department Assets"
          subtitle="Every asset your department owns or currently has in use, department-wide."
          assets={deptAssets || []} amcRows={normalizeContractAmc(deptAmc)}
          assetDetailBase="/department-assets/assets" amcDetailBase="/department-assets/amc"
          viewAllAssetsHref="/department-assets" viewAllAmcHref="/department-assets"
          loading={deptAssetsLoading && !deptAssets}
        />
      )}
      <AssetsAmcPanel
        icon="👤" heading={isHod ? 'My Own Assigned Assets' : 'My Assets'}
        subtitle={isHod ? "Just what's personally assigned to you - separate from your department's view above." : 'What\'s currently assigned to you and the AMC coverage on it.'}
        assets={myAssets || []} amcRows={normalizeMineAmc(myAmc)}
        assetDetailBase="/my-assets/assets" amcDetailBase="/my-assets/amc"
        viewAllAssetsHref="/my-assets" viewAllAmcHref="/my-assets/amc"
        loading={myAssetsLoading && !myAssets}
      />
    </>
  );
}

const iso = (d) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
const monthRange = (year, month) => ({ from: iso(new Date(year, month, 1)), to: iso(new Date(year, month + 1, 0)) });

/** A HOD's own scoped version of the admin dashboard's "Tickets by person" panel: pick anyone from their
 * department (their support team's assigned-to-them view, or any member's raised-by-them view) and see
 * the status breakdown. Hides itself entirely when the department has no support team yet, since there's
 * then nothing an "assigned to them" view could show beyond what the tabs above already cover. */
function DepartmentPeoplePanel() {
  const navigate = useNavigate();
  const { data: people } = useFetch(() => api('/api/dashboard/department-people'), []);
  const [personId, setPersonId] = useState('');
  const [personView, setPersonView] = useState('assigned');
  const [person, setPerson] = useState(null);

  const team = people?.team || [];
  const members = people?.members || [];
  const isTeamMember = (id) => team.some((p) => p.id === id);

  useEffect(() => {
    if (!personId) return setPerson(null);
    api(`/api/dashboard/person/${personId}`)
      .then((p) => { setPerson(p); setPersonView(isTeamMember(Number(personId)) ? 'assigned' : 'raised'); })
      .catch(() => setPerson(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personId]);

  if (people && team.length === 0) return null;

  return (
    <div className="card">
      <h2>Tickets by person</h2>
      <div className="field" style={{ maxWidth: 300 }}>
        <label>Choose a person</label>
        <Select value={personId} onChange={(e) => setPersonId(e.target.value)}>
          <option value="">Select…</option>
          {team.length > 0 && (
            <optgroup label="Support team">
              {team.map((p) => <option key={p.id} value={p.id}>{p.name}{p.role === 'hod' ? ' (HOD)' : ''}</option>)}
            </optgroup>
          )}
          {members.length > 0 && (
            <optgroup label="Department members">
              {members.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>
          )}
        </Select>
      </div>
      {!person ? (
        <div style={{ padding: '12px 0 4px', color: 'var(--muted)', fontSize: 'var(--text-sm, .85rem)' }}>Select a person above to view their ticket breakdown.</div>
      ) : (
        <>
          {isTeamMember(person.person.id) && (
            <div className="tabs" style={{ marginBottom: 8 }}>
              <button className={personView === 'assigned' ? 'active' : ''} onClick={() => setPersonView('assigned')}>Assigned to them</button>
              <button className={personView === 'raised' ? 'active' : ''} onClick={() => setPersonView('raised')}>Raised by them</button>
            </div>
          )}
          <div className="muted small" style={{ marginBottom: 4 }}>
            {person.person.name} · {personView === 'assigned' ? 'complaints assigned to them to resolve' : 'complaints they raised'}
          </div>
          <StatusPie
            counters={person[personView]}
            onSliceClick={(status) => navigate(
              personView === 'assigned'
                ? `/department-complaints?status=${encodeURIComponent(status)}&support_id=${person.person.id}&all_time=1`
                : `/department-tickets?status=${encodeURIComponent(status)}&raised_by_id=${person.person.id}&all_time=1`
            )}
          />
        </>
      )}
    </div>
  );
}

export default function MyDashboard({
  endpoint = '/api/dashboard/my-complaints',
  overdueEndpoint = null,
  ticketsEndpoint = null,
  title = 'My Dashboard',
  subtitle = 'The state of your own complaints, by the date you raised them',
  listPath = '/tickets',
  empty = 'No complaints raised in this period.',
  showRequester = false,
  showAssignee = true,
  embedded = false,
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  useEffect(() => {
    document.title = `${title} · Aakar Foundry IT Helpdesk`;
  }, [title]);
  const isHod = user?.role === 'hod';
  const now = new Date();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'tickets';
  const setTab = (t) => setSp(t === 'tickets' ? {} : { tab: t }, { replace: false });
  const canViewMyAssets = user?.role === 'admin' || user?.is_asset_manager || user?.can_view_my_assets;
  // If user lands on the assets tab without permission, redirect to tickets tab
  useEffect(() => {
    if (tab === 'assets' && !canViewMyAssets) setTab('tickets');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, canViewMyAssets]);
  const [range, setRange] = useState(monthRange(now.getFullYear(), now.getMonth())); // starts on this month
  const [granularity, setGranularity] = useState('day');
  const [priority, setPriority] = useState('');
  const [category, setCategory] = useState('');
  const [department, setDepartment] = useState('');
  const { names: categories } = useCategories(true);
  const { data: departments } = useFetch(() => api('/api/departments'), []);

  const f = { priority: priority || undefined, category: category || undefined, department: department || undefined };

  const { data, error, loading } = useFetch(
    () => api(endpoint + qs({ date_from: range.from, date_to: range.to, ...f })),
    [endpoint, range.from, range.to, priority, category, department]
  );

  const { data: overdue } = useFetch(
    () => (overdueEndpoint ? api(overdueEndpoint + qs({ date_from: range.from, date_to: range.to, granularity, ...f })) : Promise.resolve(null)),
    [overdueEndpoint, range.from, range.to, granularity, priority, category, department]
  );

  // The overdue-tickets list is "right now", on purpose - it ignores the month picker above, so it
  // can never go quiet just because you are browsing an older period.
  const { data: overdueTickets } = useFetch(
    () => (ticketsEndpoint ? api(ticketsEndpoint + qs({ overdue: true, all_time: true, limit: 50, ...f })) : Promise.resolve(null)),
    [ticketsEndpoint, priority, category, department]
  );

  // Is the chosen period exactly one calendar month? Then it can be stepped with the arrows.
  const start = range.from ? new Date(`${range.from}T00:00:00`) : null;
  const wholeMonth = start && range.from === iso(new Date(start.getFullYear(), start.getMonth(), 1)) && range.to === iso(new Date(start.getFullYear(), start.getMonth() + 1, 0));
  const step = (delta) => start && setRange(monthRange(start.getFullYear(), start.getMonth() + delta));
  const invalid = range.from && range.to && range.to < range.from;
  const label = !range.from && !range.to
    ? 'All time'
    : wholeMonth
      ? start.toLocaleDateString([], { month: 'long', year: 'numeric' })
      : 'Custom period';

  return (
    <div className={embedded ? '' : 'dash2'}>
      {!embedded && (
        <>
          <div className="page-head">
            <div>
              <h1>{title}</h1>
              <span className="muted">{subtitle}</span>
            </div>
            <Link to="/tickets/new" className="btn">
              + Raise a ticket
            </Link>
          </div>
          <DashboardHero
            name={user?.name}
            line={isHod ? "Here's how your department's tickets and assets are doing." : "Here's a quick look at your tickets and assets — raise a ticket any time, we're on it."}
          />
          <NoticeBanner />
        </>
      )}
      {embedded && (
        <p className="muted" style={{ marginBottom: 16, fontSize: '.9rem' }}>{subtitle}</p>
      )}

      <div className="pill-tabs">
        <button type="button" className={tab === 'tickets' ? 'active' : ''} onClick={() => setTab('tickets')}>🎫 Tickets</button>
        {canViewMyAssets && (
          <button type="button" className={tab === 'assets' ? 'active' : ''} onClick={() => setTab('assets')}>💻 {isHod ? 'Assets' : 'My Assets'}</button>
        )}
      </div>

      {tab === 'assets' && canViewMyAssets ? (
        <AssetsTab isHod={isHod} />
      ) : (
      <>
      <div className="card">
        <FilterBar style={{ marginBottom: 0 }}>
          <div style={{ flex: '0 0 auto' }}>
            <label style={{ textAlign: 'center', display: 'block' }}>Month</label>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'nowrap' }}>
              <button type="button" className="secondary" style={{ padding: '0 10px', lineHeight: 1 }} onClick={() => step(-1)} disabled={!wholeMonth} aria-label="Previous month">
                ‹
              </button>
              <b style={{ minWidth: 134, textAlign: 'center', fontSize: 'var(--text-sm)' }}>{label}</b>
              <button type="button" className="secondary" style={{ padding: '0 10px', lineHeight: 1 }} onClick={() => step(1)} disabled={!wholeMonth} aria-label="Next month">
                ›
              </button>
            </div>
          </div>
          <div style={{ flex: '0 0 auto' }}>
            <label htmlFor="dash-date-from">From</label>
            <input id="dash-date-from" type="date" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          </div>
          <div style={{ flex: '0 0 auto' }}>
            <label htmlFor="dash-date-to">To</label>
            <input id="dash-date-to" type="date" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </div>
          <div>
            <label>Priority</label>
            <Select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter by priority">
              <option value="">All priorities</option>
              {PRIORITIES.slice().reverse().map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          </div>
          <div>
            <label>Category</label>
            <Select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
              <option value="">All categories</option>
              {(categories || []).map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
            </Select>
          </div>
          <div>
            <label>Department</label>
            <Select value={department} onChange={(e) => setDepartment(e.target.value)} aria-label="Filter by department">
              <option value="">All departments</option>
              {(departments || []).map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
            </Select>
          </div>
          <button type="button" className="secondary" style={{ alignSelf: 'flex-end', whiteSpace: 'nowrap', marginLeft: 'auto' }} onClick={() => setRange(monthRange(now.getFullYear(), now.getMonth()))}>
            This month
          </button>
          <button type="button" className="secondary" style={{ alignSelf: 'flex-end', whiteSpace: 'nowrap' }} onClick={() => setRange({ from: '', to: '' })}>
            All time
          </button>
        </FilterBar>
      </div>

      {invalid && <div className="alert error">The end date cannot be before the start date.</div>}
      <ErrorBox error={invalid ? '' : error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data &&
        !invalid && (
          <>
            {(data.counters.pending_approval ?? 0) > 0 && (
              <div
                className="stat prog click"
                style={{ marginBottom: 12, display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 12, cursor: 'pointer' }}
                onClick={() => navigate(`${listPath}?status=${encodeURIComponent('Pending Approval')}`)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`${listPath}?status=${encodeURIComponent('Pending Approval')}`); } }}
              >
                <span style={{ fontSize: 'var(--text-lg)' }} aria-hidden="true">⏳</span>
                <b style={{ fontSize: 'var(--text-xl)' }}>{data.counters.pending_approval}</b>
                <span>Pending Approval — awaiting HOD sign-off · <span className="muted small">click to view</span></span>
              </div>
            )}
            <div className="dash-stat-row">
              <StatCards counters={data.counters} onPick={(status) => navigate(`${listPath}?status=${encodeURIComponent(status)}`)} />
              {data.counters.total > 0 && (
                <StatRing
                  pct={(data.counters.closed / data.counters.total) * 100}
                  label="Resolved"
                  sublabel={`${data.counters.closed} of ${data.counters.total} closed`}
                  color="var(--ok)"
                />
              )}
            </div>
            {data.counters.total === 0 ? (
              <div className="card empty">
                {empty} Pick another month or dates, or choose “All time”.
              </div>
            ) : (
              <div className="grid2">
                <div className="card">
                  <h2>By status</h2>
                  <StatusPie
                    counters={data.counters}
                    onSliceClick={(status) => navigate(`${listPath}?status=${encodeURIComponent(status)}`)}
                  />
                </div>
                <div className="card">
                  <h2>By category</h2>
                  <CategoryBars
                    rows={data.by_category}
                    onCategoryClick={(category) => navigate(`${listPath}?category=${encodeURIComponent(category)}`)}
                  />
                </div>
              </div>
            )}
            {isHod && <DepartmentPeoplePanel />}
            {overdueEndpoint && (
              <div className="card">
                <div className="row spread">
                  <h2>Overdue backlog</h2>
                  <div className="pill-tabs" style={{ marginBottom: 0 }}>
                    {['day', 'week', 'month'].map((g) => (
                      <button key={g} type="button" className={granularity === g ? 'active' : ''} onClick={() => setGranularity(g)}>
                        Per {g}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="muted small" style={{ marginTop: 0 }}>
                  Tickets past their due date and still not closed, as of the end of each {granularity}, split by priority.
                </p>
                <OverdueTrend points={overdue ? overdue.filter((p) => p.period <= new Date().toLocaleDateString('en-CA')) : overdue} granularity={granularity} />
              </div>
            )}
            {ticketsEndpoint && (
              <div className="card" style={{ borderLeft: '4px solid var(--accent)' }}>
                <div className="row spread">
                  <h2>⚠ Overdue tickets {overdueTickets ? `(${overdueTickets.total})` : ''}</h2>
                  {overdueTickets && overdueTickets.total > 0 && (
                    <Link to={`${listPath}?overdue=1`} className="muted small">
                      View all overdue →
                    </Link>
                  )}
                </div>
                {!overdueTickets ? (
                  <Loading />
                ) : overdueTickets.total === 0 ? (
                  <div className="empty">No overdue tickets right now. 🎉</div>
                ) : (
                  <TicketTable items={overdueTickets.items} showRequester={showRequester} showAssignee={showAssignee} maxHeight={280} />
                )}
              </div>
            )}
          </>
        )
      )}
      </>
      )}
    </div>
  );
}
