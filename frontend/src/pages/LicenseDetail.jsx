import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { Badge, Breadcrumb, ErrorBox, Loading, Success, fmtDateTime, fmtDay, useFetch } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';
import Select from '../components/Select.jsx';

const SCOPE_LABEL = { per_user: 'Per user', per_device: 'Per device' };
const TYPE_LABEL  = {
  perpetual: 'Perpetual', subscription: 'Subscription', volume: 'Volume / Open',
  oem: 'OEM', enterprise: 'Enterprise Agreement', trial: 'Trial / Evaluation',
};
const KEY_TYPES = ['Generic', 'MAK', 'KMS', 'OEM', 'Retail / Product Key', 'Serial Number', 'Activation Code'];

function statusBadge(lic) {
  if (lic.is_expired)      return { kind: 'bk-rejected', label: 'Expired' };
  if (lic.is_expiring_soon) return { kind: 'bk-pending',  label: `Expiring in ${lic.days_to_expiry}d` };
  if (lic.status === 'cancelled') return { kind: 'bk-cancelled', label: 'Cancelled' };
  return { kind: 'bk-approved', label: 'Active' };
}

function UsageBar({ assigned, total }) {
  const pct = total > 0 ? Math.min(100, Math.round((assigned / total) * 100)) : 0;
  const color = pct >= 90 ? 'var(--danger,#c0392b)' : pct >= 70 ? 'var(--warning,#e67e22)' : 'var(--accent)';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <div style={{ flex: 1, height: 8, borderRadius: 4, background: 'var(--border)' }}>
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 4, background: color }} />
      </div>
      <b style={{ whiteSpace: 'nowrap' }}>{assigned} / {total} qty</b>
      <span className="muted small">({total - assigned} available)</span>
    </div>
  );
}

export default function LicenseDetail() {
  const { user } = useAuth();
  const isManager = user?.role === 'admin' || user?.is_asset_manager;
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: lic, error, loading, reload } = useFetch(() => api(`/api/licenses/${id}`), [id]);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [showRenewal, setShowRenewal] = useState(false);
  const [renewForm, setRenewForm] = useState({ expiry_date: '', total_cost: '', invoice_no: '', notes: '' });
  const [renewBusy, setRenewBusy] = useState(false);
  const [showAllAssignments, setShowAllAssignments] = useState(false);
  const [revealKey, setRevealKey] = useState(null);
  const [revealSeatKey, setRevealSeatKey] = useState({});   // per-seat keys by assignment id
  const [revealPoolKey, setRevealPoolKey] = useState({});   // pool keys by LicenseKey.id

  // Key pool state
  const [showKeyPool, setShowKeyPool] = useState(false);
  const [showAddKeys, setShowAddKeys] = useState(false);
  const [keysForm, setKeysForm] = useState({ raw: '', key_type: '', label_prefix: '' });
  const [keysBusy, setKeysBusy] = useState(false);

  // Assign seat form
  const [assignForm, setAssignForm] = useState({ user_id: '', asset_id: '', seat_key: '', also_used_by: [], also_on_devices: [], notes: '' });
  const [assignBusy, setAssignBusy] = useState(false);

  // Edit assignment (notes / also-used-by)
  const [editingAssignment, setEditingAssignment] = useState(null); // assignment id
  const [editNotes, setEditNotes] = useState('');
  const [editAlsoUsedBy, setEditAlsoUsedBy] = useState([]);    // array of user id strings
  const [editAlsoOnDevices, setEditAlsoOnDevices] = useState([]); // array of asset id strings
  const [editBusy, setEditBusy] = useState(false);

  const [userSearch, setUserSearch] = useState('');
  const [assetSearch, setAssetSearch] = useState('');

  const [coUserSearch, setCoUserSearch] = useState('');

  // User/Asset pickers — load whenever assign form OR co-users inline edit is open
  const [showAssignForm, setShowAssignForm] = useState(false);
  const [showBulkForm, setShowBulkForm] = useState(false);
  const [bulkSelected, setBulkSelected] = useState([]);
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkNotes, setBulkNotes] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const needUsers = showAssignForm || editingAssignment !== null || showBulkForm;
  const { data: usersData } = useFetch(() => needUsers ? api('/api/admin/users' + qs({ status: 'approved', limit: 500 })) : Promise.resolve(null), [needUsers]);
  const { data: assetsData } = useFetch(() => api('/api/assets' + qs({ limit: 500 })), []);
  const users = usersData || [];
  const assets = assetsData?.items || [];

  if (loading && !lic) return <Loading />;
  if (error && !lic) return <div><ErrorBox error={error} /><Breadcrumb trail={[['Licenses', '/admin/licenses']]} /></div>;
  if (!lic) return null;

  const b = statusBadge(lic);

  const deleteLicense = async () => {
    if (!window.confirm(`Delete ${lic.code} — ${lic.name}? This cannot be undone.`)) return;
    try {
      await api(`/api/licenses/${lic.id}`, { method: 'DELETE' });
      navigate('/admin/licenses', { state: { toast: 'License deleted' } });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const openRenewal = () => {
    setRenewForm({
      expiry_date: '',
      total_cost: lic.total_cost != null ? String(lic.total_cost) : '',
      invoice_no: lic.invoice_no || '',
      notes: '',
    });
    setShowRenewal(true);
  };

  const submitRenewal = async (e) => {
    e.preventDefault();
    if (!renewForm.expiry_date) return;
    setRenewBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      const payload = { expiry_date: renewForm.expiry_date };
      if (renewForm.total_cost !== '') payload.total_cost = Number(renewForm.total_cost);
      if (renewForm.invoice_no.trim()) payload.invoice_no = renewForm.invoice_no.trim();
      if (renewForm.notes.trim()) payload.notes = renewForm.notes.trim();
      await api(`/api/licenses/${lic.id}`, { method: 'PATCH', json: payload });
      setShowRenewal(false);
      reload();
      setMsg({ error: '', ok: 'License renewed successfully.' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setRenewBusy(false);
    }
  };

  const revealLicenseKey = async () => {
    try {
      const r = await api(`/api/licenses/${lic.id}/key`);
      setRevealKey(r.key);
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const revealSeatKeyFor = async (assignmentId) => {
    try {
      const r = await api(`/api/licenses/${lic.id}/assignments/${assignmentId}/key`);
      setRevealSeatKey((prev) => ({ ...prev, [assignmentId]: r.key }));
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const assignSeat = async (e) => {
    e.preventDefault();
    setAssignBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      const payload = {
        user_id: assignForm.user_id ? Number(assignForm.user_id) : null,
        asset_id: assignForm.asset_id ? Number(assignForm.asset_id) : null,
        seat_key: assignForm.seat_key.trim() || null,
        notes: assignForm.notes.trim() || null,
      };
      await api(`/api/licenses/${lic.id}/assign`, { method: 'POST', json: payload });
      setAssignForm({ user_id: '', asset_id: '', seat_key: '', also_used_by: [], also_on_devices: [], notes: '' });
      setShowAssignForm(false);
      reload();
      setMsg({ error: '', ok: 'Assigned successfully' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setAssignBusy(false);
    }
  };

  const revokeSeat = async (asgn) => {
    const target = asgn.user_name || asgn.asset_tag || `#${asgn.id}`;
    if (!window.confirm(`Revoke quantity from ${target}? It returns to the available pool.`)) return;
    try {
      await api(`/api/licenses/${lic.id}/assignments/${asgn.id}/revoke`, { method: 'POST', json: {} });
      reload();
      setMsg({ error: '', ok: 'Revoked successfully' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const openEditAssignment = (a) => {
    setEditAlsoUsedBy((a.also_used_by || []).map((u) => String(u.id)));
    setEditAlsoOnDevices((a.also_on_devices || []).map((d) => String(d.id)));
    setEditNotes(a.notes || '');
    setEditingAssignment(a.id);
  };

  const saveEditAssignment = async (asgn) => {
    setEditBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/licenses/${lic.id}/assignments/${asgn.id}`, {
        method: 'PATCH',
        json: { notes: editNotes.trim() || null, also_used_by: editAlsoUsedBy.map(Number), also_on_devices: editAlsoOnDevices.map(Number) },
      });
      setEditingAssignment(null);
      reload();
      setMsg({ error: '', ok: 'Updated' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setEditBusy(false);
    }
  };

  const revealPoolKeyFor = async (keyId) => {
    try {
      const r = await api(`/api/licenses/${lic.id}/keys/${keyId}/reveal`);
      setRevealPoolKey((prev) => ({ ...prev, [keyId]: r.key }));
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const deletePoolKey = async (keyId) => {
    if (!window.confirm('Delete this key from the pool? This cannot be undone.')) return;
    try {
      await api(`/api/licenses/${lic.id}/keys/${keyId}`, { method: 'DELETE' });
      reload();
      setMsg({ error: '', ok: 'Key deleted' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const addKeysBulk = async (e) => {
    e.preventDefault();
    setKeysBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      const lines = keysForm.raw.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) throw new Error('Paste at least one key');
      await api(`/api/licenses/${lic.id}/keys/bulk`, {
        method: 'POST',
        json: {
          keys: lines,
          key_type: keysForm.key_type || null,
          label_prefix: keysForm.label_prefix.trim() || null,
        },
      });
      setKeysForm({ raw: '', key_type: '', label_prefix: '' });
      setShowAddKeys(false);
      reload();
      setMsg({ error: '', ok: `${lines.length} key(s) added to pool` });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setKeysBusy(false);
    }
  };

  const displayAssignments = showAllAssignments ? lic.all_assignments : lic.active_assignments;
  const isPerUser = lic.scope === 'per_user';
  const isPerDevice = lic.scope === 'per_device';

  return (
    <div>
      <Breadcrumb trail={[['Licenses', '/admin/licenses'], [lic.code]]} />

      <div className="page-head">
        <div>
          <h1>{lic.code} — {lic.name}</h1>
          {lic.description && <p className="muted" style={{ margin: '2px 0 4px' }}>{lic.description}</p>}
          <div className="row">
            <span className="muted small">{lic.publisher}</span>
            <Badge kind={b.kind}>{b.label}</Badge>
            <span className="chip">{TYPE_LABEL[lic.license_type] || lic.license_type}</span>
            <span className="chip">{SCOPE_LABEL[lic.scope] || lic.scope}</span>
          </div>
        </div>
        {isManager && (
          <div className="row">
            <button className="secondary" onClick={() => navigate(`/admin/licenses/${lic.id}/edit`)}>Edit</button>
            <button className="danger" onClick={deleteLicense}>Delete</button>
          </div>
        )}
      </div>

      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />

      {/* ── Expired renewal banner ── */}
      {lic.is_expired && isManager && (
        <div style={{
          background: 'rgba(217,48,41,.07)', border: '1.5px solid #d93029',
          borderRadius: 10, padding: '14px 18px', marginBottom: 18,
          display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
        }}>
          <span style={{ fontSize: 24 }}>⛔</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, color: '#d93029', fontSize: '1.05rem' }}>
              This license has expired
            </div>
            <div className="muted small">
              Expired on {fmtDay(lic.expiry_date)} · Renew to restore active status and re-enable assignments.
            </div>
          </div>
          <button
            type="button"
            style={{ background: '#d93029', color: '#fff', border: 'none', borderRadius: 7, padding: '8px 20px', fontWeight: 700, cursor: 'pointer', fontSize: '.95rem', whiteSpace: 'nowrap' }}
            onClick={openRenewal}
          >
            🔄 Renew Now
          </button>
        </div>
      )}

      {/* ── Renewal modal ── */}
      {showRenewal && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 1000,
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}>
          <div style={{ background: 'var(--card)', borderRadius: 12, padding: 28, width: '100%', maxWidth: 440, boxShadow: '0 8px 32px rgba(0,0,0,.18)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
              <h2 style={{ margin: 0 }}>🔄 Renew License</h2>
              <button type="button" onClick={() => setShowRenewal(false)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--muted)' }}>✕</button>
            </div>
            <div className="muted small" style={{ marginBottom: 16, lineHeight: 1.5 }}>
              Renewing <b>{lic.code} — {lic.name}</b>. Set the new expiry date to reactivate this license.
            </div>
            <form onSubmit={submitRenewal}>
              <div className="field">
                <label>New expiry date *</label>
                <input
                  type="date"
                  required
                  value={renewForm.expiry_date}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setRenewForm((f) => ({ ...f, expiry_date: e.target.value }))}
                />
              </div>
              <div className="field">
                <label>Total cost (₹) <span className="muted">(optional)</span></label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={renewForm.total_cost}
                  onChange={(e) => setRenewForm((f) => ({ ...f, total_cost: e.target.value }))}
                  placeholder="e.g. 25000"
                />
              </div>
              <div className="field">
                <label>Invoice / PO number <span className="muted">(optional)</span></label>
                <input
                  value={renewForm.invoice_no}
                  onChange={(e) => setRenewForm((f) => ({ ...f, invoice_no: e.target.value }))}
                  maxLength={120}
                  placeholder="e.g. INV-2025-0042"
                />
              </div>
              <div className="field">
                <label>Renewal notes <span className="muted">(optional)</span></label>
                <input
                  value={renewForm.notes}
                  onChange={(e) => setRenewForm((f) => ({ ...f, notes: e.target.value }))}
                  maxLength={300}
                  placeholder="e.g. Renewed for FY 2026-27"
                />
              </div>
              <div className="row" style={{ gap: 10, marginTop: 20 }}>
                <button type="submit" disabled={renewBusy} style={{ background: '#1e8e5a', color: '#fff', border: 'none', borderRadius: 7, padding: '9px 22px', fontWeight: 700, cursor: 'pointer', fontSize: '.95rem' }}>
                  {renewBusy ? 'Renewing…' : '✓ Confirm Renewal'}
                </button>
                <button type="button" className="secondary" onClick={() => setShowRenewal(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quantity usage bar */}
      <div className="card">
        <h2>Quantity Usage</h2>
        <UsageBar assigned={lic.assigned_seats} total={lic.total_seats} />
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Basic info</h2>
          <dl className="kv">
            <dt>License code</dt><dd>{lic.code}</dd>
            <dt>Product name</dt><dd>{lic.name}{lic.version ? ` v${lic.version}` : ''}</dd>
            <dt>Publisher</dt><dd>{lic.publisher}</dd>
            <dt>License type</dt><dd>{TYPE_LABEL[lic.license_type] || lic.license_type}</dd>
            <dt>Scope</dt><dd>{SCOPE_LABEL[lic.scope] || lic.scope}</dd>
            {lic.vendor_name && <><dt>Vendor</dt><dd>{lic.vendor_name}</dd></>}
            {lic.sap_code && <><dt>SAP code</dt><dd>{lic.sap_code}</dd></>}
            {lic.department && <><dt>Department</dt><dd>{lic.department}</dd></>}
            <dt>Status</dt><dd><Badge kind={b.kind}>{b.label}</Badge></dd>
          </dl>
        </div>

        <div className="card">
          <h2>Dates &amp; cost</h2>
          <dl className="kv">
            {lic.purchase_date && <><dt>Purchase date</dt><dd>{fmtDay(lic.purchase_date)}</dd></>}
            {lic.start_date    && <><dt>Start date</dt><dd>{fmtDay(lic.start_date)}</dd></>}
            <dt>Expiry date</dt>
            <dd>{lic.expiry_date
              ? <span style={{ color: lic.is_expired ? 'var(--danger,#c0392b)' : lic.is_expiring_soon ? 'var(--warning,#e67e22)' : undefined }}>
                  {fmtDay(lic.expiry_date)}
                  {lic.auto_renew && <span className="chip" style={{ marginLeft: 6 }}>Auto-renews</span>}
                </span>
              : <span className="muted">Perpetual</span>}
            </dd>
            {lic.cost_per_seat != null && <><dt>Cost per qty</dt><dd>₹{lic.cost_per_seat.toLocaleString()}</dd></>}
            {lic.total_cost    != null && <><dt>Total cost</dt><dd>₹{lic.total_cost.toLocaleString()}</dd></>}
            {lic.invoice_no    && <><dt>Invoice / PO</dt><dd>{lic.invoice_no}</dd></>}
          </dl>
        </div>
      </div>

      {/* License key */}
      {isManager && lic.has_license_key && (
        <div className="card">
          <h2>License key</h2>
          {revealKey ? (
            <div>
              <code style={{ wordBreak: 'break-all', background: 'var(--hover,rgba(0,0,0,.04))', padding: '6px 10px', borderRadius: 6, display: 'block' }}>
                {revealKey}
              </code>
              <button type="button" className="secondary sm" style={{ marginTop: 8 }} onClick={() => setRevealKey(null)}>
                Hide
              </button>
            </div>
          ) : (
            <button type="button" className="secondary sm" onClick={revealLicenseKey}>
              Reveal key
            </button>
          )}
        </div>
      )}

      {/* Key Pool — optional, collapsed by default, available for any license */}
      {isManager && (
        <div className="card">
          <div className="row spread" style={{ marginBottom: 0 }}>
            <button
              type="button" className="secondary sm"
              style={{ fontWeight: 600, background: 'none', border: 'none', padding: 0, fontSize: '1rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
              onClick={() => { setShowKeyPool((v) => !v); setShowAddKeys(false); }}
            >
              <span style={{ fontSize: '0.8rem' }}>{showKeyPool ? '▾' : '▸'}</span>
              Key Pool
              {lic.key_pool_total > 0 && (
                <span className="chip" style={{ marginLeft: 4 }}>
                  {lic.key_pool_available} / {lic.key_pool_total} available
                </span>
              )}
            </button>
            {showKeyPool && (
              <button type="button" className="sm" onClick={() => setShowAddKeys((v) => !v)}>
                {showAddKeys ? 'Cancel' : '+ Add Keys'}
              </button>
            )}
          </div>

          {showKeyPool && (
          <div style={{ marginTop: 12 }}>
          <div className="row spread" style={{ marginBottom: showAddKeys ? 12 : 0 }}>
            <span className="muted small">
              {lic.key_pool_total === 0
                ? 'No keys stored — add keys to auto-assign them when seats are assigned'
                : `${lic.key_pool_available} available · ${lic.key_pool_total - lic.key_pool_available} assigned · ${lic.key_pool_total} total`}
            </span>
          </div>

          {showAddKeys && (
            <form onSubmit={addKeysBulk} className="card" style={{ background: 'var(--hover,rgba(0,0,0,.03))', marginTop: 10, marginBottom: 12 }}>
              <h3 style={{ marginTop: 0 }}>Add keys to pool</h3>
              <p className="muted small" style={{ marginTop: -6, marginBottom: 10 }}>
                Paste one key per line. Optional format: <code>Label: key-value</code> (e.g. <code>PC-01: XXXXX-XXXXX</code>).
                Keys are stored encrypted and auto-assigned to the next seat in queue.
              </p>
              <div className="grid2" style={{ marginBottom: 8 }}>
                <div className="field">
                  <label>Key type</label>
                  <select value={keysForm.key_type} onChange={(e) => setKeysForm((f) => ({ ...f, key_type: e.target.value }))}>
                    <option value="">— Generic —</option>
                    {KEY_TYPES.filter((t) => t !== 'Generic').map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Label prefix (optional)</label>
                  <input
                    value={keysForm.label_prefix}
                    onChange={(e) => setKeysForm((f) => ({ ...f, label_prefix: e.target.value }))}
                    placeholder="e.g. Seat, PC, User — auto-numbered"
                    maxLength={80}
                  />
                </div>
              </div>
              <div className="field">
                <label>Keys (one per line) *</label>
                <textarea
                  value={keysForm.raw}
                  onChange={(e) => setKeysForm((f) => ({ ...f, raw: e.target.value }))}
                  rows={6}
                  placeholder={'XXXXX-XXXXX-XXXXX-XXXXX\nYYYYY-YYYYY-YYYYY-YYYYY\n\nOr with label:\nPC-01: XXXXX-XXXXX-XXXXX\nPC-02: YYYYY-YYYYY-YYYYY'}
                  required
                />
              </div>
              <button type="submit" disabled={keysBusy}>{keysBusy ? 'Adding…' : 'Add keys'}</button>
            </form>
          )}

          {lic.key_pool.length > 0 && (
            <div className="table-wrap tt-scroll" style={{ marginTop: 10 }}>
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Label</th>
                    <th>Type</th>
                    <th>Key</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lic.key_pool.map((k, i) => (
                    <tr key={k.id} style={{ opacity: k.is_assigned ? 0.7 : 1 }}>
                      <td className="muted small">{i + 1}</td>
                      <td>{k.label || <span className="muted">—</span>}</td>
                      <td>{k.key_type || <span className="muted">Generic</span>}</td>
                      <td>
                        {revealPoolKey[k.id] ? (
                          <div>
                            <code style={{ fontSize: 11, wordBreak: 'break-all' }}>{revealPoolKey[k.id]}</code>
                            <button type="button" className="secondary sm" style={{ marginLeft: 6 }}
                              onClick={() => setRevealPoolKey((p) => { const c = {...p}; delete c[k.id]; return c; })}>Hide</button>
                          </div>
                        ) : (
                          <button type="button" className="secondary sm" onClick={() => revealPoolKeyFor(k.id)}>Reveal</button>
                        )}
                      </td>
                      <td>
                        {k.is_assigned
                          ? <Badge kind="bk-approved">Assigned → {k.assigned_to || `#${k.assignment_id}`}</Badge>
                          : <Badge kind="bk-pending">Available</Badge>}
                      </td>
                      <td>
                        {!k.is_assigned && (
                          <button type="button" className="secondary sm" onClick={() => deletePoolKey(k.id)}>Delete</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {lic.key_pool.length === 0 && !showAddKeys && (
            <div className="empty" style={{ marginTop: 10 }}>No keys in pool yet. Add keys above and they will be auto-assigned when seats are assigned.</div>
          )}
          </div>
          )}
        </div>
      )}

      {/* Assignments */}
      <div className="card">
        <div className="row spread" style={{ marginBottom: 10 }}>
          <h2>Assigned Quantity ({lic.assigned_seats} active)</h2>
          <div className="row">
            {lic.all_assignments.length > lic.active_assignments.length && (
              <button type="button" className="secondary sm" onClick={() => setShowAllAssignments((v) => !v)}>
                {showAllAssignments ? 'Hide revoked' : `Show all (${lic.all_assignments.length})`}
              </button>
            )}
            {isManager && lic.status === 'active' && lic.available_seats > 0 && (
              <>
                <button type="button" className="sm" onClick={() => { setShowAssignForm((v) => !v); setShowBulkForm(false); }}>
                  {showAssignForm ? 'Cancel' : '+ Assign'}
                </button>
                <button type="button" className="secondary sm" onClick={() => { setShowBulkForm((v) => !v); setShowAssignForm(false); setBulkSelected([]); setBulkSearch(''); }}>
                  {showBulkForm ? 'Cancel' : '⚡ Batch Assign'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Assign form */}
        {showAssignForm && isManager && (
          <form onSubmit={assignSeat} className="card" style={{ background: 'var(--hover,rgba(0,0,0,.03))', marginBottom: 12 }}>
            <h3 style={{ marginTop: 0 }}>Assign License Seat</h3>
            <div className="grid2">
              {isPerUser && (() => {
                const selectedUser = assignForm.user_id ? users.find((u) => String(u.id) === assignForm.user_id) : null;
                const filtered = users.filter((u) => {
                  const q = userSearch.toLowerCase();
                  return !q || u.name?.toLowerCase().includes(q) || u.department?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q);
                });
                return (
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label>Assign to user *</label>
                    {selectedUser ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--accent-soft,#e8f0fe)', borderRadius: 8, border: '1px solid var(--border)' }}>
                        <span style={{ flex: 1, fontWeight: 600, fontSize: 14 }}>{selectedUser.name}</span>
                        {selectedUser.department && <span className="muted small">{selectedUser.department}</span>}
                        <button type="button" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: 16, padding: '0 4px' }} onClick={() => { setAssignForm((f) => ({ ...f, user_id: '' })); setUserSearch(''); }}>×</button>
                      </div>
                    ) : (
                      <>
                        <input
                          placeholder="Search by name or department…"
                          value={userSearch}
                          onChange={(e) => setUserSearch(e.target.value)}
                          autoComplete="off"
                        />
                        <div style={{ border: '1px solid var(--border)', borderRadius: 6, maxHeight: 200, overflowY: 'auto', background: 'var(--bg,#fff)' }}>
                          {users.length === 0 && <div className="muted small" style={{ padding: '8px 12px' }}>Loading users…</div>}
                          {filtered.slice(0, 40).map((u) => (
                            <div key={u.id} onClick={() => { setAssignForm((f) => ({ ...f, user_id: String(u.id) })); setUserSearch(''); }}
                              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer' }}
                              onMouseEnter={(e) => e.currentTarget.style.background = 'var(--hover,rgba(0,0,0,.04))'}
                              onMouseLeave={(e) => e.currentTarget.style.background = ''}>
                              <b style={{ fontSize: 14 }}>{u.name}</b>
                              {u.department && <span className="muted small">{u.department}</span>}
                            </div>
                          ))}
                          {filtered.length === 0 && users.length > 0 && <div className="muted small" style={{ padding: '8px 12px' }}>No match</div>}
                        </div>
                      </>
                    )}
                    <input type="hidden" value={assignForm.user_id} required />
                    <div className="muted small" style={{ marginTop: 6 }}>Co-users can be added after assigning via the "Co-users" button on the row.</div>
                  </div>
                );
              })()}
              {isPerDevice && (() => {
                const selectedAsset = assignForm.asset_id ? assets.find((a) => String(a.id) === assignForm.asset_id) : null;
                const filteredAssets = assets.filter((a) => {
                  const q = assetSearch.toLowerCase();
                  return !q || a.tag?.toLowerCase().includes(q) || a.type?.toLowerCase().includes(q) || a.brand?.toLowerCase().includes(q) || a.serial_number?.toLowerCase().includes(q);
                });
                return (
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label>Assign to device *</label>
                    {selectedAsset ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--accent-soft,#e8f0fe)', borderRadius: 8, border: '1px solid var(--border)' }}>
                        <b style={{ flex: 1, fontSize: 14 }}>{selectedAsset.tag}</b>
                        {selectedAsset.type && <span className="muted small">{selectedAsset.type}</span>}
                        {selectedAsset.brand && <span className="muted small">· {selectedAsset.brand}</span>}
                        <button type="button" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: 16, padding: '0 4px' }} onClick={() => { setAssignForm((f) => ({ ...f, asset_id: '' })); setAssetSearch(''); }}>×</button>
                      </div>
                    ) : (
                      <>
                        <input
                          placeholder="Search by tag, type, brand or S/N…"
                          value={assetSearch}
                          onChange={(e) => setAssetSearch(e.target.value)}
                          autoComplete="off"
                        />
                        <div style={{ border: '1px solid var(--border)', borderRadius: 6, maxHeight: 200, overflowY: 'auto', background: 'var(--bg,#fff)' }}>
                          {assets.length === 0 && <div className="muted small" style={{ padding: '8px 12px' }}>Loading assets…</div>}
                          {filteredAssets.slice(0, 60).map((a) => (
                            <div key={a.id} onClick={() => { setAssignForm((f) => ({ ...f, asset_id: String(a.id) })); setAssetSearch(''); }}
                              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer' }}
                              onMouseEnter={(e) => e.currentTarget.style.background = 'var(--hover,rgba(0,0,0,.04))'}
                              onMouseLeave={(e) => e.currentTarget.style.background = ''}>
                              <b style={{ fontSize: 14 }}>{a.tag}</b>
                              {a.type && <span className="muted small">{a.type}</span>}
                              {a.brand && <span className="muted small">· {a.brand}</span>}
                            </div>
                          ))}
                          {filteredAssets.length === 0 && assets.length > 0 && <div className="muted small" style={{ padding: '8px 12px' }}>No match</div>}
                        </div>
                      </>
                    )}
                    <input type="hidden" value={assignForm.asset_id} required />
                    <div className="muted small" style={{ marginTop: 6 }}>Co-devices can be added after assigning via the "Co-devices" button on the row.</div>
                  </div>
                );
              })()}
              <div className="field">
                <label>Key (optional)</label>
                {lic.key_pool_available > 0 ? (
                  <div className="muted small" style={{ padding: '6px 10px', background: 'var(--hover,rgba(0,0,0,.04))', borderRadius: 6, marginBottom: 4 }}>
                    Key pool has <b>{lic.key_pool_available}</b> available key(s) — one will be auto-assigned. Leave blank to use it, or enter a manual key to override.
                  </div>
                ) : null}
                <input
                  type="password" autoComplete="new-password"
                  value={assignForm.seat_key}
                  onChange={(e) => setAssignForm((f) => ({ ...f, seat_key: e.target.value }))}
                  placeholder={lic.key_pool_available > 0 ? 'Leave blank to auto-assign from pool' : 'Stored encrypted'}
                  maxLength={400}
                />
              </div>
              <div className="field" style={{ gridColumn: '1 / -1' }}>
                <label>Notes</label>
                <input
                  value={assignForm.notes}
                  onChange={(e) => setAssignForm((f) => ({ ...f, notes: e.target.value }))}
                  maxLength={300}
                />
              </div>
            </div>
            <button type="submit" disabled={assignBusy}>{assignBusy ? 'Assigning…' : 'Assign'}</button>
          </form>
        )}

        {/* Batch Assign form */}
        {showBulkForm && isManager && (() => {
          const alreadyAssignedUsers = new Set(lic.active_assignments.map((a) => a.user_id));
          const alreadyAssignedAssets = new Set(lic.active_assignments.map((a) => a.asset_id));
          const eligible = isPerUser
            ? users.filter((u) => {
                if (alreadyAssignedUsers.has(u.id)) return false;
                const q = bulkSearch.toLowerCase();
                return !q || u.name.toLowerCase().includes(q) || (u.department || '').toLowerCase().includes(q);
              })
            : assets.filter((a) => {
                if (alreadyAssignedAssets.has(a.id)) return false;
                const q = bulkSearch.toLowerCase();
                return !q || a.tag?.toLowerCase().includes(q) || a.type?.toLowerCase().includes(q) || (a.brand || '').toLowerCase().includes(q) || (a.serial_number || '').toLowerCase().includes(q);
              });
          const toggleBulk = (id) => setBulkSelected((prev) =>
            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
          );
          const selectAll = () => setBulkSelected(eligible.map((item) => item.id).slice(0, lic.available_seats));
          const clearAll = () => setBulkSelected([]);
          const overLimit = bulkSelected.length > lic.available_seats;
          return (
            <div className="card" style={{ background: 'var(--hover,rgba(0,0,0,.03))', marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>Batch Assign</h3>
                <span className="muted small">{lic.available_seats} seat{lic.available_seats !== 1 ? 's' : ''} available · <b style={{ color: overLimit ? 'var(--danger,#c0392b)' : 'var(--primary)' }}>{bulkSelected.length} selected</b></span>
              </div>
              <div className="field">
                <div style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
                  <input
                    placeholder={isPerUser ? 'Filter by name or department…' : 'Filter by tag, type or brand…'}
                    value={bulkSearch}
                    onChange={(e) => setBulkSearch(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <button type="button" className="secondary sm" onClick={selectAll}>Select all</button>
                  <button type="button" className="secondary sm" onClick={clearAll}>Clear</button>
                </div>
                {/* Selected chips */}
                {bulkSelected.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>
                    {bulkSelected.map((id) => {
                      const label = isPerUser
                        ? users.find((u) => u.id === id)?.name
                        : (() => { const a = assets.find((a) => a.id === id); return a ? `${a.tag}${a.type ? ' · ' + a.type : ''}` : null; })();
                      return label ? (
                        <span key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'var(--accent-soft,#e8f0fe)', color: 'var(--primary)', borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 500 }}>
                          {label}
                          <span style={{ cursor: 'pointer', opacity: 0.7 }} onClick={() => toggleBulk(id)}>×</span>
                        </span>
                      ) : null;
                    })}
                  </div>
                )}
                <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6, background: 'var(--bg,#fff)' }}>
                  {eligible.length === 0 && (
                    <div className="muted small" style={{ padding: '10px 12px' }}>
                      {(isPerUser ? users : assets).length === 0
                        ? (isPerUser ? 'Loading users…' : 'Loading assets…')
                        : (isPerUser ? 'All eligible users already assigned or no match.' : 'All eligible devices already assigned or no match.')}
                    </div>
                  )}
                  {eligible.map((item) => {
                    const checked = bulkSelected.includes(item.id);
                    return (
                      <label key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer', background: checked ? 'var(--accent-soft,#e8f0fe)' : '' }}>
                        <input type="checkbox" checked={checked} onChange={() => toggleBulk(item.id)} />
                        <b style={{ fontSize: 14 }}>{isPerUser ? item.name : item.tag}</b>
                        {isPerUser && item.department && <span className="muted small">{item.department}</span>}
                        {isPerDevice && item.type && <span className="muted small">{item.type}</span>}
                        {isPerDevice && item.brand && <span className="muted small">· {item.brand}</span>}
                      </label>
                    );
                  })}
                </div>
                {overLimit && <div style={{ color: 'var(--danger,#c0392b)', fontSize: 12, marginTop: 4 }}>⚠ Selected {bulkSelected.length} but only {lic.available_seats} seat{lic.available_seats !== 1 ? 's' : ''} available.</div>}
              </div>
              <div className="field">
                <label>Notes <span className="muted">(optional)</span></label>
                <input value={bulkNotes} onChange={(e) => setBulkNotes(e.target.value)} placeholder="e.g. Annual renewal batch" maxLength={300} />
              </div>
              <div className="row">
                <button
                  disabled={bulkBusy || bulkSelected.length === 0 || overLimit}
                  onClick={async () => {
                    setBulkBusy(true);
                    try {
                      const payload = isPerUser
                        ? { user_ids: bulkSelected, notes: bulkNotes }
                        : { asset_ids: bulkSelected, notes: bulkNotes };
                      const res = await api(`/api/licenses/${lic.id}/bulk-assign`, { method: 'POST', json: payload });
                      setShowBulkForm(false);
                      setBulkSelected([]);
                      await reload();
                      setMsg({ error: '', ok: `${res.assigned} seat(s) assigned${res.skipped > 0 ? `, ${res.skipped} skipped (already assigned)` : ''}.` });
                    } catch (err) {
                      setMsg({ error: err.message, ok: '' });
                    } finally {
                      setBulkBusy(false);
                    }
                  }}
                >
                  {bulkBusy ? 'Assigning…' : `Assign ${bulkSelected.length > 0 ? bulkSelected.length + ' Seat' + (bulkSelected.length > 1 ? 's' : '') : 'Seats'}`}
                </button>
                <button type="button" className="secondary" onClick={() => { setShowBulkForm(false); setBulkSelected([]); }}>Cancel</button>
              </div>
            </div>
          );
        })()}

        {displayAssignments.length === 0 ? (
          <div className="empty">No quantity assigned yet.</div>
        ) : (
          <div className="table-wrap tt-scroll">
            <table>
              <thead>
                <tr>
                  <th>Assigned to</th>
                  <th className="hide-tablet">Department</th>
                  <th>Assigned</th>
                  <th>Key</th>
                  <th>Status</th>
                  {isManager && <th />}
                </tr>
              </thead>
              <tbody>
                {displayAssignments.map((a) => (
                  <React.Fragment key={a.id}>
                  <tr style={{ opacity: a.revoked_at ? 0.6 : 1 }}>
                    <td>
                      {a.user_id
                        ? <>
                            <b>{a.user_name || `User #${a.user_id}`}</b>
                            {(a.also_used_by || []).length > 0 && (() => {
                              const all = a.also_used_by;
                              const show = all.slice(0, 3);
                              const extra = all.length - show.length;
                              return (
                                <div style={{ marginTop: 3, display: 'flex', flexWrap: 'wrap', gap: 3, alignItems: 'center' }}>
                                  <span className="muted small" style={{ marginRight: 2 }}>Also:</span>
                                  {show.map((u) => (
                                    <span key={u.id} style={{ fontSize: 11, background: 'var(--accent-soft,#e8f0fe)', color: 'var(--accent,#3a609c)', borderRadius: 10, padding: '1px 7px', fontWeight: 500 }}>{u.name}</span>
                                  ))}
                                  {extra > 0 && <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>+{extra} more</span>}
                                </div>
                              );
                            })()}
                            {a.notes && <div className="muted small" style={{ marginTop: 2 }}>{a.notes}</div>}
                          </>
                        : <>
                            <Link to={`/admin/assets/${a.asset_id}`}><b>{a.asset_tag}</b> — {a.asset_type}</Link>
                            {a.also_on_devices && a.also_on_devices.length > 0 && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                                {a.also_on_devices.map((d) => (
                                  <Link key={d.id} to={`/admin/assets/${d.id}`} style={{ fontSize: 12, background: 'var(--accent-soft,#e8f0fe)', color: 'var(--primary)', borderRadius: 12, padding: '2px 8px', textDecoration: 'none' }}>
                                    {d.tag}{d.type ? ` · ${d.type}` : ''}
                                  </Link>
                                ))}
                              </div>
                            )}
                            {a.notes && <div className="muted small" style={{ marginTop: 2 }}>{a.notes}</div>}
                          </>
                      }
                    </td>
                    <td className="hide-tablet">{a.user_department || '—'}</td>
                    <td>
                      <div>{fmtDay(a.assigned_at)}</div>
                      <div className="muted small">by {a.assigned_by_name}</div>
                    </td>
                    <td>
                      {a.pool_key_id ? (
                        revealPoolKey[a.pool_key_id]
                          ? <div>
                              <code style={{ fontSize: 11, wordBreak: 'break-all' }}>{revealPoolKey[a.pool_key_id]}</code>
                              <button type="button" className="secondary sm" onClick={() => setRevealPoolKey((p) => { const c = {...p}; delete c[a.pool_key_id]; return c; })}>Hide</button>
                            </div>
                          : <button type="button" className="secondary sm" onClick={() => revealPoolKeyFor(a.pool_key_id)}>Reveal</button>
                      ) : a.has_seat_key ? (
                        revealSeatKey[a.id]
                          ? <div>
                              <code style={{ fontSize: 11, wordBreak: 'break-all' }}>{revealSeatKey[a.id]}</code>
                              <button type="button" className="secondary sm" onClick={() => setRevealSeatKey((p) => { const c = {...p}; delete c[a.id]; return c; })}>Hide</button>
                            </div>
                          : <button type="button" className="secondary sm" onClick={() => revealSeatKeyFor(a.id)}>Reveal</button>
                      ) : <span className="muted">—</span>}
                    </td>
                    <td>
                      {a.revoked_at
                        ? <Badge kind="bk-cancelled">Revoked {fmtDay(a.revoked_at)}</Badge>
                        : <Badge kind="bk-approved">Active</Badge>}
                    </td>
                    {isManager && (
                      <td>
                        <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                          {!a.revoked_at && (
                            <>
                              <button type="button" className="secondary sm" onClick={() => { openEditAssignment(a); setCoUserSearch(''); setAssetSearch(''); }}>
                                {isPerDevice ? 'Co-devices' : 'Co-users'}
                              </button>
                              <button type="button" className="secondary sm" onClick={() => revokeSeat(a)}>Revoke</button>
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                  {editingAssignment === a.id && (
                    <tr>
                      <td colSpan={isManager ? 6 : 5} style={{ padding: '10px 12px', background: 'var(--hover,rgba(0,0,0,.03))' }}>
                        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                          {isPerDevice && (
                            <div style={{ flex: '1 1 260px' }}>
                              <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>Co-devices (also installed on)</label>
                              <input
                                placeholder="Search assets…"
                                value={assetSearch}
                                onChange={(e) => setAssetSearch(e.target.value)}
                                style={{ width: '100%', marginBottom: 4, boxSizing: 'border-box' }}
                                autoComplete="off"
                              />
                              <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6, background: 'var(--bg,#fff)' }}>
                                {assets
                                  .filter((asset) => String(asset.id) !== String(a.asset_id))
                                  .filter((asset) => {
                                    const q = assetSearch.toLowerCase();
                                    return !q || asset.tag?.toLowerCase().includes(q) || asset.type?.toLowerCase().includes(q) || asset.brand?.toLowerCase().includes(q) || asset.serial_number?.toLowerCase().includes(q);
                                  })
                                  .slice(0, 60)
                                  .map((asset) => {
                                    const checked = editAlsoOnDevices.includes(String(asset.id));
                                    return (
                                      <label key={asset.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', cursor: 'pointer', background: checked ? 'var(--accent-soft,#e8f0fe)' : '' }}>
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={(e) => {
                                            const id = String(asset.id);
                                            setEditAlsoOnDevices((prev) => e.target.checked ? [...prev, id] : prev.filter((x) => x !== id));
                                          }}
                                        />
                                        <span style={{ fontSize: 13, fontWeight: 500 }}>{asset.tag}</span>
                                        {asset.type && <span className="muted small">{asset.type}</span>}
                                      </label>
                                    );
                                  })}
                                {assets.filter((asset) => String(asset.id) !== String(a.asset_id)).length === 0 && (
                                  <div className="muted small" style={{ padding: '8px 10px' }}>Loading…</div>
                                )}
                              </div>
                              {editAlsoOnDevices.length > 0 && (
                                <div className="muted small" style={{ marginTop: 4 }}>
                                  Selected: {editAlsoOnDevices.map((id) => assets.find((asset) => String(asset.id) === id)?.tag).filter(Boolean).join(', ')}
                                </div>
                              )}
                            </div>
                          )}
                          {isPerUser && (
                            <div style={{ flex: '1 1 260px' }}>
                              <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>Co-users (also used by)</label>
                              <input
                                placeholder="Search users…"
                                value={coUserSearch}
                                onChange={(e) => setCoUserSearch(e.target.value)}
                                style={{ width: '100%', marginBottom: 4, boxSizing: 'border-box' }}
                                autoComplete="off"
                              />
                              <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6, background: 'var(--bg,#fff)' }}>
                                {users
                                  .filter((u) => u.id !== a.user_id)
                                  .filter((u) => {
                                    const q = coUserSearch.toLowerCase();
                                    return !q || u.name?.toLowerCase().includes(q) || u.department?.toLowerCase().includes(q);
                                  })
                                  .map((u) => {
                                    const checked = editAlsoUsedBy.includes(String(u.id));
                                    return (
                                      <label key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', cursor: 'pointer', background: checked ? 'var(--accent-soft,#e8f0fe)' : '' }}>
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={(e) => {
                                            const id = String(u.id);
                                            setEditAlsoUsedBy((prev) => e.target.checked ? [...prev, id] : prev.filter((x) => x !== id));
                                          }}
                                        />
                                        <span style={{ fontSize: 13, fontWeight: 500 }}>{u.name}</span>
                                        {u.department && <span className="muted small">{u.department}</span>}
                                      </label>
                                    );
                                  })}
                                {users.filter((u) => u.id !== a.user_id).length === 0 && (
                                  <div className="muted small" style={{ padding: '8px 10px' }}>Loading…</div>
                                )}
                              </div>
                              {editAlsoUsedBy.length > 0 && (
                                <div className="muted small" style={{ marginTop: 4 }}>
                                  Selected: {editAlsoUsedBy.map((id) => users.find((u) => String(u.id) === id)?.name).filter(Boolean).join(', ')}
                                </div>
                              )}
                            </div>
                          )}
                          <div style={{ flex: '1 1 200px' }}>
                            <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>Notes</label>
                            <input
                              value={editNotes}
                              onChange={(e) => setEditNotes(e.target.value)}
                              maxLength={300}
                              style={{ width: '100%', boxSizing: 'border-box' }}
                            />
                          </div>
                        </div>
                        <div className="row" style={{ marginTop: 10, gap: 8 }}>
                          <button type="button" className="sm" disabled={editBusy} onClick={() => saveEditAssignment(a)}>
                            {editBusy ? 'Saving…' : 'Save'}
                          </button>
                          <button type="button" className="secondary sm" onClick={() => { setEditingAssignment(null); setCoUserSearch(''); }}>
                            Cancel
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reminders */}
      {(lic.reminder_days || lic.reminder_emails) && (
        <div className="card">
          <h3>Expiry reminders</h3>
          <dl className="kv">
            <dt>Days before expiry</dt><dd>{lic.reminder_days || '—'}</dd>
            <dt>Reminder emails</dt><dd>{lic.reminder_emails || '—'}</dd>
          </dl>
        </div>
      )}

      {/* Notes */}
      {lic.notes && (
        <div className="card">
          <h3>Notes</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}>{lic.notes}</p>
        </div>
      )}

      {/* History preview */}
      <div className="card">
        <div className="row spread">
          <h3>History</h3>
          <Link to={`/admin/licenses/${lic.id}/history`} className="muted small">Open full history →</Link>
        </div>
        {lic.history.length === 0 ? (
          <div className="empty">No history yet.</div>
        ) : (
          <ul className="timeline">
            {lic.history.slice(0, 5).map((h) => (
              <li key={h.id}>
                <span>{h.event}</span>
                <span className="muted small">{h.by_user_name} · {fmtDateTime(h.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
