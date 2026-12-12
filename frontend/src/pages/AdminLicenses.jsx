import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { Badge, ErrorBox, Loading, Pagination, downloadBlob, useFetch } from '../components/ui.jsx';
import RowMenu from '../components/RowMenu.jsx';
import Select from '../components/Select.jsx';
import AssetAmcTabs from './AssetAmcTabs.jsx';
import { useAuth } from '../auth.jsx';

const SCOPE_LABEL = { per_user: 'Per user', per_device: 'Per device', concurrent: 'Concurrent' };
const TYPE_LABEL = { perpetual: 'Perpetual', subscription: 'Subscription', volume: 'Volume' };

function statusBadge(lic) {
  if (lic.is_expired) return { kind: 'bk-rejected', label: 'Expired' };
  if (lic.is_expiring_soon) return { kind: 'bk-pending', label: `Expiring in ${lic.days_to_expiry}d` };
  if (lic.status === 'cancelled') return { kind: 'bk-cancelled', label: 'Cancelled' };
  return { kind: 'bk-approved', label: 'Active' };
}

function UsageBar({ assigned, total }) {
  const pct = total > 0 ? Math.min(100, Math.round((assigned / total) * 100)) : 0;
  const color = pct >= 90 ? 'var(--danger, #c0392b)' : pct >= 70 ? 'var(--warning, #e67e22)' : 'var(--accent)';
  return (
    <div title={`${assigned} / ${total} seats used (${pct}%)`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <div style={{ flex: 1, height: 6, borderRadius: 4, background: 'var(--border)', minWidth: 60 }}>
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 4, background: color, transition: 'width .3s' }} />
      </div>
      <span className="small muted" style={{ whiteSpace: 'nowrap' }}>{assigned}/{total}</span>
    </div>
  );
}

const stop = (e) => e.stopPropagation();

export default function AdminLicenses() {
  const { user } = useAuth();
  const isManager = user?.role === 'admin' || user?.is_asset_manager;
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const [expiryFilter, setExpiryFilter] = useState(sp.get('expiry_filter') || '');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(10);
  const [msg, setMsg] = useState('');

  const exportCSV = async () => {
    try {
      downloadBlob(await api('/api/licenses/export/csv', { blob: true }), `licenses-export-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (err) {
      setMsg(err.message);
    }
  };

  const { data, error, loading, reload } = useFetch(
    () => api('/api/licenses' + qs({ expiry_filter: expiryFilter || undefined, q, limit, offset })),
    [expiryFilter, q, limit, offset],
  );

  const removeLicense = async (lic) => {
    if (!window.confirm(`Delete ${lic.code} — ${lic.name}? This cannot be undone.`)) return;
    try {
      await api(`/api/licenses/${lic.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setMsg(err.message);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>License Management</h1>
          <span className="muted">Software license pools — seats owned, assigned and available</span>
        </div>
        <div className="row">
          <Link to="/admin/licenses/dashboard" className="btn secondary">📊 Dashboard</Link>
          {isManager && (
            <button onClick={() => navigate('/admin/licenses/new')}>+ Add License</button>
          )}
        </div>
      </div>

      <AssetAmcTabs />

      <ErrorBox error={msg} />

      <div className="card">
        <div className="row spread list-toolbar" style={{ marginBottom: 10 }}>
          <h2>All licenses</h2>
          <div className="row list-filters">
            <input
              placeholder="Search name, publisher, SAP code…"
              value={q}
              onChange={(e) => { setQ(e.target.value); setOffset(0); }}
            />
            <Select value={expiryFilter} onChange={(e) => { setExpiryFilter(e.target.value); setOffset(0); }} style={{ minWidth: 180 }}>
              <option value="">Any status</option>
              <option value="active">Active</option>
              <option value="expiring_soon">Expiring Soon (≤30 days)</option>
              <option value="expired">Expired</option>
            </Select>
            <button type="button" className="secondary sm" onClick={exportCSV}>Export</button>
          </div>
        </div>

        <ErrorBox error={error} />

        {loading && !data ? (
          <Loading />
        ) : data && data.total === 0 ? (
          <div className="empty">No licenses match. {isManager && <span>Use "+ Add License" to create one.</span>}</div>
        ) : (
          data && (
            <div className="table-wrap tt-scroll" style={limit >= 25 ? { maxHeight: 480, overflowY: 'auto' } : {}}>
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Product</th>
                    <th className="hide-tablet">Publisher</th>
                    <th className="hide-tablet">Type / Scope</th>
                    <th>Seats usage</th>
                    <th className="hide-phone">Expiry</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((lic) => {
                    const b = statusBadge(lic);
                    return (
                      <tr key={lic.id} onClick={() => navigate(`/admin/licenses/${lic.id}`)} style={{ cursor: 'pointer' }}>
                        <td><b>{lic.code}</b></td>
                        <td>
                          <b>{lic.name}</b>
                          {lic.version && <div className="muted small">v{lic.version}</div>}
                        </td>
                        <td className="hide-tablet">{lic.publisher}</td>
                        <td className="hide-tablet">
                          <div>{TYPE_LABEL[lic.license_type] || lic.license_type}</div>
                          <div className="muted small">{SCOPE_LABEL[lic.scope] || lic.scope}</div>
                        </td>
                        <td style={{ minWidth: 120 }}>
                          <UsageBar assigned={lic.assigned_seats} total={lic.total_seats} />
                        </td>
                        <td className="hide-phone">
                          {lic.expiry_date
                            ? <span style={{ color: lic.is_expired ? 'var(--danger, #c0392b)' : lic.is_expiring_soon ? 'var(--warning, #e67e22)' : undefined }}>
                                {new Date(lic.expiry_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                              </span>
                            : <span className="muted">Perpetual</span>}
                        </td>
                        <td><Badge kind={b.kind}>{b.label}</Badge></td>
                        <td onClick={stop}>
                          <RowMenu
                            items={[
                              { label: 'View details', onClick: () => navigate(`/admin/licenses/${lic.id}`) },
                              { label: 'History', onClick: () => navigate(`/admin/licenses/${lic.id}/history`) },
                              { divider: true, hidden: !isManager },
                              { label: 'Edit', hidden: !isManager, onClick: () => navigate(`/admin/licenses/${lic.id}/edit`) },
                              { label: '🔄 Renew', hidden: !isManager || !lic.is_expired, onClick: () => navigate(`/admin/licenses/${lic.id}`) },
                              { label: 'Delete', danger: true, hidden: !isManager, onClick: () => removeLicense(lic) },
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
