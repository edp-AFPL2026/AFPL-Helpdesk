import { useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { api, qs } from '../api.js';
import { Badge, ErrorBox, Loading, Pagination, downloadBlob, fmtDay, useDepartments, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import RowMenu from '../components/RowMenu.jsx';
import AssetAmcTabs from './AssetAmcTabs.jsx';
import { useAuth } from '../auth.jsx';

function statusBadge(c) {
  if (c.is_expired) return { kind: 'bk-rejected', label: 'Expired' };
  if (c.is_expiring_soon) return { kind: 'bk-pending', label: `Expiring in ${c.days_to_expiry}d` };
  if (c.status === 'renewed') return { kind: 'bk-cancelled', label: 'Renewed' };
  if (c.status === 'cancelled') return { kind: 'bk-cancelled', label: 'Cancelled' };
  return { kind: 'bk-approved', label: 'Active' };
}

/** Stops a click on an action button inside a clickable table row from also navigating the row. */
const stop = (e) => e.stopPropagation();

export default function AdminAMC() {
  const { user } = useAuth();
  // Full edit/delete/renew stays admin / asset-manager only; someone granted only "Create AMC contracts"
  // can add new contracts but not touch existing ones.
  const isManager = user?.role === 'admin' || user?.is_asset_manager;
  // Clicking the "expiring soon" stat on the dashboard lands here pre-filtered.
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const [expiringSoon, setExpiringSoon] = useState(sp.get('expiring_soon') === 'true');
  const [department, setDepartment] = useState('');
  const [assignedToId, setAssignedToId] = useState('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(10);
  const { names: departmentNames } = useDepartments();
  const { data: usersData } = useFetch(() => api('/api/admin/users' + qs({ status: 'approved', limit: 500 })), []);
  const users = usersData || [];
  const { data, error, loading, reload } = useFetch(
    () => api('/api/amc' + qs({ expiring_soon: expiringSoon, department: department || undefined, assigned_to_id: assignedToId || undefined, q, limit, offset })),
    [expiringSoon, department, assignedToId, q, limit, offset]
  );
  const [msg, setMsg] = useState('');

  const exportContracts = async () => {
    try {
      downloadBlob(await api('/api/amc/export', { blob: true }), 'amc-export.xlsx');
    } catch (err) {
      setMsg(err.message);
    }
  };

  const removeContract = async (c) => {
    if (!window.confirm(`Delete AMC ${c.code}? Its visits, history and attachments will also be removed.`)) return;
    try {
      await api(`/api/amc/${c.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setMsg(err.message);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>AMC Contracts</h1>
          <span className="muted">Annual maintenance contracts with vendors - products covered, bills and service visits</span>
        </div>
        <div className="row">
          <Link className="secondary sm btn" to="/admin/vendors">Manage Vendors</Link>
          <button onClick={() => navigate('/admin/amc/new')}>+ Add AMC</button>
        </div>
      </div>

      <AssetAmcTabs />

      <ErrorBox error={msg} />

      <div className="card">
        <div className="row spread list-toolbar" style={{ marginBottom: 10 }}>
          <h2>All contracts</h2>
          <div className="row list-filters">
            <input placeholder="Search vendor name or SAP code…" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
            <Select value={department} onChange={(e) => { setDepartment(e.target.value); setOffset(0); }} style={{ minWidth: 160 }}>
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
            <label className="row" style={{ gap: 6, whiteSpace: 'nowrap' }}>
              <input type="checkbox" checked={expiringSoon} onChange={(e) => { setExpiringSoon(e.target.checked); setOffset(0); }} />
              Expiring soon
            </label>
            <button type="button" className="secondary sm" onClick={exportContracts}>
              Export
            </button>
          </div>
        </div>
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : data && data.total === 0 ? (
          <div className="empty">No contracts match.</div>
        ) : (
          data && (
            <div className="table-wrap tt-scroll" style={limit >= 25 ? { maxHeight: 480, overflowY: 'auto' } : {}}>
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Vendor</th>
                    <th className="hide-tablet">SAP code</th>
                    <th className="hide-tablet hide-phone">Contract type</th>
                    <th className="hide-tablet">Products</th>
                    <th>Period</th>
                    <th>Annual cost</th>
                    <th className="hide-tablet hide-phone">Reminder days</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((c) => {
                    const b = statusBadge(c);
                    return (
                      <tr key={c.id} onClick={() => navigate(`/admin/amc/${c.id}`)} style={{ cursor: 'pointer' }}>
                        <td><b>{c.code}</b></td>
                        <td>
                          <b>{c.vendor.name}</b>
                          {c.vendor.sap_code && <div className="muted small">SAP: {c.vendor.sap_code}</div>}
                        </td>
                        <td className="hide-tablet">{c.sap_code || '-'}</td>
                        <td className="hide-tablet hide-phone">{c.contract_type || '-'}</td>
                        <td className="hide-tablet">{c.assets.length > 0 ? `${c.assets.length} asset(s)` : '-'}</td>
                        <td>
                          {fmtDay(c.start_date)} - {fmtDay(c.end_date)}
                        </td>
                        <td>{c.annual_cost != null ? `₹${c.annual_cost.toLocaleString()}` : '-'}</td>
                        <td className="hide-tablet hide-phone">{c.reminder_days || '-'}</td>
                        <td>
                          <Badge kind={b.kind}>{b.label}</Badge>
                        </td>
                        <td onClick={stop}>
                          <RowMenu
                            items={[
                              { label: 'View details', onClick: () => navigate(`/admin/amc/${c.id}`) },
                              { label: 'History', onClick: () => navigate(`/admin/amc/${c.id}/history`) },
                              { divider: true, hidden: !isManager },
                              { label: 'Edit', hidden: !isManager || c.status !== 'active', onClick: () => navigate(`/admin/amc/${c.id}/edit`) },
                              { label: 'Delete', danger: true, hidden: !isManager, onClick: () => removeContract(c) },
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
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
