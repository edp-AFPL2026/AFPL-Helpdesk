import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { AutoCodeBadge, Breadcrumb, CurrencyInput, ErrorBox, ImportModal, Loading, downloadBlob, useDepartments, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

const KNOWN_PUBLISHERS = ['Anthropic', 'Adobe', 'Autodesk', 'Microsoft', 'OpenAI', 'SAP', 'WPS'];

// Derive license suggestions from asset inventory
function buildSuggestions(items) {
  const all = items || [];
  const name = (a) => `${a.name || ''} ${a.category || ''}`.toLowerCase();
  const count = (re) => all.filter((a) => re.test(name(a))).length;

  const devices = count(/laptop|desktop|pc\b|workstation|computer|macbook|notebook/);
  const servers = count(/server/);
  const phones  = count(/phone|mobile|ipad|tablet/);

  const list = [];
  if (devices > 0) {
    list.push({ name: 'Windows 11 Pro', publisher: 'Microsoft', license_type: 'oem',          scope: 'per_device', total_seats: devices, icon: '🖥️', reason: `${devices} device(s) in inventory` });
    list.push({ name: 'Microsoft 365 Apps', publisher: 'Microsoft', license_type: 'subscription', scope: 'per_user',   total_seats: devices, icon: '📧', reason: `${devices} device(s) in inventory` });
    list.push({ name: 'Endpoint Protection (Antivirus)', publisher: '', license_type: 'subscription', scope: 'per_device', total_seats: devices, icon: '🛡️', reason: `${devices} device(s) in inventory` });
  }
  if (servers > 0) {
    list.push({ name: 'Windows Server',    publisher: 'Microsoft', license_type: 'perpetual',    scope: 'per_device', total_seats: servers, icon: '🗄️', reason: `${servers} server(s) in inventory` });
    list.push({ name: 'SQL Server',        publisher: 'Microsoft', license_type: 'perpetual',    scope: 'per_device', total_seats: servers, icon: '🗃️', reason: `${servers} server(s) in inventory` });
  }
  if (phones > 0) {
    list.push({ name: 'Mobile Device Management (MDM)', publisher: '', license_type: 'subscription', scope: 'per_device', total_seats: phones, icon: '📱', reason: `${phones} mobile device(s) in inventory` });
  }
  // Scan asset names for well-known software
  const seen = new Set();
  all.forEach((a) => {
    const n = name(a);
    const add = (sug) => { if (!seen.has(sug.name)) { seen.add(sug.name); list.push(sug); } };
    if (/autocad|revit|inventor/.test(n))  add({ name: 'AutoCAD',                  publisher: 'Autodesk',  license_type: 'subscription', scope: 'per_user',   total_seats: 1, icon: '📐', reason: `Found in assets` });
    if (/adobe|photoshop|illustrator/.test(n)) add({ name: 'Adobe Creative Cloud', publisher: 'Adobe',     license_type: 'subscription', scope: 'per_user',   total_seats: 1, icon: '🎨', reason: `Found in assets` });
    if (/sap/.test(n)) add({ name: 'SAP Named User',               publisher: 'SAP',       license_type: 'subscription', scope: 'per_user',   total_seats: 1, icon: '📊', reason: `Found in assets` });
  });
  return list;
}

function SmartSuggest({ assetCount, suggestions, onApply }) {
  const [open, setOpen] = useState(false);
  if (!suggestions || suggestions.length === 0) return null;
  return (
    <div className="card" style={{ borderLeft: '4px solid var(--accent)', marginBottom: 0 }}>
      <div
        className="row spread"
        style={{ cursor: 'pointer', userSelect: 'none' }}
        onClick={() => setOpen((o) => !o)}
      >
        <div>
          <span style={{ fontWeight: 700 }}>💡 Smart Suggestions</span>
          <span className="muted small" style={{ marginLeft: 10 }}>
            {suggestions.length} license type(s) inferred from {assetCount} asset(s) — click to pre-fill the form
          </span>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>{open ? '▲ Hide' : '▼ Show'}</span>
      </div>
      {open && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
          {suggestions.map((s, i) => (
            <button
              key={i}
              type="button"
              className="secondary"
              style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', padding: '10px 16px', borderRadius: 10, minWidth: 220, textAlign: 'left', gap: 2 }}
              onClick={() => { onApply(s); setOpen(false); }}
            >
              <span style={{ fontWeight: 700, fontSize: 14 }}>{s.icon} {s.name}</span>
              <span className="muted small">{s.publisher || 'Publisher TBD'} · {s.license_type} · {s.scope.replace('_', '-')}</span>
              <span className="muted small" style={{ fontSize: 11 }}>{s.reason} · {s.total_seats} qty suggested</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const EMPTY = {
  name: '', publisher: '', publisher_other: '', license_type: 'perpetual', scope: 'per_user', version: '',
  total_seats: '', vendor_id: '', cost_per_seat: '', total_cost: '', purchase_date: '',
  start_date: '', expiry_date: '', auto_renew: false, invoice_no: '', sap_code: '',
  department: '', license_key: '', reminder_days: '', reminder_emails: '', description: '', notes: '',
};

function useVendors() {
  const { data } = useFetch(() => api('/api/vendors'), []);
  return data || [];
}

export default function LicenseForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const [searchParams] = useState(() => new URLSearchParams(window.location.search));
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [nextCode, setNextCode] = useState('');
  const vendors = useVendors();
  const { names: deptNames } = useDepartments();

  const { data: existing, loading: loadingExisting } = useFetch(
    () => (isEdit ? api(`/api/licenses/${id}`) : Promise.resolve(null)),
    [id],
  );

  // Smart suggestions — only fetch on new-license creation
  const { data: assetData } = useFetch(
    () => (!isEdit ? api('/api/assets?limit=300') : Promise.resolve(null)),
    [isEdit],
  );
  const assetItems = assetData?.items || [];
  const suggestions = !isEdit ? buildSuggestions(assetItems) : [];

  const applysuggestion = (s) => {
    const isKnown = KNOWN_PUBLISHERS.includes(s.publisher);
    setForm((f) => ({
      ...f,
      name: s.name,
      publisher: isKnown ? s.publisher : (s.publisher ? 'Other' : ''),
      publisher_other: isKnown ? '' : (s.publisher || ''),
      license_type: s.license_type,
      scope: s.scope,
      total_seats: String(s.total_seats || ''),
    }));
  };

  useEffect(() => {
    if (!isEdit) {
      api('/api/licenses/next-code').then((r) => setNextCode(r.code)).catch(() => {});
      // Pre-fill from ?prefill= (set by AssetForm's "Create license →" links)
      try {
        const raw = searchParams.get('prefill');
        if (raw) {
          const p = JSON.parse(decodeURIComponent(raw));
          const isKnown = KNOWN_PUBLISHERS.includes(p.publisher || '');
          setForm((f) => ({
            ...f,
            name: p.name || f.name,
            publisher: isKnown ? p.publisher : (p.publisher ? 'Other' : f.publisher),
            publisher_other: isKnown ? '' : (p.publisher || ''),
            license_type: p.license_type || f.license_type,
            scope: p.scope || f.scope,
            total_seats: p.total_seats != null ? String(p.total_seats) : f.total_seats,
          }));
        }
      } catch {}
    }
  }, [isEdit]);

  useEffect(() => {
    if (!existing) return;
    const knownPub = KNOWN_PUBLISHERS.includes(existing.publisher);
    setForm({
      name: existing.name || '',
      publisher: knownPub ? existing.publisher : (existing.publisher ? 'Other' : ''),
      publisher_other: knownPub ? '' : (existing.publisher || ''),
      license_type: existing.license_type || 'perpetual',
      scope: existing.scope || 'per_user',
      version: existing.version || '',
      total_seats: String(existing.total_seats ?? ''),
      vendor_id: existing.vendor_id ? String(existing.vendor_id) : '',
      cost_per_seat: existing.cost_per_seat != null ? String(existing.cost_per_seat) : '',
      total_cost: existing.total_cost != null ? String(existing.total_cost) : '',
      purchase_date: existing.purchase_date || '',
      start_date: existing.start_date || '',
      expiry_date: existing.expiry_date || '',
      auto_renew: Boolean(existing.auto_renew),
      invoice_no: existing.invoice_no || '',
      sap_code: existing.sap_code || '',
      department: existing.department || '',
      license_key: '',  // never prefilled for security; leave blank to keep existing
      reminder_days: existing.reminder_days || '',
      reminder_emails: existing.reminder_emails || '',
      description: existing.description || '',
      notes: existing.notes || '',
    });
  }, [existing]);

  const downloadTemplate = async () => {
    try {
      downloadBlob(await api('/api/licenses/import-template', { blob: true }), 'license-import-template.xlsx');
    } catch (err) {
      setMsg(err.message);
    }
  };

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const isSubscription = ['subscription', 'volume', 'enterprise', 'trial'].includes(form.license_type);

  // Auto-calculate total cost when seats or cost-per-seat changes
  const seats = Number(form.total_seats);
  const cps = Number(form.cost_per_seat);
  const autoTotal = seats > 0 && cps > 0 ? seats * cps : null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const payload = {
        name: form.name.trim(),
        publisher: (form.publisher === 'Other' ? form.publisher_other : form.publisher).trim(),
        license_type: form.license_type,
        scope: form.scope,
        version: form.version.trim() || null,
        total_seats: Number(form.total_seats),
        vendor_id: form.vendor_id ? Number(form.vendor_id) : null,
        cost_per_seat: form.cost_per_seat !== '' ? Number(form.cost_per_seat) : null,
        total_cost: form.total_cost !== '' ? Number(form.total_cost) : null,
        purchase_date: form.purchase_date || null,
        start_date: form.start_date || null,
        expiry_date: form.expiry_date || null,
        auto_renew: form.auto_renew,
        invoice_no: form.invoice_no.trim() || null,
        sap_code: form.sap_code.trim() || null,
        department: form.department.trim() || null,
        license_key: form.license_key.trim() || (isEdit ? undefined : null),
        reminder_days: form.reminder_days.trim() || null,
        reminder_emails: form.reminder_emails.trim() || null,
        description: form.description.trim() || null,
        notes: form.notes.trim() || null,
      };
      // On edit, don't send license_key if blank (means "keep existing")
      if (isEdit && !form.license_key.trim()) delete payload.license_key;

      if (isEdit) {
        await api(`/api/licenses/${id}`, { method: 'PATCH', json: payload });
        navigate(`/admin/licenses/${id}`, { state: { toast: 'License updated' } });
      } else {
        const created = await api('/api/licenses', { method: 'POST', json: payload });
        navigate(`/admin/licenses/${created.id}`, { state: { toast: 'License created' } });
      }
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (isEdit && loadingExisting) return <Loading />;

  return (
    <div>
      <Breadcrumb
        trail={[
          ['Licenses', '/admin/licenses'],
          isEdit ? [`Edit ${existing?.code || ''}`, `/admin/licenses/${id}`] : ['New License'],
        ]}
      />
      {importOpen && (
        <ImportModal
          title="Import licenses"
          description="Upload a filled-in copy of the import template (.xlsx, or .csv with the same columns). Each row is validated on its own, so a few bad rows do not stop the good ones."
          endpoint="/api/licenses/import"
          itemLabel="license"
          onClose={() => setImportOpen(false)}
          onDone={(m) => {
            setImportOpen(false);
            navigate('/admin/licenses', { state: { toast: m } });
          }}
        />
      )}

      <div className="page-head">
        <div>
          <h1>{isEdit ? `Edit ${existing?.code || 'License'}` : 'Add License'}</h1>
          {!isEdit && <AutoCodeBadge label="License code will be:" code={nextCode} />}
        </div>
        {!isEdit && (
          <div className="row">
            <button type="button" className="secondary sm" onClick={downloadTemplate}>
              Template
            </button>
            <button type="button" className="secondary sm" onClick={() => setImportOpen(true)}>
              Import
            </button>
          </div>
        )}
      </div>

      <ErrorBox error={msg} />

      {!isEdit && (
        <SmartSuggest
          assetCount={assetItems.length}
          suggestions={suggestions}
          onApply={applysuggestion}
        />
      )}

      <form onSubmit={handleSubmit}>
        {/* Identity */}
        <div className="card">
          <h2>Identity</h2>
          <div className="grid2">
            <div className="field">
              <label>Product name *</label>
              <input
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                placeholder="e.g. Windows 11 Pro, Microsoft 365 E3, SAP ECC Named User"
                required minLength={2} maxLength={160}
              />
            </div>
            <div className="field">
              <label>Publisher / Brand *</label>
              <Select
                value={form.publisher}
                onChange={(e) => set('publisher', e.target.value)}
                required
              >
                <option value="">— select publisher —</option>
                <option value="Anthropic" data-description="Claude, API access, AI assistant tools">Anthropic</option>
                <option value="Microsoft" data-description="Office 365, Windows, Azure, Visual Studio">Microsoft</option>
                <option value="OpenAI" data-description="ChatGPT, GPT-4, API access">OpenAI</option>
                <option value="SAP" data-description="ERP, CRM, HANA, business applications">SAP</option>
                <option value="WPS" data-description="WPS Office, Writer, Spreadsheets, Presentation">WPS</option>
                <option value="Other" data-description="Any other publisher not listed above">Other</option>
              </Select>
              {form.publisher === 'Other' && (
                <input
                  value={form.publisher_other}
                  onChange={(e) => set('publisher_other', e.target.value)}
                  placeholder="Enter publisher / brand name"
                  required
                  maxLength={80}
                  style={{ marginTop: 6 }}
                />
              )}
            </div>
            <div className="field">
              <label>License type *</label>
              <Select
                value={form.license_type}
                onChange={(e) => set('license_type', e.target.value)}
                required
              >
                <option value="perpetual" data-description="One-time purchase, never expires">Perpetual</option>
                <option value="subscription" data-description="Recurring fee, has an expiry date">Subscription</option>
                <option value="volume" data-description="Bulk / open license agreement (OLP, CSP)">Volume / Open Agreement</option>
                <option value="oem" data-description="Hardware-bound, non-transferable (Windows OEM)">OEM</option>
                <option value="enterprise" data-description="Multi-year EA or bulk commitment">Enterprise Agreement (EA)</option>
                <option value="trial" data-description="Evaluation or limited-use period">Trial / Evaluation</option>
              </Select>
            </div>
            <div className="field">
              <label>Assignment scope *</label>
              <Select
                value={form.scope}
                onChange={(e) => set('scope', e.target.value)}
                required
              >
                <option value="per_user" data-description="Named person — tied to a specific employee (M365, Claude seat)">Per-user</option>
                <option value="per_device" data-description="Tied to a machine / asset (Windows OEM, device-locked)">Per-device</option>
              </Select>
            </div>
            <div className="field">
              <label>Version</label>
              <input value={form.version} onChange={(e) => set('version', e.target.value)} placeholder="2021, 365, v3.0…" maxLength={40} />
            </div>
            <div className="field">
              <label>Quantity *</label>
              <input
                type="number" min={1} value={form.total_seats}
                onChange={(e) => set('total_seats', e.target.value)}
                required
              />
            </div>
          </div>
        </div>

        {/* Ownership & commercial */}
        <div className="card">
          <h2>Ownership &amp; Commercial</h2>
          <div className="grid2">
            <div className="field">
              <label>Vendor / reseller</label>
              <Select value={form.vendor_id} onChange={(e) => set('vendor_id', e.target.value)}>
                <option value="">— not linked —</option>
                {vendors.map((v) => (
                  <option key={v.id} value={String(v.id)} data-description={v.sap_code ? `SAP code: ${v.sap_code}` : ''}>{v.name}</option>
                ))}
              </Select>
            </div>
            <div className="field">
              <label>Department / cost center</label>
              <Select value={form.department} onChange={(e) => set('department', e.target.value)}>
                <option value="">— select department —</option>
                {deptNames.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            </div>
            <div className="field">
              <label>Cost per qty (₹)</label>
              <CurrencyInput value={form.cost_per_seat} onChange={(e) => set('cost_per_seat', e.target.value)} placeholder="e.g. 10,000" />
            </div>
            <div className="field">
              <label>Total cost (₹)
                {autoTotal !== null && (
                  <span className="muted small" style={{ marginLeft: 8, fontWeight: 400 }}>
                    = {seats} qty × ₹{cps.toLocaleString('en-IN')} — auto-calculated
                  </span>
                )}
              </label>
              <CurrencyInput
                value={autoTotal !== null && form.total_cost === '' ? String(autoTotal) : form.total_cost}
                onChange={(e) => set('total_cost', e.target.value)}
                placeholder={autoTotal !== null ? autoTotal.toLocaleString('en-IN') : 'e.g. 1,00,000'}
              />
              {autoTotal !== null && form.total_cost !== '' && Number(form.total_cost) !== autoTotal && (
                <span className="muted small">
                  Standard: ₹{autoTotal.toLocaleString('en-IN')} — your value differs (bulk discount?)
                </span>
              )}
            </div>
            <div className="field">
              <label>Invoice / PO number</label>
              <input value={form.invoice_no} onChange={(e) => set('invoice_no', e.target.value)} maxLength={80} />
            </div>
            <div className="field">
              <label>SAP product code</label>
              <input value={form.sap_code} onChange={(e) => set('sap_code', e.target.value)} maxLength={60} />
            </div>
          </div>
        </div>

        {/* Dates */}
        <div className="card">
          <h2>Dates</h2>
          <div className="grid3">
            <div className="field">
              <label>Purchase date</label>
              <input type="date" value={form.purchase_date} onChange={(e) => set('purchase_date', e.target.value)} />
            </div>
            <div className="field">
              <label>Start / activation date</label>
              <input type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} />
            </div>
            <div className="field">
              <label>Expiry / renewal date{isSubscription ? ' *' : ''}</label>
              <input
                type="date" value={form.expiry_date}
                onChange={(e) => set('expiry_date', e.target.value)}
                required={isSubscription}
              />
              {!isSubscription && <span className="muted small">Leave blank for perpetual licenses</span>}
            </div>
          </div>
          {isSubscription && (
            <label className="row" style={{ gap: 8, marginTop: 8 }}>
              <input type="checkbox" checked={form.auto_renew} onChange={(e) => set('auto_renew', e.target.checked)} />
              Auto-renews (subscription will renew automatically — no manual action needed at expiry)
            </label>
          )}
        </div>

        {/* Key & reminders */}
        <div className="card">
          <h2>License Key &amp; Reminders</h2>
          <div className="grid2">
            <div className="field">
              <label>License key / activation code</label>
              <input
                type="password"
                autoComplete="new-password"
                value={form.license_key}
                onChange={(e) => set('license_key', e.target.value)}
                maxLength={400}
                placeholder={isEdit ? '(leave blank to keep existing key)' : 'Stored encrypted, visible only to admin/asset manager'}
              />
              <span className="muted small">Stored encrypted. Only admin and asset managers can reveal it.</span>
            </div>
            <div className="field">
              <label>Reminder days before expiry</label>
              <input
                value={form.reminder_days}
                onChange={(e) => set('reminder_days', e.target.value)}
                placeholder="e.g. 60,30,15,7"
                maxLength={100}
              />
              <span className="muted small">Comma-separated. Only applies when an expiry date is set.</span>
            </div>
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label>Reminder email addresses</label>
              <input
                value={form.reminder_emails}
                onChange={(e) => set('reminder_emails', e.target.value)}
                placeholder="it@example.com, manager@example.com"
                maxLength={500}
              />
            </div>
          </div>
        </div>

        {/* Description & Notes */}
        <div className="card">
          <div className="field">
            <label>Description</label>
            <input
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="e.g. 10 named-user seats for finance team, includes Teams + OneDrive"
              maxLength={300}
            />
            <span className="muted small">Short summary shown on the license detail page.</span>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>Notes</label>
            <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={3} />
          </div>
        </div>

        <div className="row" style={{ gap: 10 }}>
          <button type="submit" disabled={busy}>{busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create license'}</button>
          <button type="button" className="secondary" onClick={() => navigate(isEdit ? `/admin/licenses/${id}` : '/admin/licenses')}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
