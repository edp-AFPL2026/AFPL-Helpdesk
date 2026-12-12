import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton.jsx';
import { api, qs } from '../api.js';
import { Badge, Breadcrumb, ErrorBox, Loading, Success, fmtAge, fmtDateTime, fmtDay, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { useAuth } from '../auth.jsx';

const STATUS_BADGE = {
  in_use: 'bk-approved', upcoming: 'bk-pending', in_store: 'bk-pending', under_repair: 'bk-repair',
  expired: 'bk-expired', lost: 'bk-cancelled',
};
const STATUS_LABEL = {
  in_use: 'In use', upcoming: 'Upcoming (ordered)', in_store: 'In store (spare)', under_repair: 'Under repair',
  expired: 'Expired', lost: 'Lost',
};

const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const SPEC_SCHEMA = {
  Desktop: [
    { key: 'cpu', label: 'Processor' }, { key: 'ram', label: 'RAM' }, { key: 'storage', label: 'Storage' },
    { key: 'gpu', label: 'Graphics' }, { key: 'display', label: 'Display' },
  ],
  CPU: [
    { key: 'cpu', label: 'Processor' }, { key: 'ram', label: 'RAM' }, { key: 'storage', label: 'Storage' },
    { key: 'gpu', label: 'Graphics' },
  ],
  Laptop: [
    { key: 'cpu', label: 'Processor' }, { key: 'ram', label: 'RAM' }, { key: 'storage', label: 'Storage' },
    { key: 'display', label: 'Display' }, { key: 'battery', label: 'Battery' },
  ],
  Server: [
    { key: 'cpu', label: 'Processor' }, { key: 'ram', label: 'RAM' }, { key: 'storage', label: 'Storage / RAID' },
    { key: 'raid', label: 'RAID Controller' }, { key: 'form', label: 'Form Factor' },
    { key: 'network', label: 'Network Ports' }, { key: 'power', label: 'PSU' },
  ],
  Monitor: [
    { key: 'size', label: 'Screen Size' }, { key: 'resolution', label: 'Resolution' },
    { key: 'panel', label: 'Panel Type' }, { key: 'refresh_rate', label: 'Refresh Rate' }, { key: 'ports', label: 'Ports' },
  ],
  Printer: [
    { key: 'print_tech', label: 'Print Technology' }, { key: 'color', label: 'Color / Mono' },
    { key: 'print_speed', label: 'Print Speed' }, { key: 'max_paper', label: 'Max Paper Size' },
    { key: 'duplex', label: 'Duplex' }, { key: 'connectivity', label: 'Connectivity' },
  ],
  Scanner: [
    { key: 'scan_speed', label: 'Scan Speed' }, { key: 'resolution', label: 'Optical Resolution' },
    { key: 'max_paper', label: 'Max Paper Size' }, { key: 'adf', label: 'ADF Capacity' }, { key: 'connectivity', label: 'Connectivity' },
  ],
  Router: [
    { key: 'ports', label: 'Ports' }, { key: 'wifi', label: 'Wi-Fi Standard' }, { key: 'throughput', label: 'Throughput' },
    { key: 'firmware', label: 'Firmware' }, { key: 'ip', label: 'IP Address' },
  ],
  Switch: [
    { key: 'ports', label: 'No. of Ports' }, { key: 'managed', label: 'Managed / Unmanaged' },
    { key: 'capacity', label: 'Switching Capacity' }, { key: 'vlan', label: 'VLAN Support' }, { key: 'ip', label: 'Management IP' },
  ],
  Projector: [
    { key: 'lumens', label: 'Brightness' }, { key: 'resolution', label: 'Native Resolution' },
    { key: 'throw', label: 'Throw Ratio' }, { key: 'lamp', label: 'Lamp Life' }, { key: 'connectivity', label: 'Connectivity' },
  ],
  Phone: [
    { key: 'os', label: 'OS' }, { key: 'cpu', label: 'Processor' }, { key: 'ram', label: 'RAM' },
    { key: 'storage', label: 'Storage' }, { key: 'sim', label: 'SIM' }, { key: 'imei', label: 'IMEI' },
  ],
  Tablet: [
    { key: 'os', label: 'OS' }, { key: 'cpu', label: 'Processor' }, { key: 'ram', label: 'RAM' },
    { key: 'storage', label: 'Storage' }, { key: 'display', label: 'Display' },
  ],
  AC: [
    { key: 'capacity', label: 'Cooling Capacity' }, { key: 'ac_type', label: 'Type' },
    { key: 'energy_star', label: 'Energy Rating' }, { key: 'refrigerant', label: 'Refrigerant' }, { key: 'power', label: 'Power Input' },
  ],
  UPS: [
    { key: 'kva', label: 'KVA Rating' }, { key: 'kw', label: 'Power (kW)' }, { key: 'battery', label: 'Battery Type' },
    { key: 'backup', label: 'Backup Time' }, { key: 'input_v', label: 'Input Voltage' }, { key: 'phases', label: 'Phases' },
  ],
  'HDPC Machine': [
    { key: 'clamping_force', label: 'Clamping Force' }, { key: 'shot_weight', label: 'Shot Weight' },
    { key: 'injection_pressure', label: 'Injection Pressure' }, { key: 'platen_size', label: 'Platen Size' },
    { key: 'shot_volume', label: 'Shot Volume' }, { key: 'cycle_time', label: 'Avg Cycle Time' },
    { key: 'control_system', label: 'Control System' }, { key: 'power_kw', label: 'Power Consumption' },
    { key: 'year_mfg', label: 'Year of Manufacture' }, { key: 'alloy', label: 'Suitable Alloy' },
  ],
  'LPDC Machine': [
    { key: 'clamping_force', label: 'Clamping Force' }, { key: 'furnace_cap', label: 'Furnace Capacity' },
    { key: 'op_pressure', label: 'Operating Pressure' }, { key: 'mold_size', label: 'Mold Size' },
    { key: 'cycle_time', label: 'Avg Cycle Time' }, { key: 'control_system', label: 'Control System' },
    { key: 'power_kw', label: 'Power Consumption' }, { key: 'year_mfg', label: 'Year of Manufacture' }, { key: 'alloy', label: 'Alloy Handled' },
  ],
  GDC: [
    { key: 'mold_capacity', label: 'Mold Capacity' }, { key: 'tilt_angle', label: 'Tilt Angle Range' },
    { key: 'op_temp', label: 'Operating Temp.' }, { key: 'mold_material', label: 'Mold Material' },
    { key: 'cycle_time', label: 'Avg Cycle Time' }, { key: 'control_system', label: 'Control System' },
    { key: 'power_kw', label: 'Power Consumption' }, { key: 'alloy', label: 'Alloy Handled' },
  ],
  VMC: [
    { key: 'table_size', label: 'Table Size' }, { key: 'xyz_travel', label: 'X / Y / Z Travel' },
    { key: 'spindle_rpm', label: 'Spindle Speed' }, { key: 'spindle_kw', label: 'Spindle Power' },
    { key: 'tool_mag', label: 'Tool Magazine (ATC)' }, { key: 'cnc_control', label: 'CNC Control' },
    { key: 'axes', label: 'No. of Axes' }, { key: 'accuracy', label: 'Positioning Accuracy' },
    { key: 'power_kw', label: 'Power Consumption' }, { key: 'year_mfg', label: 'Year of Manufacture' },
  ],
  HMC: [
    { key: 'pallet_size', label: 'Pallet Size' }, { key: 'xyz_travel', label: 'X / Y / Z Travel' },
    { key: 'spindle_rpm', label: 'Spindle Speed' }, { key: 'spindle_kw', label: 'Spindle Power' },
    { key: 'tool_mag', label: 'Tool Magazine (ATC)' }, { key: 'cnc_control', label: 'CNC Control' },
    { key: 'pallets', label: 'No. of Pallets' }, { key: 'axes', label: 'No. of Axes' },
    { key: 'accuracy', label: 'Positioning Accuracy' }, { key: 'power_kw', label: 'Power Consumption' },
    { key: 'year_mfg', label: 'Year of Manufacture' },
  ],
};

const SHOW_OS_LICENSE = new Set(['Desktop', 'CPU', 'Laptop', 'Server', 'Phone', 'Tablet']);

function parseSpecs(raw) {
  if (!raw) return {};
  try { const v = JSON.parse(raw); return (v && typeof v === 'object' && !Array.isArray(v)) ? v : null; }
  catch { return null; }
}

function amcBadge(c) {
  if (c.is_expired) return { kind: 'bk-rejected', label: 'Expired' };
  if (c.is_expiring_soon) return { kind: 'bk-pending', label: 'Expiring soon' };
  if (c.status === 'renewed') return { kind: 'bk-cancelled', label: 'Renewed' };
  if (c.status === 'cancelled') return { kind: 'bk-cancelled', label: 'Cancelled' };
  return { kind: 'bk-approved', label: 'Active' };
}

function useApprovedUsers() {
  const { data } = useFetch(() => api('/api/admin/users' + qs({ status: 'approved', limit: 500 })), []);
  return data || [];
}

export default function AssetDetail() {
  const { user } = useAuth();
  const isManager = user?.role === 'admin' || user?.is_asset_manager;
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: a, error, loading, reload } = useFetch(() => api(`/api/assets/${id}`), [id]);
  const users = useApprovedUsers();
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [assigning, setAssigning] = useState(false);
  const [assignTo, setAssignTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');

  // Warranty reminder
  const [reminderDays, setReminderDays] = useState('');
  const [reminderEmails, setReminderEmails] = useState('');
  const [reminderBusy, setReminderBusy] = useState(false);
  const saveReminder = async () => {
    setReminderBusy(true);
    try {
      await api(`/api/assets/${id}/warranty-reminder`, { method: 'PATCH', json: { reminder_days: reminderDays || null, reminder_emails: reminderEmails || null } });
      await reload();
      setMsg({ error: '', ok: 'Warranty reminder saved.' });
    } catch (err) { setMsg({ error: err.message, ok: '' }); }
    finally { setReminderBusy(false); }
  };

  // Repair & Maintenance
  const REPAIR_EMPTY = { repair_type: 'repair', date: '', description: '', done_by: '', cost: '', status: 'completed', next_due: '', notes: '' };
  const [showRepairForm, setShowRepairForm] = useState(false);
  const [repairForm, setRepairForm] = useState(REPAIR_EMPTY);
  const [repairBusy, setRepairBusy] = useState(false);
  const [editingRepair, setEditingRepair] = useState(null);
  const [editRepairForm, setEditRepairForm] = useState(REPAIR_EMPTY);

  if (loading && !a) return <Loading />;
  if (error && !a)
    return (
      <div>
        <ErrorBox error={error} />
        <Breadcrumb trail={[['Company Assets', '/admin/assets']]} />
      </div>
    );
  if (!a) return null;

  const isAssignedUser = a?.assigned_to?.id === user?.id;
  const canLogRepair = isManager || isAssignedUser || !!user?.can_create_assets;

  const run = async (fn, okText) => {
    setBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      await fn();
      await reload();
      if (okText) setMsg({ error: '', ok: okText });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = (status) => run(() => api(`/api/assets/${a.id}/status`, { method: 'PATCH', json: { status } }), `Status changed to ${STATUS_LABEL[status]}`);

  const submitRepair = async (e) => {
    e.preventDefault();
    setRepairBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      const payload = { ...repairForm, cost: repairForm.cost !== '' ? Number(repairForm.cost) : null, next_due: repairForm.next_due || null };
      await api(`/api/assets/${a.id}/repairs`, { method: 'POST', json: payload });
      setRepairForm(REPAIR_EMPTY);
      setShowRepairForm(false);
      await reload();
      setMsg({ error: '', ok: 'Entry logged.' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setRepairBusy(false);
    }
  };

  const saveRepairEdit = async (e) => {
    e.preventDefault();
    setRepairBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      const payload = { ...editRepairForm, cost: editRepairForm.cost !== '' ? Number(editRepairForm.cost) : null, next_due: editRepairForm.next_due || null };
      await api(`/api/assets/${a.id}/repairs/${editingRepair}`, { method: 'PATCH', json: payload });
      setEditingRepair(null);
      await reload();
      setMsg({ error: '', ok: 'Entry updated.' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setRepairBusy(false);
    }
  };

  const deleteRepair = async (rid) => {
    if (!window.confirm('Delete this entry?')) return;
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/assets/${a.id}/repairs/${rid}`, { method: 'DELETE' });
      await reload();
      setMsg({ error: '', ok: 'Entry deleted.' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const openEditRepair = (r) => {
    setEditRepairForm({ repair_type: r.repair_type, date: r.date || '', description: r.description || '', done_by: r.done_by || '', cost: r.cost != null ? String(r.cost) : '', status: r.status, next_due: r.next_due || '', notes: r.notes || '' });
    setEditingRepair(r.id);
  };

  const openAssign = () => {
    setAssignTo(a.assigned_to ? String(a.assigned_to.id) : '');
    setAssigning(true);
  };
  const doAssign = (e) => {
    e.preventDefault();
    run(
      () => api(`/api/assets/${a.id}/assign`, { method: 'PATCH', json: { assigned_to_id: assignTo ? Number(assignTo) : null } }),
      assignTo ? 'Asset assigned' : 'Asset unassigned - back in the pool'
    ).then(() => setAssigning(false));
  };
  const doRevoke = () => {
    if (!window.confirm(`Revoke ${a.tag} from ${a.assigned_to?.name}? They will receive an email notification.`)) return;
    run(
      () => api(`/api/assets/${a.id}/assign`, { method: 'PATCH', json: { assigned_to_id: null } }),
      `Asset revoked from ${a.assigned_to?.name}`
    );
  };

  const removeAsset = async () => {
    const covering = a.amc_contracts || [];
    const amcNote = covering.length
      ? `\n\nThis asset is covered by: ${covering.map((c) => `${c.code} (${c.title})`).join(', ')}. Deleting the asset will remove it from that AMC coverage - the contract itself stays, in case it also covers other assets.`
      : '';
    if (!window.confirm(`Delete asset ${a.tag}? This cannot be undone.${amcNote}`)) return;
    try {
      await api(`/api/assets/${a.id}`, { method: 'DELETE' });
      navigate('/admin/assets', { state: { toast: 'Asset deleted' } });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const openAttachment = async (att) => {
    try {
      const blob = await api(`/api/assets/${a.id}/attachments/${att.id}`, { blob: true });
      const url = URL.createObjectURL(blob);
      if (!window.open(url, '_blank')) {
        const el = document.createElement('a');
        el.href = url;
        el.download = att.filename;
        el.click();
      }
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  return (
    <div>
      <Breadcrumb trail={[['Company Assets', '/admin/assets'], [a.tag]]} />
      <div className="page-head">
        <div>
          <h1>
            {a.tag} — {a.type}
          </h1>
          <div className="row">
            <span className="muted small">Asset #{a.id}</span>
            <Badge kind={STATUS_BADGE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
            {a.brand && <span className="chip">{a.brand}{a.model ? ` ${a.model}` : ''}</span>}
          </div>
        </div>
        <div className="row">
          <BackButton fallback="/admin/assets" />
          {isManager && (
            <>
              <button className="secondary" onClick={() => navigate(`/admin/assets/${a.id}/edit`)}>Edit</button>
              <button className="danger" onClick={removeAsset}>Delete</button>
            </>
          )}
        </div>
      </div>

      <div className="tabs" style={{ marginBottom: 16 }}>
        <button type="button" className={activeTab === 'overview' ? 'active' : ''} onClick={() => setActiveTab('overview')}>Overview</button>
        <button type="button" className={activeTab === 'repairs' ? 'active' : ''} onClick={() => setActiveTab('repairs')}>
          Repair &amp; Maintenance {(a.repairs || []).length > 0 && <span className="chip" style={{ marginLeft: 4 }}>{(a.repairs || []).length}</span>}
        </button>
      </div>

      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />

      {activeTab === 'overview' && isManager && (
        <div className="card">
          <div className="row">
            <Select value={a.status} onChange={(e) => changeStatus(e.target.value)} disabled={busy}>
              {Object.entries(STATUS_LABEL).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
            <button className="secondary" onClick={openAssign} disabled={busy}>
              {a.assigned_to ? 'Reassign' : 'Assign'}
            </button>
            {a.assigned_to && (
              <button className="secondary" style={{ color: 'var(--accent)' }} onClick={doRevoke} disabled={busy}>
                Revoke from {a.assigned_to.name}
              </button>
            )}
          </div>
        </div>
      )}

      {activeTab === 'overview' && assigning && (
        <form className="card" onSubmit={doAssign} style={{ borderLeft: '4px solid var(--accent)' }}>
          <h2>Assign {a.tag}</h2>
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
            <button disabled={busy}>Save</button>
            <button type="button" className="secondary" onClick={() => setAssigning(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {activeTab === 'overview' && <>
      <div className="grid2">
        <div className="card">
          <h2>Basic info</h2>
          <dl className="kv">
            <dt>Type / Category</dt>
            <dd>{a.type}</dd>
            <dt>Brand</dt>
            <dd>{a.brand || <span className="muted">Not recorded</span>}</dd>
            <dt>Model</dt>
            <dd>{a.model || <span className="muted">Not recorded</span>}</dd>
            <dt>Serial number</dt>
            <dd>{a.serial_number || <span className="muted">Not recorded</span>}</dd>
            <dt>SAP product code</dt>
            <dd>{a.sap_product_code || <span className="muted">Not recorded</span>}</dd>
            <dt>Status</dt>
            <dd><Badge kind={STATUS_BADGE[a.status]}>{STATUS_LABEL[a.status]}</Badge></dd>
          </dl>
        </div>

        <div className="card">
          <h2>Purchase info</h2>
          <dl className="kv">
            <dt>Vendor</dt>
            <dd>{a.vendor ? a.vendor.name : <span className="muted">Not recorded</span>}</dd>
            <dt>Purchase date</dt>
            <dd>{a.purchase_date ? fmtDay(a.purchase_date) : <span className="muted">Not recorded</span>}</dd>
            <dt>Age of asset</dt>
            <dd>{a.purchase_date && fmtAge(a.purchase_date) ? fmtAge(a.purchase_date) : <span className="muted">Not recorded</span>}</dd>
            <dt>Invoice no.</dt>
            <dd>{a.invoice_no || <span className="muted">Not recorded</span>}</dd>
            <dt>Cost</dt>
            <dd>{a.purchase_cost != null ? `₹${a.purchase_cost.toLocaleString()}` : <span className="muted">Not recorded</span>}</dd>
            <dt>Warranty start</dt>
            <dd>{a.warranty_start ? fmtDay(a.warranty_start) : <span className="muted">Not recorded</span>}</dd>
            <dt>Warranty end</dt>
            <dd>{a.warranty_end ? fmtDay(a.warranty_end) : <span className="muted">Not recorded</span>}</dd>
            {a.warranty_reminder_days && (
              <>
                <dt>Warranty reminders</dt>
                <dd>{a.warranty_reminder_days} days before expiry</dd>
              </>
            )}
            {a.warranty_reminder_emails && (
              <>
                <dt>Reminder emails</dt>
                <dd>{a.warranty_reminder_emails}</dd>
              </>
            )}
          </dl>
          {isManager && a.warranty_end && (
            <div style={{ marginTop: 14, padding: '12px 14px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
              <div style={{ fontWeight: 600, marginBottom: 10 }}>⏰ Warranty Expiry Reminder</div>
              <div className="grid2" style={{ gap: 12, marginBottom: 10 }}>
                <div className="field" style={{ margin: 0 }}>
                  <label>Reminder days before expiry</label>
                  <input
                    value={reminderDays}
                    onChange={(e) => setReminderDays(e.target.value)}
                    placeholder={a.warranty_reminder_days || 'e.g. 60,30,15,7'}
                    maxLength={100}
                  />
                  <small className="muted">Comma-separated. Only applies when an expiry date is set.</small>
                </div>
                <div className="field" style={{ margin: 0 }}>
                  <label>Reminder email addresses</label>
                  <input
                    value={reminderEmails}
                    onChange={(e) => setReminderEmails(e.target.value)}
                    placeholder={a.warranty_reminder_emails || 'it@example.com, manager@example.com'}
                    maxLength={500}
                  />
                  <small className="muted">Extra recipients. Admins are always notified.</small>
                </div>
              </div>
              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                <button type="button" className="sm" disabled={reminderBusy} onClick={saveReminder}>
                  {reminderBusy ? 'Saving…' : 'Save'}
                </button>
                {(a.warranty_reminder_days || a.warranty_reminder_emails) && (
                  <button type="button" className="secondary sm" disabled={reminderBusy}
                    onClick={async () => {
                      setReminderBusy(true);
                      try {
                        await api(`/api/assets/${id}/warranty-reminder`, { method: 'PATCH', json: { reminder_days: null, reminder_emails: null } });
                        setReminderDays('');
                        setReminderEmails('');
                        await reload();
                        setMsg({ error: '', ok: 'Warranty reminder cleared.' });
                      } catch (err) { setMsg({ error: err.message, ok: '' }); }
                      finally { setReminderBusy(false); }
                    }}>
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Assignment &amp; location</h2>
          <dl className="kv">
            <dt>Assigned to</dt>
            <dd>{a.assigned_to ? a.assigned_to.name : <span className="muted">Unassigned</span>}</dd>
            <dt>Owner department</dt>
            <dd>{a.owner_department || a.department || <span className="muted">Not recorded</span>}</dd>
            <dt>Assigned department</dt>
            <dd>
              {a.department || <span className="muted">Not recorded</span>}
              {a.owner_department && a.department && a.owner_department.trim().toLowerCase() !== a.department.trim().toLowerCase() && (
                <span className="badge bk-pending" style={{ marginLeft: 8 }}>Assigned from {a.owner_department}</span>
              )}
            </dd>
            <dt>Location</dt>
            <dd>{a.location || <span className="muted">Not recorded</span>}</dd>
            <dt>Assigned date</dt>
            <dd>{a.assigned_date ? fmtDay(a.assigned_date) : <span className="muted">Not recorded</span>}</dd>
          </dl>
        </div>

        <div className="card">
          <h2>Specifications</h2>
          {(() => {
            const schema = SPEC_SCHEMA[a.type];
            const parsed = parseSpecs(a.specs);
            const showOsLic = SHOW_OS_LICENSE.has(a.type);
            const hasStructured = schema && parsed !== null;
            const structuredFields = hasStructured
              ? schema.filter((f) => parsed[f.key])
              : [];
            const hasAny = hasStructured
              ? structuredFields.length > 0 || (showOsLic && (a.os_name || a.license_key))
              : !!(a.specs || (showOsLic && (a.os_name || a.license_key)));
            if (!hasAny) return <div className="muted">No specifications recorded.</div>;
            return (
              <dl className="kv">
                {hasStructured ? (
                  structuredFields.map((f) => (
                    <span key={f.key}>
                      <dt>{f.label}</dt>
                      <dd>{parsed[f.key]}</dd>
                    </span>
                  ))
                ) : (
                  a.specs && (
                    <span>
                      <dt>Specs</dt>
                      <dd style={{ fontFamily: 'monospace', fontSize: 13, wordBreak: 'break-all' }}>{a.specs}</dd>
                    </span>
                  )
                )}
                {showOsLic && (
                  <>
                    {a.os_name && <span><dt>Operating system</dt><dd>{a.os_name}</dd></span>}
                    {a.license_key && <span><dt>License key</dt><dd style={{ fontFamily: 'monospace', fontSize: 13 }}>{a.license_key}</dd></span>}
                  </>
                )}
              </dl>
            );
          })()}
        </div>
      </div>

      <div className="card">
        <h2>Linked Licenses</h2>
        {(a.licenses || []).length === 0 ? (
          <div className="empty">No licenses assigned to this asset.</div>
        ) : (
          <ul className="timeline">
            {(a.licenses || []).map((l) => (
              <li key={l.license_id}>
                <span>
                  <Link to={`/admin/licenses/${l.license_id}`}>
                    {l.license_code} — {l.license_name}
                  </Link>
                  {l.publisher ? ` · ${l.publisher}` : ''}
                  <span className="chip" style={{ marginLeft: 6, textTransform: 'capitalize' }}>{l.license_type}</span>
                </span>
                <span className="muted small">
                  Assigned {fmtDay(l.assigned_at)} by {l.assigned_by_name}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <h2>Linked AMC</h2>
        {a.amc_contracts.length === 0 ? (
          <div className="empty">Not covered by any AMC contract.</div>
        ) : (
          <ul className="timeline">
            {a.amc_contracts.map((c) => {
              const b = amcBadge(c);
              return (
                <li key={c.id}>
                  <span>
                    <Link to={`/admin/amc/${c.id}`}>
                      {c.code} — {c.title}
                    </Link>
                    {c.contract_type ? ` · ${c.contract_type}` : ''}
                  </span>
                  <span className="muted small">
                    Ends {fmtDay(c.end_date)} · <Badge kind={b.kind}>{b.label}</Badge>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="card">
        <h2>Notes &amp; attachments</h2>
        <dl className="kv">
          <dt>Notes</dt>
          <dd>{a.notes || <span className="muted">—</span>}</dd>
        </dl>
        {a.attachments.length === 0 ? (
          <div className="empty">No invoice or warranty card attached.</div>
        ) : (
          a.attachments.map((att) => (
            <div className="comment" key={att.id}>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                <div>
                  <b>{att.content_type === 'application/pdf' ? '📄' : '🖼️'} {att.filename}</b>{' '}
                  <span className="muted small">
                    {sizeText(att.size)} · {att.uploaded_by_name} · {fmtDateTime(att.created_at)}
                  </span>
                </div>
                <button type="button" className="secondary sm" onClick={() => openAttachment(att)}>Open</button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <div className="row spread">
          <h2>History</h2>
          <Link to={`/admin/assets/${a.id}/history`} className="muted small">Open full history page →</Link>
        </div>
        {a.history.length === 0 ? (
          <div className="empty">No history yet.</div>
        ) : (
          <ul className="timeline">
            {a.history.slice(0, 5).map((h) => (
              <li key={h.id}>
                <span>{h.event}</span>
                <span className="muted small">
                  {h.by_user_name} · {fmtDateTime(h.created_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      </>}

      {activeTab === 'repairs' && (
        <div>
          {canLogRepair && (
            <div className="card" style={{ marginBottom: 16 }}>
              <div className="row spread">
                <h2 style={{ margin: 0 }}>Repair &amp; Maintenance Log</h2>
                {!showRepairForm && (
                  <button onClick={() => { setRepairForm(REPAIR_EMPTY); setShowRepairForm(true); }}>+ Log Entry</button>
                )}
              </div>

              {showRepairForm && (
                <form onSubmit={submitRepair} style={{ marginTop: 16 }}>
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
            </div>
          )}

          <div className="card">
            {(a.repairs || []).length === 0 ? (
              <div className="empty">No repair or maintenance entries yet.</div>
            ) : (
              <ul className="timeline">
                {(a.repairs || []).map((r) => (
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
                      {isManager && (
                        <div className="row" style={{ gap: 6, alignSelf: 'flex-start' }}>
                          <button type="button" className="secondary sm" onClick={() => openEditRepair(r)}>Edit</button>
                          <button type="button" className="danger sm" onClick={() => deleteRepair(r.id)}>Delete</button>
                        </div>
                      )}
                      {!isManager && r.created_by_id === user?.id && (
                        <div className="row" style={{ gap: 6, alignSelf: 'flex-start' }}>
                          <button type="button" className="secondary sm" onClick={() => openEditRepair(r)}>Edit</button>
                        </div>
                      )}
                    </li>
                  )
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
