import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AssetAmcTabs from './AssetAmcTabs.jsx';
import { api, qs } from '../api.js';
import { Badge, ErrorBox, Loading, downloadBlob, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import RowMenu from '../components/RowMenu.jsx';
import { useAuth } from '../auth.jsx';

const STATUS_BADGE = { active: 'bk-approved', inactive: 'bk-cancelled', blacklisted: 'bk-rejected' };

export default function AdminVendors() {
  const { user } = useAuth();
  const isManager = user?.role === 'admin' || user?.is_asset_manager;
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [exportError, setExportError] = useState('');
  const { data, error, loading } = useFetch(() => api('/api/vendors' + qs({ status, q })), [status, q]);
  const hasFilters = !!(status || q);
  const clearFilters = () => { setStatus(''); setQ(''); };

  // VendorDetail/VendorForm are separate lazy-loaded chunks (see App.jsx); every "More" menu action on
  // this page (View details / History / Edit) heads straight to one of them. Without this, the first
  // click after landing here pays a visible network round-trip to fetch that chunk before it can render
  // - this warms both in the background the moment the list is up, so the click itself feels instant.
  useEffect(() => {
    import('./VendorDetail.jsx');
    import('./VendorForm.jsx');
  }, []);

  const exportVendors = async () => {
    try {
      downloadBlob(await api('/api/vendors/export', { blob: true }), 'vendors-export.xlsx');
    } catch (err) {
      setExportError(err.message);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Vendors</h1>
          <span className="muted">Suppliers and AMC service providers</span>
        </div>
        <button onClick={() => navigate('/admin/vendors/new')}>+ Add Vendor</button>
      </div>
      <AssetAmcTabs />
      <div className="card">
        <div className="row spread list-toolbar" style={{ marginBottom: 10 }}>
          <h2>All vendors</h2>
          <div className="row list-filters">
            <input placeholder="Search name or SAP code…" value={q} onChange={(e) => setQ(e.target.value)} />
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Any status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="blacklisted">Blacklisted</option>
            </Select>
            <button type="button" className="secondary sm" onClick={exportVendors}>
              Export
            </button>
          </div>
        </div>
        <ErrorBox error={error || exportError} />
        {loading && !data ? (
          <Loading />
        ) : data && data.length === 0 ? (
          <div className="empty">{hasFilters ? 'No vendors match these filters.' : 'No vendors yet.'}</div>
        ) : (
          data && (
            <div className="vendor-cards">
              {data.map((v) => (
                <div
                  key={v.id}
                  className="card vendor-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/admin/vendors/${v.id}`)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && navigate(`/admin/vendors/${v.id}`)}
                >
                  <div className="row spread" style={{ alignItems: 'flex-start' }}>
                    <div>
                      <div className="muted small">{v.code}{v.sap_code ? ` · ${v.sap_code}` : ''}</div>
                      <h3 style={{ margin: '2px 0 4px' }}>{v.name}</h3>
                      <Badge kind={STATUS_BADGE[v.status]}>{v.status}</Badge>
                    </div>
                    <div onClick={(e) => e.stopPropagation()}>
                      <RowMenu
                        items={[
                          { label: 'View details', onClick: () => navigate(`/admin/vendors/${v.id}`) },
                          { label: 'History', onClick: () => navigate(`/admin/vendors/${v.id}#history`) },
                          { divider: true, hidden: !isManager },
                          { label: 'Edit', hidden: !isManager, onClick: () => navigate(`/admin/vendors/${v.id}/edit`) },
                        ]}
                      />
                    </div>
                  </div>

                  <div className="vendor-card-body">
                    <div className="field">
                      <label>Contact</label>
                      <div>{v.contact_name || <span className="muted">Not recorded</span>}</div>
                    </div>
                    <div className="field">
                      <label>Phone</label>
                      <div>{v.phone || <span className="muted">—</span>}</div>
                    </div>
                    <div className="field">
                      <label>Email</label>
                      <div>{v.email || <span className="muted">—</span>}</div>
                    </div>
                    {v.services.length > 0 && (
                      <div className="field">
                        <label>Services</label>
                        <div>{v.services.join(', ')}</div>
                      </div>
                    )}
                  </div>

                  <div className="row vendor-card-stats">
                    <div className="vendor-stat">
                      <b>{v.linked_asset_count}</b>
                      <span className="muted small">Linked asset{v.linked_asset_count === 1 ? '' : 's'}</span>
                    </div>
                    <div className="vendor-stat">
                      <b>{v.active_amc_count}</b>
                      <span className="muted small">Active AMC{v.active_amc_count === 1 ? '' : 's'}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </div>
    </div>
  );
}
