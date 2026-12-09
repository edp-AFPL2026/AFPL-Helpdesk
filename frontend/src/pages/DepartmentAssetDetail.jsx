import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton.jsx';
import { api } from '../api.js';
import { Badge, Breadcrumb, ErrorBox, Loading, Success, fmtDateTime, fmtDay, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { useAuth } from '../auth.jsx';

const ownerOf = (a) => a.owner_department || a.department;
const sameDept = (a, b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
const inUseDeptOf = (a) => (a.assigned_to ? a.assigned_to_department : a.department);

// A dedicated page for one asset a HOD can see, reached from Department Assets. Read-only except for the
// two department-scoped actions (assign within my own department / return a loaned asset to its owner),
// which mirror exactly what the backend's _can_hod_assign / _can_hod_transfer allow - so these buttons
// never appear only to 403 on submit.
export default function DepartmentAssetDetail() {
  const { user } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: asset, error, loading, reload } = useFetch(() => api(`/api/assets/department/${id}`), [id]);
  const { data: people } = useFetch(() => api('/api/assets/department/people'), []);
  const [tab, setTab] = useState('details');
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [assignTo, setAssignTo] = useState('');

  if (loading && !asset) return <Loading />;
  if (error && !asset) {
    return (
      <div>
        <ErrorBox error={error} />
        <Breadcrumb trail={[['Department Assets', '/department-assets']]} />
      </div>
    );
  }
  if (!asset) return null;

  const owned = sameDept(ownerOf(asset), user.department);
  const inUse = sameDept(inUseDeptOf(asset), user.department);
  const onLoanHere = inUse && !owned;
  const outOnLoan = owned && !inUse;

  const canAssign = user.role === 'admin' || user.is_asset_manager || user.can_assign_assets;
  const canRevoke = user.role === 'admin' || user.is_asset_manager || user.can_revoke_assets;

  const openAssign = () => {
    setAssignTo(asset.assigned_to ? String(asset.assigned_to.id) : '');
    setAssigning(true);
  };

  const doAssign = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/assets/${asset.id}/assign`, {
        method: 'PATCH', json: { assigned_to_id: assignTo ? Number(assignTo) : null },
      });
      await reload();
      setAssigning(false);
      setMsg({ error: '', ok: assignTo ? 'Asset assigned' : 'Asset unassigned' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setBusy(false);
    }
  };

  const doRevoke = async () => {
    if (!window.confirm(`Remove ${asset.tag} from ${asset.assigned_to?.name}? They will receive an email notification.`)) return;
    setBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/assets/${asset.id}/assign`, { method: 'PATCH', json: { assigned_to_id: null } });
      await reload();
      setAssigning(false);
      setMsg({ error: '', ok: `Asset revoked from ${asset.assigned_to?.name}` });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setBusy(false);
    }
  };

  const transferBack = async () => {
    const owner = ownerOf(asset);
    if (!window.confirm(`Send ${asset.tag} back to ${owner}?`)) return;
    setBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/assets/${asset.id}/assign`, { method: 'PATCH', json: { department: owner } });
      await reload();
      setMsg({ error: '', ok: `Returned to ${owner}` });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <Breadcrumb trail={[['Department Assets', '/department-assets']]} />
      <div className="page-head">
        <div>
          <h1>{asset.tag} — {asset.type}</h1>
          <span className="muted">
            {owned ? (
              outOnLoan ? (
                <>Owned by your department · currently in use by <b>{inUseDeptOf(asset) || 'another department'}</b></>
              ) : 'Owned by your department'
            ) : (
              <>
                On loan from <b>{ownerOf(asset)}</b> · <span className="chip">View only</span>
              </>
            )}
          </span>
        </div>
        <BackButton fallback="/department-assets" />
      </div>

      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />

      <div className="card">
        <div className="tabs sm">
          <button type="button" className={tab === 'details' ? 'active' : ''} onClick={() => setTab('details')}>Details</button>
          <button type="button" className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>History</button>
        </div>
        {tab === 'details' ? (
          <>
            <div className="grid3" style={{ marginTop: 14 }}>
              <div className="field"><label>Owner department</label><div>{ownerOf(asset)}</div></div>
              <div className="field"><label>Assigned department</label><div>{asset.department || '—'}</div></div>
              <div className="field"><label>Assigned to</label><div>{asset.assigned_to ? asset.assigned_to.name : <span className="muted">Unassigned</span>}</div></div>
              <div className="field"><label>Assigned date</label><div>{asset.assigned_date ? fmtDay(asset.assigned_date) : '—'}</div></div>
              {[['Brand', asset.brand], ['Model', asset.model], ['Serial number', asset.serial_number],
                ['SAP product code', asset.sap_product_code], ['Location', asset.location],
                ['Purchase date', fmtDay(asset.purchase_date)], ['Warranty end', fmtDay(asset.warranty_end)],
                ['Specifications', asset.specs], ['OS', asset.os_name], ['Notes', asset.notes]]
                .map(([label, value]) => <div className="field" key={label}><label>{label}</label><div>{value || '—'}</div></div>)}
            </div>

            <div className="row" style={{ marginTop: 16 }}>
              {(owned || onLoanHere) && canAssign && (
                <button className="secondary" onClick={openAssign} disabled={busy}>
                  {asset.assigned_to ? 'Reassign within my department' : 'Assign within my department'}
                </button>
              )}
              {(owned || onLoanHere) && asset.assigned_to && canRevoke && (
                <button className="secondary" style={{ color: 'var(--accent)' }} onClick={doRevoke} disabled={busy}>
                  Revoke from {asset.assigned_to.name}
                </button>
              )}
              {onLoanHere && canAssign && (
                <button className="secondary" onClick={transferBack} disabled={busy}>
                  Return / transfer back to {ownerOf(asset)}
                </button>
              )}
            </div>

            {assigning && (
              <form className="card" onSubmit={doAssign} style={{ marginTop: 12, borderLeft: '4px solid var(--accent)' }}>
                <div className="field">
                  <label>Assign to (someone in your own department)</label>
                  <Select value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
                    <option value="">Unassigned</option>
                    {(people || []).map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </Select>
                </div>
                <div className="row">
                  <button disabled={busy}>Save</button>
                  <button type="button" className="secondary" onClick={() => setAssigning(false)}>Cancel</button>
                </div>
              </form>
            )}

            <h3 style={{ marginTop: 16 }}>AMC coverage</h3>
            {(asset.amc_contracts || []).length ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                {asset.amc_contracts.map((c) => {
                  const kind = c.is_expired ? 'bk-rejected' : c.is_expiring_soon ? 'bk-pending' : 'bk-approved';
                  const statusLabel = c.is_expired ? 'Expired' : c.is_expiring_soon ? 'Expiring soon' : 'Active';
                  return (
                    <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', background: 'var(--bg)', borderRadius: 7, border: '1px solid var(--border)' }}>
                      <div style={{ flex: 1 }}>
                        <Link to={`/department-assets/amc/${c.id}`} style={{ fontWeight: 600 }}>{c.code}</Link>
                        <span className="muted"> — {c.title}</span>
                        {c.contract_type && <span className="chip" style={{ marginLeft: 6 }}>{c.contract_type}</span>}
                        <div className="muted small" style={{ marginTop: 2 }}>Ends {fmtDay(c.end_date)}</div>
                      </div>
                      <Badge kind={kind}>{statusLabel}</Badge>
                    </div>
                  );
                })}
              </div>
            ) : <div className="muted">No AMC coverage linked to this asset.</div>}
          </>
        ) : (
          <div style={{ marginTop: 14 }}>
            <h3>Transfer &amp; asset activity</h3>
            {(asset.history || []).length === 0 ? <div className="empty">No history recorded.</div> : (
              <ul className="timeline">
                {asset.history.map((h) => (
                  <li key={h.id}><span>{h.event}</span><span className="muted small">{h.by_user_name} · {fmtDateTime(h.created_at)}</span></li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
