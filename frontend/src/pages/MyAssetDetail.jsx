import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import BackButton from '../components/BackButton.jsx';
import { api } from '../api.js';
import { Badge, Breadcrumb, ErrorBox, Loading, Success, fmtAge, fmtDateTime, fmtDay, useFetch } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';

const ASSET_STATUS = {
  in_use: ['In use', 'bk-approved'], upcoming: ['Upcoming', 'bk-pending'], in_store: ['In store', 'bk-pending'],
  under_repair: ['Under repair', 'bk-repair'], expired: ['Expired', 'bk-expired'], lost: ['Lost', 'bk-cancelled'],
};

function warrantyStatus(a) {
  if (!a.warranty_end) return null;
  const days = Math.ceil((new Date(a.warranty_end) - new Date()) / 86400000);
  if (days < 0) return ['Warranty expired', 'bk-rejected'];
  if (days <= 30) return ['Warranty expiring soon', 'bk-pending'];
  return ['Under warranty', 'bk-approved'];
}

// A dedicated page for one of MY OWN assigned assets - every role (user, support, HOD, admin) can always
// reach the full detail of an asset assigned to them, with no permission gate. Read-only: a normal user
// doesn't edit asset records, only report issues or request a return/replacement.
export default function MyAssetDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const canHistory = user?.role === 'admin' || user?.is_asset_manager || !!user?.can_view_asset_history;
  const canRepairs = user?.role === 'admin' || user?.is_asset_manager || !!user?.can_view_asset_repairs;
  const { data: asset, error, loading, reload } = useFetch(() => api(`/api/assets/mine/${id}`), [id]);
  const [tab, setTab] = useState(params.get('tab') === 'history' ? 'history' : 'details');
  const [repairMsg, setRepairMsg] = useState({ error: '', ok: '' });
  const REPAIR_EMPTY = { repair_type: 'repair', date: '', description: '', done_by: '', cost: '', status: 'completed', next_due: '', notes: '' };
  const [showRepairForm, setShowRepairForm] = useState(false);
  const [repairForm, setRepairForm] = useState(REPAIR_EMPTY);
  const [repairBusy, setRepairBusy] = useState(false);
  const [editingRepair, setEditingRepair] = useState(null);
  const [editRepairForm, setEditRepairForm] = useState(REPAIR_EMPTY);

  if (loading && !asset) return <Loading />;
  if (error && !asset) {
    return (
      <div>
        <ErrorBox error={error} />
        <Breadcrumb trail={[['My Assets', '/my-assets']]} />
      </div>
    );
  }
  if (!asset) return null;

  const [label, kind] = ASSET_STATUS[asset.status] || [asset.status, 'bk-pending'];
  const warranty = warrantyStatus(asset);

  const submitRepair = async (e) => {
    e.preventDefault();
    setRepairBusy(true);
    setRepairMsg({ error: '', ok: '' });
    try {
      const payload = { ...repairForm, cost: repairForm.cost !== '' ? Number(repairForm.cost) : null, next_due: repairForm.next_due || null };
      await api(`/api/assets/${id}/repairs`, { method: 'POST', json: payload });
      setRepairForm(REPAIR_EMPTY);
      setShowRepairForm(false);
      await reload();
      setRepairMsg({ error: '', ok: 'Entry logged.' });
    } catch (err) {
      setRepairMsg({ error: err.message, ok: '' });
    } finally {
      setRepairBusy(false);
    }
  };

  const saveRepairEdit = async (e) => {
    e.preventDefault();
    setRepairBusy(true);
    setRepairMsg({ error: '', ok: '' });
    try {
      const payload = { ...editRepairForm, cost: editRepairForm.cost !== '' ? Number(editRepairForm.cost) : null, next_due: editRepairForm.next_due || null };
      await api(`/api/assets/${id}/repairs/${editingRepair}`, { method: 'PATCH', json: payload });
      setEditingRepair(null);
      await reload();
      setRepairMsg({ error: '', ok: 'Entry updated.' });
    } catch (err) {
      setRepairMsg({ error: err.message, ok: '' });
    } finally {
      setRepairBusy(false);
    }
  };

  const openEditRepair = (r) => {
    setEditRepairForm({ repair_type: r.repair_type, date: r.date || '', description: r.description || '', done_by: r.done_by || '', cost: r.cost != null ? String(r.cost) : '', status: r.status, next_due: r.next_due || '', notes: r.notes || '' });
    setEditingRepair(r.id);
  };

  const reportIssue = () => navigate(
    `/tickets/new?${new URLSearchParams({
      title: `Issue with ${asset.tag}`,
      description: `Reporting an issue with my assigned asset: ${asset.tag} (${asset.type}${asset.brand ? ` · ${asset.brand}` : ''}${asset.model ? ` ${asset.model}` : ''}).\n\nDescribe the problem:\n`,
    })}`,
  );
  const requestReturn = () => navigate(
    `/tickets/new?${new URLSearchParams({
      title: `Return / replacement request: ${asset.tag}`,
      description: `Requesting a return or replacement for my assigned asset: ${asset.tag} (${asset.type}${asset.brand ? ` · ${asset.brand}` : ''}${asset.model ? ` ${asset.model}` : ''}).\n\nReason:\n`,
    })}`,
  );

  return (
    <div>
      <Breadcrumb trail={[['My Assets', '/my-assets']]} />
      <div className="page-head">
        <div>
          <h1>{asset.tag} — {asset.type}</h1>
          <span className="muted">Full details of your assigned asset</span>
        </div>
        <BackButton fallback="/my-assets" />
      </div>

      <ErrorBox error={repairMsg.error} />
      <Success message={repairMsg.ok} />

      <div className="card">
        <div className="tabs sm">
          <button type="button" className={tab === 'details' ? 'active' : ''} onClick={() => setTab('details')}>Details</button>
          {canRepairs && (
            <button type="button" className={tab === 'repairs' ? 'active' : ''} onClick={() => setTab('repairs')}>
              Repair &amp; Maintenance {(asset.repairs || []).length > 0 && <span className="chip" style={{ marginLeft: 4 }}>{(asset.repairs || []).length}</span>}
            </button>
          )}
          {canHistory && (
            <button type="button" className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>History</button>
          )}
        </div>
        {tab === 'details' ? (
          <>
            <div className="grid3" style={{ marginTop: 14 }}>
              <div className="field"><label>Status</label><div><Badge kind={kind}>{label}</Badge></div></div>
              <div className="field"><label>Assigned date</label><div>{fmtDay(asset.assigned_date)}</div></div>
              {[['Brand', asset.brand], ['Model', asset.model], ['Serial number', asset.serial_number],
                ['SAP product code', asset.sap_product_code], ['Department', asset.department], ['Location', asset.location],
                ['Purchase date', asset.purchase_date ? fmtDay(asset.purchase_date) : null],
                ['Age of asset', asset.purchase_date ? fmtAge(asset.purchase_date) : null],
                ['Specifications', asset.specs], ['Notes', asset.notes]]
                .map(([lbl, value]) => <div className="field" key={lbl}><label>{lbl}</label><div>{value || '—'}</div></div>)}
            </div>

            <div className="row" style={{ marginTop: 16 }}>
              <button className="secondary" onClick={reportIssue}>Report an issue</button>
              <button className="secondary" onClick={requestReturn}>Request return / replacement</button>
            </div>

            <h3 style={{ marginTop: 16 }}>Linked Licenses</h3>
            {(asset.licenses || []).length === 0
              ? <div className="muted">No licenses assigned to this asset.</div>
              : (asset.licenses || []).map((l) => (
                <div key={l.license_id} style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                  <b>{l.license_code}</b> — {l.license_name}
                  {l.publisher ? <span className="muted"> · {l.publisher}</span> : ''}
                  <span className="chip" style={{ marginLeft: 6, textTransform: 'capitalize' }}>{l.license_type}</span>
                  <div className="muted small">Assigned {fmtDay(l.assigned_at)}</div>
                </div>
              ))
            }

            <h3 style={{ marginTop: 16 }}>AMC coverage</h3>
            {(asset.amc_contracts || []).length ? asset.amc_contracts.map((c) => (
              <div key={c.id}>{c.code} — {c.title} · {fmtDay(c.end_date)}</div>
            )) : <div className="muted">No AMC coverage linked to this asset.</div>}
          </>
        ) : tab === 'repairs' && canRepairs ? (
          <div style={{ marginTop: 14 }}>
            <div className="row spread" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Repair &amp; Maintenance Log</h3>
              {!showRepairForm && (
                <button onClick={() => { setRepairForm(REPAIR_EMPTY); setShowRepairForm(true); }}>+ Log Entry</button>
              )}
            </div>

            {showRepairForm && (
              <form onSubmit={submitRepair} style={{ background: 'var(--surface2)', borderRadius: 8, padding: 16, marginBottom: 16 }}>
                <div className="grid2">
                  <div className="field">
                    <label>Type *</label>
                    <select value={repairForm.repair_type} onChange={(e) => setRepairForm((f) => ({ ...f, repair_type: e.target.value }))} required>
                      <option value="repair">Repair</option>
                      <option value="maintenance">Maintenance</option>
                      <option value="inspection">Inspection</option>
                      <option value="upgrade">Upgrade</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Date *</label>
                    <input type="date" value={repairForm.date} onChange={(e) => setRepairForm((f) => ({ ...f, date: e.target.value }))} required />
                  </div>
                  <div className="field">
                    <label>Done by</label>
                    <input type="text" placeholder="Person or vendor name" value={repairForm.done_by} onChange={(e) => setRepairForm((f) => ({ ...f, done_by: e.target.value }))} />
                  </div>
                  <div className="field">
                    <label>Cost (₹)</label>
                    <input type="number" min="0" step="0.01" placeholder="0.00" value={repairForm.cost} onChange={(e) => setRepairForm((f) => ({ ...f, cost: e.target.value }))} />
                  </div>
                  <div className="field">
                    <label>Status *</label>
                    <select value={repairForm.status} onChange={(e) => setRepairForm((f) => ({ ...f, status: e.target.value }))} required>
                      <option value="planned">Planned</option>
                      <option value="in_progress">In Progress</option>
                      <option value="completed">Completed</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Next due date</label>
                    <input type="date" value={repairForm.next_due} onChange={(e) => setRepairForm((f) => ({ ...f, next_due: e.target.value }))} />
                  </div>
                </div>
                <div className="field">
                  <label>Description *</label>
                  <textarea rows={2} placeholder="What was done / what needs to be done?" value={repairForm.description} onChange={(e) => setRepairForm((f) => ({ ...f, description: e.target.value }))} required style={{ width: '100%' }} />
                </div>
                <div className="field">
                  <label>Notes</label>
                  <textarea rows={2} placeholder="Any additional notes…" value={repairForm.notes} onChange={(e) => setRepairForm((f) => ({ ...f, notes: e.target.value }))} style={{ width: '100%' }} />
                </div>
                <div className="row">
                  <button disabled={repairBusy}>Save Entry</button>
                  <button type="button" className="secondary" onClick={() => setShowRepairForm(false)}>Cancel</button>
                </div>
              </form>
            )}

            {(asset.repairs || []).length === 0 ? (
              <div className="empty">No repair or maintenance entries yet.</div>
            ) : (
              <ul className="timeline">
                {(asset.repairs || []).map((r) => (
                  editingRepair === r.id ? (
                    <li key={r.id} style={{ display: 'block' }}>
                      <form onSubmit={saveRepairEdit}>
                        <div className="grid2">
                          <div className="field">
                            <label>Type</label>
                            <select value={editRepairForm.repair_type} onChange={(e) => setEditRepairForm((f) => ({ ...f, repair_type: e.target.value }))}>
                              <option value="repair">Repair</option>
                              <option value="maintenance">Maintenance</option>
                              <option value="inspection">Inspection</option>
                              <option value="upgrade">Upgrade</option>
                            </select>
                          </div>
                          <div className="field">
                            <label>Date</label>
                            <input type="date" value={editRepairForm.date} onChange={(e) => setEditRepairForm((f) => ({ ...f, date: e.target.value }))} required />
                          </div>
                          <div className="field">
                            <label>Done by</label>
                            <input type="text" value={editRepairForm.done_by} onChange={(e) => setEditRepairForm((f) => ({ ...f, done_by: e.target.value }))} />
                          </div>
                          <div className="field">
                            <label>Cost (₹)</label>
                            <input type="number" min="0" step="0.01" value={editRepairForm.cost} onChange={(e) => setEditRepairForm((f) => ({ ...f, cost: e.target.value }))} />
                          </div>
                          <div className="field">
                            <label>Status</label>
                            <select value={editRepairForm.status} onChange={(e) => setEditRepairForm((f) => ({ ...f, status: e.target.value }))}>
                              <option value="planned">Planned</option>
                              <option value="in_progress">In Progress</option>
                              <option value="completed">Completed</option>
                            </select>
                          </div>
                          <div className="field">
                            <label>Next due</label>
                            <input type="date" value={editRepairForm.next_due} onChange={(e) => setEditRepairForm((f) => ({ ...f, next_due: e.target.value }))} />
                          </div>
                        </div>
                        <div className="field">
                          <label>Description</label>
                          <textarea rows={2} value={editRepairForm.description} onChange={(e) => setEditRepairForm((f) => ({ ...f, description: e.target.value }))} required style={{ width: '100%' }} />
                        </div>
                        <div className="field">
                          <label>Notes</label>
                          <textarea rows={2} value={editRepairForm.notes} onChange={(e) => setEditRepairForm((f) => ({ ...f, notes: e.target.value }))} style={{ width: '100%' }} />
                        </div>
                        <div className="row">
                          <button disabled={repairBusy}>Update</button>
                          <button type="button" className="secondary" onClick={() => setEditingRepair(null)}>Cancel</button>
                        </div>
                      </form>
                    </li>
                  ) : (
                    <li key={r.id}>
                      <div style={{ flex: 1 }}>
                        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <span className={`badge ${r.repair_type === 'repair' ? 'bk-repair' : r.repair_type === 'maintenance' ? 'bk-pending' : r.repair_type === 'upgrade' ? 'bk-approved' : 'bk-cancelled'}`} style={{ textTransform: 'capitalize' }}>{r.repair_type}</span>
                          <b>{fmtDay(r.date)}</b>
                          {r.status !== 'completed' && (
                            <span className={`badge ${r.status === 'planned' ? 'bk-pending' : 'bk-repair'}`} style={{ textTransform: 'capitalize' }}>{r.status.replace('_', ' ')}</span>
                          )}
                          {r.done_by && <span className="muted small">by {r.done_by}</span>}
                          {r.cost != null && <span className="chip">₹{r.cost.toLocaleString()}</span>}
                        </div>
                        <div style={{ marginTop: 4 }}>{r.description}</div>
                        {r.notes && <div className="muted small" style={{ marginTop: 2 }}>{r.notes}</div>}
                        {r.next_due && <div className="muted small" style={{ marginTop: 2 }}>Next due: {fmtDay(r.next_due)}</div>}
                        <div className="muted small" style={{ marginTop: 4 }}>Logged by {r.created_by_name} · {fmtDateTime(r.created_at)}</div>
                      </div>
                      <button type="button" className="secondary sm" style={{ alignSelf: 'flex-start' }} onClick={() => openEditRepair(r)}>Edit</button>
                    </li>
                  )
                ))}
              </ul>
            )}
          </div>
        ) : tab === 'history' && canHistory ? (
          <div style={{ marginTop: 14 }}>
            <h3>Assignment history</h3>
            {(() => {
              const entries = (asset.history || []).filter((h) => !/ logged:/i.test(h.event));
              return entries.length === 0 ? <div className="empty">No assignment history recorded.</div> : (
                <ul className="timeline">
                  {entries.map((h) => (
                    <li key={h.id}><span>{h.event}</span><span className="muted small">{h.by_user_name} · {fmtDateTime(h.created_at)}</span></li>
                  ))}
                </ul>
              );
            })()}
          </div>
        ) : null}
      </div>
    </div>
  );
}
