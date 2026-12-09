import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { AutoCodeBadge, Breadcrumb, ErrorBox, ImportModal, Loading, Success, downloadBlob, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

const EMPTY = {
  name: '', sap_code: '', services: '', contact_name: '', phone: '', email: '',
  alt_contact_name: '', alt_phone: '', address: '', payment_terms: '', notes: '', status: '',
};

export default function VendorForm() {
  const { id } = useParams();
  const editId = id ? Number(id) : null;
  const navigate = useNavigate();
  const { data: existing, loading: loadingExisting } = useFetch(
    () => (editId ? api(`/api/vendors/${editId}`) : Promise.resolve(null)),
    [editId]
  );
  const { data: nextCode } = useFetch(() => (editId ? Promise.resolve(null) : api('/api/vendors/next-code')), [editId]);
  const [f, setF] = useState(EMPTY);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const downloadTemplate = async () => {
    try {
      downloadBlob(await api('/api/vendors/import-template', { blob: true }), 'vendor-import-template.xlsx');
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  useEffect(() => {
    if (existing) {
      setF({
        name: existing.name, sap_code: existing.sap_code || '', services: (existing.services || []).join(', '),
        contact_name: existing.contact_name || '', phone: existing.phone || '', email: existing.email || '',
        alt_contact_name: existing.alt_contact_name || '', alt_phone: existing.alt_phone || '',
        address: existing.address || '', payment_terms: existing.payment_terms || '', notes: existing.notes || '',
        status: existing.status || '',
      });
    }
  }, [existing]);

  if (editId && loadingExisting && !existing) return <Loading />;
  if (editId && !loadingExisting && !existing) {
    return (
      <div>
        <ErrorBox error="Vendor not found." />
        <Breadcrumb trail={[['Vendors', '/admin/vendors'], ['Edit Vendor']]} />
      </div>
    );
  }

  const resetForAnother = () => setF(EMPTY);

  const save = async (e, addAnother = false) => {
    e.preventDefault();
    setMsg({ error: '', ok: '' });
    setSaving(true);
    const payload = {
      name: f.name.trim(), sap_code: f.sap_code.trim(),
      services: f.services.split(',').map((s) => s.trim()).filter(Boolean),
      contact_name: f.contact_name || null, phone: f.phone || null, email: f.email || null,
      alt_contact_name: f.alt_contact_name || null, alt_phone: f.alt_phone || null,
      address: f.address || null, payment_terms: f.payment_terms || null, notes: f.notes || null,
    };
    if (f.status) payload.status = f.status;
    try {
      if (editId) {
        await api(`/api/vendors/${editId}`, { method: 'PATCH', json: payload });
      } else {
        await api('/api/vendors', { method: 'POST', json: payload });
      }
      if (addAnother) {
        resetForAnother();
        setMsg({ error: '', ok: 'Vendor added. Add another below.' });
      } else {
        navigate('/admin/vendors', { state: { toast: editId ? 'Vendor updated' : 'Vendor added' } });
      }
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      {importOpen && (
        <ImportModal
          title="Import vendors"
          description="Upload a filled-in copy of the import template (.xlsx, or .csv with the same columns). Each row is validated on its own, so a few bad rows do not stop the good ones."
          endpoint="/api/vendors/import"
          itemLabel="vendor"
          onClose={() => setImportOpen(false)}
          onDone={(m) => {
            setImportOpen(false);
            navigate('/admin/vendors', { state: { toast: m } });
          }}
        />
      )}
      <Breadcrumb trail={[['Vendors', '/admin/vendors'], [editId ? 'Edit Vendor' : 'Add Vendor']]} />
      <div className="page-head">
        <div>
          <h1>{editId ? `Edit Vendor${existing ? ` — ${existing.name}` : ''}` : 'Add Vendor'}</h1>
          <span className="muted">Suppliers and AMC service providers</span>
          {!editId && <AutoCodeBadge label="Vendor code will be:" code={nextCode?.code} />}
        </div>
        {!editId && (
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

      <form onSubmit={(e) => save(e, false)}>
        <ErrorBox error={msg.error} />
        <Success message={msg.ok} />

        <div className="card">
          <h2>Details</h2>
          <div className="grid3">
            <div className="field">
              <label>Name *</label>
              <input value={f.name} onChange={set('name')} required minLength={2} />
            </div>
            <div className="field">
              <label>Vendor Code</label>
              <input value={editId ? existing?.code || '' : nextCode?.code || '—'} disabled style={{ fontFamily: 'monospace', fontWeight: 700, letterSpacing: 1 }} />
              <span className="muted small">System-generated — assigned on save</span>
            </div>
            <div className="field">
              <label>SAP Code *</label>
              <input value={f.sap_code} onChange={set('sap_code')} placeholder="Enter SAP vendor code" required />
            </div>
          </div>
          <div className="grid3">
            <div className="field">
              <label>Services (comma separated)</label>
              <input value={f.services} onChange={set('services')} placeholder="AC, UPS, Printer" />
            </div>
            <div className="field">
              <label>Status {!editId && '(optional)'}</label>
              <Select value={f.status} onChange={set('status')}>
                <option value="">Default (Active)</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="blacklisted">Blacklisted</option>
              </Select>
            </div>
          </div>
        </div>

        <div className="card">
          <h2>Contact</h2>
          <div className="grid3">
            <div className="field">
              <label>Contact name</label>
              <input value={f.contact_name} onChange={set('contact_name')} />
            </div>
            <div className="field">
              <label>Phone</label>
              <input value={f.phone} onChange={set('phone')} />
            </div>
            <div className="field">
              <label>Email</label>
              <input type="email" value={f.email} onChange={set('email')} />
            </div>
          </div>
          <div className="grid3">
            <div className="field">
              <label>Alternate contact name</label>
              <input value={f.alt_contact_name} onChange={set('alt_contact_name')} />
            </div>
            <div className="field">
              <label>Alternate phone</label>
              <input value={f.alt_phone} onChange={set('alt_phone')} />
            </div>
            <div className="field">
              <label>Payment terms</label>
              <input value={f.payment_terms} onChange={set('payment_terms')} placeholder="Net 30" />
            </div>
          </div>
        </div>

        <div className="card">
          <h2>Other</h2>
          <div className="grid2">
            <div className="field">
              <label>Address</label>
              <input value={f.address} onChange={set('address')} />
            </div>
            <div className="field">
              <label>Notes</label>
              <input value={f.notes} onChange={set('notes')} />
            </div>
          </div>
        </div>

        <div className="row" style={{ marginBottom: 24 }}>
          <button disabled={saving}>Save</button>
          {!editId && (
            <button type="button" className="secondary" disabled={saving} onClick={(e) => save(e, true)}>
              Save &amp; Add Another
            </button>
          )}
          <button type="button" className="secondary" onClick={() => navigate('/admin/vendors')}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
