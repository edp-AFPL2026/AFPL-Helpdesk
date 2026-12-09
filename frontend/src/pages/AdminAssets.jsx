import { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api, qs } from '../api.js';
import { Badge, ErrorBox, Loading, Pagination, downloadBlob, useDebounce, useDepartments, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import RowMenu from '../components/RowMenu.jsx';
import AssetAmcTabs from './AssetAmcTabs.jsx';
import { useAuth } from '../auth.jsx';

// Consistent colour language across every Assets/AMC screen: green = active/in use, amber = pending/
// upcoming, blue = currently being worked on (repair), red = expired, grey = retired/lost/no longer tracked.
const STATUS_BADGE = {
  in_use: 'bk-approved', upcoming: 'bk-pending', in_store: 'bk-pending', under_repair: 'bk-repair',
  expired: 'bk-expired', lost: 'bk-cancelled',
};
const STATUS_LABEL = {
  in_use: 'In use', upcoming: 'Upcoming (ordered)', in_store: 'In store (spare)', under_repair: 'Under repair',
  expired: 'Expired', lost: 'Lost',
};

const ASSET_GROUPS = [
  { key: 'it_major',         label: 'IT Asset',           category: 'it',     badge: 'bk-approved' },
  { key: 'it_minor',         label: 'IT Accessory',       category: 'it',     badge: 'bk-repair'   },
  { key: 'office_equipment', label: 'Office Equipment',   category: 'non_it', badge: 'bk-pending'  },
  { key: 'non_it_machine',   label: 'Foundry Machines',   category: 'non_it', badge: 'bk-cancelled'},
];

function assetGroupLabel(a) {
  if (!a.asset_group) return null;
  return ASSET_GROUPS.find((g) => g.key === a.asset_group) || null;
}


function useApprovedUsers() {
  const { data } = useFetch(() => api('/api/admin/users' + qs({ status: 'approved', limit: 500 })), []);
  return data || [];
}

/** Stops a click on an action button/select inside a clickable table row from also navigating the row. */
const stop = (e) => e.stopPropagation();

export default function AdminAssets() {
  const { user } = useAuth();
  // Full edit/delete/assign/status-change stays admin / asset-manager only; someone granted only
  // "Create IT assets" can add new inventory records but not touch existing ones.
  const isManager = user?.role === 'admin' || user?.is_asset_manager;
  // Clicking a stat on the dashboard lands here pre-filtered (?type=… / ?status=…) - interactive, not just a count.
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const [category, setCategory] = useState('');
  const [group, setGroup] = useState(sp.get('group') || '');
  const [type, setType] = useState(sp.get('type') || '');
  const [status, setStatus] = useState(sp.get('status') || '');
  const [warrantyExpiring, setWarrantyExpiring] = useState(sp.get('warrantyExpiring') === '1');
  const [warrantyExpired, setWarrantyExpired] = useState(sp.get('warrantyExpired') === '1');
  const [department, setDepartment] = useState(sp.get('department') || '');
  const [assignedToId, setAssignedToId] = useState('');
  const [q, setQ] = useState('');
  const debouncedQ = useDebounce(q);        // waits 350 ms after typing stops before firing API
  useEffect(() => { setOffset(0); }, [debouncedQ]);
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(25);
  // which top stat card is active ('all' | 'active' | 'warranty' | 'expired')
  const [topFilter, setTopFilter] = useState(
    sp.get('warrantyExpired') === '1' ? 'expired' :
    sp.get('warrantyExpiring') === '1' ? 'warranty' : 'all'
  );
  const applyTopFilter = (key) => {
    setTopFilter(key);
    setStatus(key === 'active' ? 'in_use' : '');
    setWarrantyExpiring(key === 'warranty');
    setWarrantyExpired(key === 'expired');
    // Keep category/group so the user stays in their current view; only reset row-level filters
    setType(''); setDepartment(''); setAssignedToId(''); setQ(''); setOffset(0);
  };

  // Clicking a group card clears any active top filter so they never stack
  const applyGroupFilter = (key) => {
    setTopFilter('all');
    setStatus('');
    setWarrantyExpiring(false);
    setWarrantyExpired(false);
    setCategory('');
    setGroup((prev) => (prev === key ? '' : key));
    setType(''); setDepartment(''); setAssignedToId(''); setQ(''); setOffset(0);
  };

  const { data, error, loading, reload } = useFetch(
    () => api('/api/assets' + qs({ type, status, warranty_expiring: warrantyExpiring || undefined, warranty_expired: warrantyExpired || undefined, asset_group: group || undefined, category: category || undefined, department, assigned_to_id: assignedToId || undefined, q: debouncedQ, limit, offset })),
    [type, status, warrantyExpiring, warrantyExpired, department, assignedToId, group, category, debouncedQ, limit, offset]
  );
  // Stat cards reflect active base filters (group, category, type, department, assignee) so the numbers
  // stay in sync with what the user is looking at. Status/warranty filters are excluded because those ARE
  // what the cards represent — clicking a card adds them on top of the base.
  const hasBaseFilter = !!(group || category || type || department || assignedToId || debouncedQ);
  const { data: statBasis } = useFetch(
    () => api('/api/assets' + qs({ asset_group: group || undefined, category: category || undefined, type: type || undefined, department: department || undefined, assigned_to_id: assignedToId || undefined, q: debouncedQ || undefined, limit: 200 })),
    [group, category, type, department, assignedToId, debouncedQ]
  );
  const stats = (() => {
    const items = statBasis?.items || [];
    const today = new Date();
    const warrantyDays = (a) => (a.warranty_end ? Math.ceil((new Date(a.warranty_end) - today) / 86400000) : null);
    return {
      total: statBasis?.total ?? items.length,
      active: items.filter((a) => a.status === 'in_use').length,
      expiringSoon: items.filter((a) => a.status !== 'expired' && warrantyDays(a) !== null && warrantyDays(a) >= 0 && warrantyDays(a) <= 30).length,
      expired: items.filter((a) => a.status === 'expired' || (warrantyDays(a) !== null && warrantyDays(a) < 0)).length,
    };
  })();
  const clearFilters = () => { setTopFilter('all'); setCategory(''); setGroup(''); setType(''); setStatus(''); setWarrantyExpiring(false); setWarrantyExpired(false); setDepartment(''); setAssignedToId(''); setQ(''); setOffset(0); };
  const hasFilters = !!(category || group || type || status || warrantyExpiring || warrantyExpired || department || assignedToId || q);
  const { names: departmentNames } = useDepartments();
  const users = useApprovedUsers();
  const [msg, setMsg] = useState('');
  const [assignFor, setAssignFor] = useState(null); // asset being assigned/transferred right now
  const [assignTo, setAssignTo] = useState('');

  const changeStatus = async (a, newStatus) => {
    try {
      await api(`/api/assets/${a.id}/status`, { method: 'PATCH', json: { status: newStatus } });
      reload();
    } catch (err) {
      setMsg(err.message);
    }
  };

  const openAssign = (a) => {
    setAssignFor(a);
    setAssignTo(a.assigned_to ? String(a.assigned_to.id) : '');
  };

  const doRevoke = async (a) => {
    if (!window.confirm(`Remove ${a.tag} from ${a.assigned_to?.name}? They will receive an email notification.`)) return;
    try {
      await api(`/api/assets/${a.id}/assign`, { method: 'PATCH', json: { assigned_to_id: null } });
      setMsg(`Asset revoked from ${a.assigned_to.name}`);
      reload();
    } catch (err) {
      setMsg(err.message);
    }
  };
  const doAssign = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/assets/${assignFor.id}/assign`, {
        method: 'PATCH',
        json: { assigned_to_id: assignTo ? Number(assignTo) : null },
      });
      setAssignFor(null);
      reload();
    } catch (err) {
      setMsg(err.message);
    }
  };

  const exportAssets = async () => {
    try {
      downloadBlob(await api('/api/assets/export', { blob: true }), 'assets-export.xlsx');
    } catch (err) {
      setMsg(err.message);
    }
  };

  const removeAsset = async (a) => {
    const covering = a.amc_contracts || [];
    const amcNote = covering.length
      ? `\n\nThis asset is covered by: ${covering.map((c) => `${c.code} (${c.title})`).join(', ')}. Deleting the asset will remove it from that AMC coverage - the contract itself stays, in case it also covers other assets.`
      : '';
    if (!window.confirm(`Delete asset ${a.tag}? This cannot be undone.${amcNote}`)) return;
    try {
      await api(`/api/assets/${a.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setMsg(err.message);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Company Assets</h1>
          <span className="muted">Inventory, assignment and lifecycle - standalone from tickets</span>
        </div>
        <button onClick={() => navigate('/admin/assets/new')}>+ Add Asset</button>
      </div>

      <AssetAmcTabs />

      <div className="grid4 stat-cards">
        {[
          { key: 'all',      label: 'Total assets',      value: stats.total,       color: undefined,   title: 'Show all assets' },
          { key: 'active',   label: 'Active (in use)',   value: stats.active,      color: '#17653f',   title: 'Filter: in use' },
          { key: 'warranty', label: 'Warranty expiring', value: stats.expiringSoon, color: '#8a5800',  title: 'Filter: warranty expiring in 30 days' },
          { key: 'expired',  label: 'Expired',           value: stats.expired,     color: '#a3241c',   title: 'Filter: expired' },
        ].map(({ key, label, value, color, title }) => (
          <div
            key={key}
            className="card stat-card"
            onClick={() => applyTopFilter(topFilter === key ? 'all' : key)}
            title={title}
            style={{
              cursor: 'pointer',
              borderBottom: topFilter === key ? '3px solid var(--primary)' : undefined,
              transition: 'box-shadow 0.15s',
            }}
          >
            <span className="muted small">{label}</span>
            <b className="stat-num" style={{ color }}>{value}</b>
          </div>
        ))}
      </div>

      <ErrorBox error={msg} />

      {assignFor && (
        <form className="card" onSubmit={doAssign} style={{ borderLeft: '4px solid var(--accent)' }}>
          <h2>Assign {assignFor.tag}</h2>
          <div className="field">
            <label>Assign to</label>
            <Select value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
              <option value="">Unassigned (back to spares pool)</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.department})
                </option>
              ))}
            </Select>
          </div>
          <div className="row">
            <button>Save</button>
            <button type="button" className="secondary" onClick={() => setAssignFor(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="card">
        <div className="row spread list-toolbar" style={{ marginBottom: 10 }}>
          <h2>All assets</h2>
          <div className="row list-filters">
            <input placeholder="Search tag, brand, model, serial…" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
            <Select value={category} onChange={(e) => { setTopFilter('all'); setStatus(''); setWarrantyExpiring(false); setWarrantyExpired(false); setCategory(e.target.value); setGroup(''); setOffset(0); }}>
              <option value="">Any category</option>
              <option value="it">IT</option>
              <option value="non_it">Foundry / Non-IT</option>
            </Select>
            <Select value={group} onChange={(e) => { setTopFilter('all'); setStatus(''); setWarrantyExpiring(false); setWarrantyExpired(false); setGroup(e.target.value); setOffset(0); }}>
              <option value="">Any group</option>
              {ASSET_GROUPS.filter((g) => !category || g.category === category).map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
            </Select>
            <Select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}>
              <option value="">Any status</option>
              {Object.entries(STATUS_LABEL).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
            <Select value={department} onChange={(e) => { setDepartment(e.target.value); setOffset(0); }}>
              <option value="">Any department</option>
              {departmentNames.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </Select>
            <Select value={assignedToId} onChange={(e) => { setAssignedToId(e.target.value); setOffset(0); }} style={{ minWidth: 160 }}>
              <option value="">Any user</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </Select>
            {hasFilters && (
              <button type="button" className="secondary" onClick={clearFilters}>
                Clear filters
              </button>
            )}
            <button type="button" className="secondary" onClick={exportAssets}>
              Export
            </button>
          </div>
        </div>
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : data && data.total === 0 ? (
          <div className="empty">No assets yet.</div>
        ) : (
          data && (
            <div className="table-wrap tt-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Tag</th>
                    <th>Type / Brand</th>
                    <th className="hide-tablet">Group</th>
                    <th className="hide-tablet">Serial</th>
                    <th className="hide-tablet">SAP code</th>
                    <th>Assigned to</th>
                    <th className="hide-tablet hide-phone">Department / Location</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((a) => (
                    <tr key={a.id} onClick={() => navigate(`/admin/assets/${a.id}`)} style={{ cursor: 'pointer' }}>
                      <td>
                        <b>{a.tag}</b>
                      </td>
                      <td>
                        <b>{a.type}</b>
                        {a.brand ? ` · ${a.brand}${a.model ? ' ' + a.model : ''}` : ''}
                      </td>
                      <td className="hide-tablet">
                        {(() => { const g = assetGroupLabel(a); return g ? <Badge kind={g.badge}>{g.label}</Badge> : <span className="muted">—</span>; })()}
                      </td>
                      <td className="hide-tablet">{a.serial_number || '-'}</td>
                      <td className="hide-tablet">{a.sap_product_code || '-'}</td>
                      <td>{a.assigned_to ? a.assigned_to.name : <span className="muted">Unassigned</span>}</td>
                      <td className="hide-tablet hide-phone">{[a.department, a.location].filter(Boolean).join(' · ') || '-'}</td>
                      <td onClick={stop}>
                        {isManager ? (
                          <Select value={a.status} onChange={(e) => changeStatus(a, e.target.value)} className="sm" aria-label="Status">
                            {Object.entries(STATUS_LABEL).map(([k, label]) => (
                              <option key={k} value={k}>{label}</option>
                            ))}
                          </Select>
                        ) : (
                          <Badge kind={STATUS_BADGE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                        )}
                      </td>
                      <td onClick={stop}>
                        <RowMenu
                          items={[
                            { label: 'View details', onClick: () => navigate(`/admin/assets/${a.id}`) },
                            { label: 'History', onClick: () => navigate(`/admin/assets/${a.id}/history`) },
                            { divider: true, hidden: !isManager },
                            { label: 'Assign', hidden: !isManager, onClick: () => openAssign(a) },
                            { label: 'Revoke', hidden: !isManager || !a.assigned_to, danger: true, onClick: () => doRevoke(a) },
                            { label: 'Edit', hidden: !isManager, onClick: () => navigate(`/admin/assets/${a.id}/edit`) },
                            { label: 'Delete', danger: true, hidden: !isManager, onClick: () => removeAsset(a) },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                total={data.total}
                limit={limit}
                offset={offset}
                onChange={setOffset}
                onLimitChange={(n) => { setLimit(n); setOffset(0); }}
              />
            </div>
          )
        )}
      </div>
    </div>
  );
}
