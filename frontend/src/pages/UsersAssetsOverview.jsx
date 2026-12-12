import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../api.js';
import { Badge, ErrorBox, Loading, Pagination, downloadBlob, fmtDay, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import AssetAmcTabs from './AssetAmcTabs.jsx';

const STATUS_BADGE = {
  in_use: 'bk-approved', upcoming: 'bk-pending', in_store: 'bk-pending', under_repair: 'bk-repair',
  expired: 'bk-expired', lost: 'bk-cancelled',
};
const STATUS_LABEL = {
  in_use: 'In use', upcoming: 'Upcoming (ordered)', in_store: 'In store (spare)', under_repair: 'Under repair',
  expired: 'Expired', lost: 'Lost',
};
const AMC_BADGE = { active: 'bk-approved', expired: 'bk-expired', cancelled: 'bk-cancelled' };

export default function UsersAssetsOverview() {
  const { data, error, loading } = useFetch(() => api('/api/assets/users-overview'), []);
  const [q, setQ] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [exportError, setExportError] = useState('');

  const exportUsers = async () => {
    try {
      downloadBlob(await api('/api/assets/users-overview/export', { blob: true }), 'users-assets-amc-export.xlsx');
    } catch (err) {
      setExportError(err.message);
    }
  };

  const departments = useMemo(() => {
    const seen = new Set();
    (data || []).forEach((u) => { if (u.department) seen.add(u.department); });
    return [...seen].sort();
  }, [data]);

  const filtered = (data || []).filter((u) => {
    if (deptFilter && u.department !== deptFilter) return false;
    if (userFilter && String(u.id) !== userFilter) return false;
    if (!q.trim()) return true;
    const needle = q.trim().toLowerCase();
    return u.name.toLowerCase().includes(needle) || u.email.toLowerCase().includes(needle) || u.department.toLowerCase().includes(needle);
  });

  // a plain, paginated table - matching the "All users" admin list elsewhere
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(25);
  useEffect(() => setOffset(0), [q, deptFilter, userFilter]);
  const total = filtered.length;
  const shown = filtered.slice(offset, offset + limit);
  useEffect(() => {
    if (offset > 0 && offset >= total) setOffset(Math.max(0, total - limit));
  }, [offset, total, limit]);
  const go = (n) => {
    setOffset(n);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const [panel, setPanel] = useState(null); // { user, tab: 'assets' | 'amc' }
  const [panelError, setPanelError] = useState('');
  const [panelLoading, setPanelLoading] = useState(false);

  const open = async (u, tab) => {
    if (panel?.user.id === u.id) {
      setPanel({ ...panel, tab });
      return;
    }
    setPanel(null);
    setPanelError('');
    setPanelLoading(true);
    try {
      const detail = await api(`/api/assets/users-overview/${u.id}`);
      setPanel({ user: detail, tab });
    } catch (err) {
      setPanelError(err.message || 'Unable to load that user\'s details.');
    } finally {
      setPanelLoading(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Assets &amp; AMC by User</h1>
          <span className="muted">Every user, how many assets are assigned to them, and how many AMC contracts cover those assets. Click Assets or AMC on a row to see the detail.</span>
        </div>
      </div>
      <AssetAmcTabs />
      <div className="card">
        <div className="row spread list-toolbar" style={{ marginBottom: 10 }}>
          <h2>All users</h2>
          <div className="row list-filters">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email, department" />
            <Select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} style={{ minWidth: 160 }}>
              <option value="">Any department</option>
              {departments.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </Select>
            <Select value={userFilter} onChange={(e) => setUserFilter(e.target.value)} style={{ minWidth: 160 }}>
              <option value="">Any user</option>
              {(data || []).map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </Select>
            <button type="button" className="secondary sm" onClick={exportUsers}>
              Export
            </button>
          </div>
        </div>
        <ErrorBox error={error || exportError} />
        {loading && !data ? (
          <Loading />
        ) : total === 0 ? (
          <div className="empty">No users found.</div>
        ) : (
          <>
            <div className="table-wrap tt-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th className="hide-tablet">Email</th>
                    <th>Department</th>
                    <th>Role</th>
                    <th>Assets</th>
                    <th>AMC</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((u) => (
                    <tr key={u.id}>
                      <td><b>{u.name}</b></td>
                      <td className="hide-tablet">{u.email}</td>
                      <td>{u.department}</td>
                      <td>{u.role === 'hod' ? 'HOD' : u.role}</td>
                      <td>
                        <button
                          type="button"
                          className={`linklike${u.asset_count === 0 ? ' muted' : ''}`}
                          onClick={() => u.asset_count > 0 && open(u, 'assets')}
                          disabled={u.asset_count === 0}
                        >
                          {u.asset_count}
                        </button>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`linklike${u.amc_count === 0 ? ' muted' : ''}`}
                          onClick={() => u.amc_count > 0 && open(u, 'amc')}
                          disabled={u.amc_count === 0}
                        >
                          {u.amc_count}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              total={total}
              limit={limit}
              offset={offset}
              onChange={go}
              onLimitChange={(n) => { setLimit(n); setOffset(0); }}
            />
          </>
        )}
      </div>

      <ErrorBox error={panelError} />
      {panelLoading && <Loading />}
      {panel && (
        <div className="card detail-panel" style={{ marginTop: 16 }}>
          <div className="card-head">
            <div>
              <h2>{panel.user.name}</h2>
              <span className="muted">{panel.user.email} · {panel.user.department} · {panel.user.role === 'hod' ? 'HOD' : panel.user.role}</span>
            </div>
            <button className="secondary sm" onClick={() => setPanel(null)}>Close</button>
          </div>
          <div className="tabs sm">
            <button type="button" className={panel.tab === 'assets' ? 'active' : ''} onClick={() => setPanel({ ...panel, tab: 'assets' })}>
              Assets ({panel.user.assets.length})
            </button>
            <button type="button" className={panel.tab === 'amc' ? 'active' : ''} onClick={() => setPanel({ ...panel, tab: 'amc' })}>
              AMC ({panel.user.amc_contracts.length})
            </button>
          </div>

          {panel.tab === 'assets' ? (
            panel.user.assets.length === 0 ? (
              <div className="empty" style={{ marginTop: 14 }}>No assets assigned.</div>
            ) : (
              <div className="table-wrap" style={{ marginTop: 14 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Tag</th>
                      <th>Type / Brand</th>
                      <th className="hide-tablet">Department</th>
                      <th className="hide-tablet">Location</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {panel.user.assets.map((a) => (
                      <tr key={a.id}>
                        <td><b>{a.tag}</b></td>
                        <td><span><b>{a.type}</b>{a.brand ? ` · ${a.brand}${a.model ? ' ' + a.model : ''}` : ''}</span></td>
                        <td className="hide-tablet">{a.department || '-'}</td>
                        <td className="hide-tablet">{a.location || '-'}</td>
                        <td><Badge kind={STATUS_BADGE[a.status]}>{STATUS_LABEL[a.status]}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            panel.user.amc_contracts.length === 0 ? (
              <div className="empty" style={{ marginTop: 14 }}>No AMC contracts cover this user's assets.</div>
            ) : (
              <div className="table-wrap" style={{ marginTop: 14 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Title</th>
                      <th className="hide-tablet">Vendor</th>
                      <th>Status</th>
                      <th>Ends</th>
                    </tr>
                  </thead>
                  <tbody>
                    {panel.user.amc_contracts.map((c) => (
                      <tr key={c.id}>
                        <td><b>{c.code}</b></td>
                        <td>{c.title}</td>
                        <td className="hide-tablet">{c.vendor?.name || '-'}</td>
                        <td>
                          <Badge kind={AMC_BADGE[c.status] || 'bk-pending'}>
                            {c.is_expired ? 'Expired' : c.is_expiring_soon ? 'Expiring soon' : c.status}
                          </Badge>
                        </td>
                        <td>{fmtDay(c.end_date)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
