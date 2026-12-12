import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { AutoCodeBadge, Breadcrumb, CurrencyInput, ErrorBox, ImportModal, Loading, Success, downloadBlob, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import ComboInput from '../components/ComboInput.jsx';

const CONTRACT_TYPE_OPTIONS = ['Comprehensive', 'Non-comprehensive'];
const PAYMENT_TERMS_OPTIONS = ['Advance', 'Net 15', 'Net 30', 'Net 45', 'Net 60', 'Quarterly', 'On delivery'];

const GROUP_LABELS = {
  it_major: 'IT Asset',
  it_minor: 'IT Accessory',
  office_equipment: 'Office Equipment',
  non_it_machine: 'Non-IT Machine',
};
const GROUP_ORDER = ['it_major', 'office_equipment', 'non_it_machine', 'it_minor'];

function warrantyStatus(warranty_end) {
  if (!warranty_end) return 'none';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = new Date(warranty_end);
  const daysLeft = Math.floor((end - today) / 86400000);
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= 90) return 'expiring';
  return 'active';
}

const WARRANTY_META = {
  expired:  { label: 'Out of warranty',  color: '#c62828', bg: 'rgba(198,40,40,.1)',  dot: '●' },
  expiring: { label: 'Expiring soon',    color: '#e65100', bg: 'rgba(230,81,0,.1)',   dot: '●' },
  active:   { label: 'In warranty',      color: '#2e7d32', bg: 'rgba(46,125,50,.08)', dot: '●' },
  none:     { label: 'No warranty info', color: '#757575', bg: 'rgba(0,0,0,.05)',      dot: '●' },
};

const EMPTY = {
  vendor_id: '', contract_no: '', sap_code: '', contract_type: '', start_date: '', end_date: '', renewal_date: '',
  annual_cost: '', payment_terms: '', visits_included: '', reminder_days: '', reminder_emails: '', notes: '',
};

function useVendors() {
  const { data } = useFetch(() => api('/api/vendors'), []);
  return data || [];
}
function useAssets(includeMinor) {
  const { data } = useFetch(
    () => api('/api/assets' + qs({ limit: 200, ...(!includeMinor && { asset_class: 'major' }) })),
    [includeMinor],
  );
  return (data && data.items) || [];
}

function WarrantyBadge({ warranty_end }) {
  const status = warrantyStatus(warranty_end);
  const m = WARRANTY_META[status];
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: '.72rem', fontWeight: 600,
      color: m.color, background: m.bg, borderRadius: 10, padding: '1px 7px', whiteSpace: 'nowrap',
    }}>
      <span style={{ fontSize: '.6rem' }}>{m.dot}</span>
      {m.label}
      {warranty_end && status !== 'expired' && (
        <span style={{ fontWeight: 400, opacity: .75 }}>· {new Date(warranty_end).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
      )}
    </span>
  );
}

/**
 * Smart asset picker for 500+ assets. Users first pick a group (IT Asset / Office Equipment /
 * Non-IT Machine / IT Accessory), then search within it. Each row shows a warranty badge.
 * Selecting an in-warranty asset shows an advisory panel.
 */
function AssetPicker({ assets, selected, onToggle, onClearAll, includeMinor, onToggleMinor }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [activeGroup, setActiveGroup] = useState(null); // null = show all groups, string = one group
  const wrap = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const byId = (id) => assets.find((a) => a.id === id);

  // Per-group counts for the pill buttons
  const groupCounts = GROUP_ORDER.reduce((acc, gk) => {
    acc[gk] = assets.filter((a) => (a.asset_group || '') === gk).length;
    return acc;
  }, {});

  // Assets shown in the dropdown — filtered by active group + search query
  const qLow = q.trim().toLowerCase();
  const poolByGroup = activeGroup
    ? assets.filter((a) => (a.asset_group || '') === activeGroup)
    : assets;
  const WARRANTY_PRIORITY = { expired: 0, none: 1, expiring: 2, active: 3 };
  const sortByWarranty = (arr) => [...arr].sort((a, b) =>
    (WARRANTY_PRIORITY[warrantyStatus(a.warranty_end)] ?? 4) - (WARRANTY_PRIORITY[warrantyStatus(b.warranty_end)] ?? 4)
  );
  const shownAssets = sortByWarranty(qLow
    ? poolByGroup.filter((a) =>
        `${a.tag} ${a.type} ${a.brand || ''} ${a.model || ''} ${a.sap_product_code || ''} ${a.department || ''}`.toLowerCase().includes(qLow))
    : poolByGroup);

  // Smart advisory: in-warranty selected assets
  const inWarrantySelected = selected.map(byId).filter(Boolean).filter((a) => warrantyStatus(a.warranty_end) === 'active');

  const selectGroup = (gk) => {
    setActiveGroup(gk);
    setQ('');
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  return (
    <div className="field" ref={wrap}>
      {/* Header row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <label style={{ margin: 0 }}>Covered assets {selected.length > 0 && <span style={{ fontWeight: 400, color: 'var(--muted)' }}>({selected.length} selected)</span>}</label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '.82rem', color: 'var(--muted)', cursor: 'pointer', fontWeight: 400 }}>
          <input type="checkbox" checked={includeMinor} onChange={onToggleMinor} style={{ width: 'auto', margin: 0 }} />
          Include accessories
        </label>
      </div>

      {/* Group filter pills */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {[{ key: null, label: 'All types', count: assets.length }, ...GROUP_ORDER.map((gk) => ({ key: gk, label: GROUP_LABELS[gk], count: groupCounts[gk] || 0 }))].map(({ key, label, count }) => {
          const isActive = activeGroup === key;
          // Count expired/expiring in this group for the warning dot
          const pool = key ? assets.filter((a) => (a.asset_group || '') === key) : assets;
          const needsAmc = pool.filter((a) => { const s = warrantyStatus(a.warranty_end); return s === 'expired' || s === 'none'; }).length;
          return (
            <button
              key={String(key)}
              type="button"
              onClick={() => { setActiveGroup(key); setQ(''); setOpen(false); }}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 5,
                padding: '5px 12px', borderRadius: 20, fontSize: '.82rem', fontWeight: isActive ? 700 : 500,
                cursor: 'pointer', border: isActive ? '2px solid var(--primary, #3a609c)' : '1.5px solid var(--border)',
                background: isActive ? 'rgba(58,96,156,.1)' : 'transparent',
                color: isActive ? 'var(--primary, #3a609c)' : 'var(--text, #1f2933)',
                transition: 'all .15s',
              }}
            >
              {label}
              <span style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                minWidth: 20, height: 18, borderRadius: 9, fontSize: '.72rem', fontWeight: 700, padding: '0 5px',
                background: isActive ? 'var(--primary, #3a609c)' : 'rgba(0,0,0,.08)',
                color: isActive ? '#fff' : 'var(--muted)',
              }}>{count}</span>
              {needsAmc > 0 && key !== null && (
                <span title={`${needsAmc} AMC candidate${needsAmc > 1 ? 's' : ''}`} style={{ color: '#c62828', fontSize: '.6rem', lineHeight: 1 }}>●</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Selected assets summary table */}
      {selected.length > 0 && (
        <div style={{ marginBottom: 8, border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 12px', background: 'rgba(58,96,156,.06)', borderBottom: '1px solid var(--border)' }}>
            <span style={{ fontSize: '.78rem', fontWeight: 700, color: 'var(--primary, #3a609c)', textTransform: 'uppercase', letterSpacing: '.04em' }}>
              {selected.length} asset{selected.length !== 1 ? 's' : ''} selected
            </span>
            <button type="button" onClick={onClearAll}
              style={{ fontSize: '.75rem', border: 'none', background: 'none', color: '#c62828', cursor: 'pointer', padding: 0, fontWeight: 600 }}>
              Clear all
            </button>
          </div>
          {selected.map((id) => {
            const a = byId(id);
            const ws = a ? warrantyStatus(a.warranty_end) : null;
            const wm = ws ? WARRANTY_META[ws] : null;
            const brandModel = a ? [a.brand, a.model].filter(Boolean).join(' ') : '';
            return (
              <div
                key={id}
                style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: '1px solid var(--border)', transition: 'background .15s' }}
              >
                {wm && <span style={{ fontSize: '.6rem', color: wm.color, flexShrink: 0 }}>●</span>}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: '.9rem' }}>{a ? a.tag : `#${id}`}</span>
                    <span style={{ fontSize: '.85rem', color: 'var(--muted)' }}>{a?.type}</span>
                    {wm && <span style={{ fontSize: '.72rem', fontWeight: 600, color: wm.color }}>{ws === 'expired' ? 'Out of warranty' : ws === 'expiring' ? 'Expiring soon' : ws === 'active' ? 'In warranty' : ''}</span>}
                  </div>
                  <div style={{ fontSize: '.8rem', color: 'var(--muted)', marginTop: 3, display: 'flex', flexWrap: 'wrap', gap: '2px 12px' }}>
                    {brandModel && <span><strong style={{ fontWeight: 600, color: 'var(--text)' }}>Model:</strong> {brandModel}</span>}
                    {a?.department && <span><strong style={{ fontWeight: 600, color: 'var(--text)' }}>Dept:</strong> {a.department}</span>}
                    {a?.sap_product_code && <span><strong style={{ fontWeight: 600, color: 'var(--text)' }}>SAP:</strong> {a.sap_product_code}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onToggle(id)}
                  style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#c62828', fontSize: '.72rem', fontWeight: 600, flexShrink: 0, padding: '4px 6px', borderRadius: 4 }}
                  onMouseEnter={e => e.currentTarget.style.background = 'rgba(198,40,40,.1)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'none'}
                >
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* In-warranty advisory */}
      {inWarrantySelected.length > 0 && (
        <div style={{ marginBottom: 10, padding: '8px 12px', borderRadius: 8, background: 'rgba(46,125,50,.07)', border: '1px solid rgba(46,125,50,.22)', fontSize: '.82rem' }}>
          <strong style={{ color: '#2e7d32' }}>Heads-up — {inWarrantySelected.length} in-warranty {inWarrantySelected.length === 1 ? 'asset' : 'assets'} selected:</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {inWarrantySelected.map((a) => (
              <li key={a.id}>
                <b>{a.tag}</b> {a.type}{a.brand ? ` · ${a.brand}` : ''} — warranty until{' '}
                <strong>{new Date(a.warranty_end).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</strong>.
                {' '}AMC is typically done after warranty expires; adding now lets you plan ahead.
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Search input + dropdown */}
      <div style={{ position: 'relative' }}>
        <input
          ref={inputRef}
          placeholder={activeGroup ? `Search within ${GROUP_LABELS[activeGroup]}…` : 'Search all assets by tag, type, brand, model, SAP code…'}
          value={q}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          style={{ paddingRight: activeGroup ? 90 : undefined }}
        />
        {activeGroup && (
          <span style={{
            position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
            fontSize: '.72rem', fontWeight: 600, color: 'var(--accent, #3a609c)',
            background: 'rgba(58,96,156,.1)', borderRadius: 10, padding: '2px 8px',
            pointerEvents: 'none',
          }}>{GROUP_LABELS[activeGroup]}</span>
        )}

        {open && (
          <div
            className="tt-scroll"
            style={{
              position: 'absolute', zIndex: 20, left: 0, right: 0, top: '100%', marginTop: 4,
              maxHeight: 360, overflowY: 'auto',
              background: 'var(--card-bg, #fff)', border: '1px solid var(--border)', borderRadius: 10,
              boxShadow: '0 10px 32px rgba(0,0,0,.15)',
            }}
          >
            {/* Prompt to pick a group if none selected and no search */}
            {!activeGroup && !qLow && (
              <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)' }}>
                <div style={{ fontSize: '.8rem', color: 'var(--muted)', marginBottom: 6 }}>
                  Pick a group above to narrow down, or search to find across all assets
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {GROUP_ORDER.filter((gk) => groupCounts[gk] > 0).map((gk) => {
                    const pool = assets.filter((a) => (a.asset_group || '') === gk);
                    const expired = pool.filter((a) => warrantyStatus(a.warranty_end) === 'expired').length;
                    const expiring = pool.filter((a) => warrantyStatus(a.warranty_end) === 'expiring').length;
                    return (
                      <button key={gk} type="button" onClick={() => selectGroup(gk)} style={{
                        padding: '6px 12px', borderRadius: 8, border: '1px solid var(--border)',
                        background: 'rgba(0,0,0,.03)', cursor: 'pointer', textAlign: 'left',
                        fontSize: '.82rem', fontWeight: 600, color: 'var(--text, #1f2933)',
                      }}>
                        {GROUP_LABELS[gk]}
                        <span style={{ display: 'block', fontWeight: 400, fontSize: '.75rem', color: 'var(--muted)', marginTop: 2 }}>
                          {groupCounts[gk]} assets
                          {expired > 0 && <span style={{ color: '#c62828' }}> · {expired} out of warranty</span>}
                          {expiring > 0 && <span style={{ color: '#e65100' }}> · {expiring} expiring soon</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Asset list */}
            {(activeGroup || qLow) && (
              <>
                {/* Sticky header */}
                <div style={{
                  position: 'sticky', top: 0, zIndex: 1, padding: '6px 12px',
                  background: 'rgba(0,0,0,.03)', borderBottom: '1px solid var(--border)',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                }}>
                  <span style={{ fontSize: '.78rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.04em' }}>
                    {qLow ? `Search results` : GROUP_LABELS[activeGroup]}
                    <span style={{ fontWeight: 400 }}> — {shownAssets.length} asset{shownAssets.length !== 1 ? 's' : ''}</span>
                  </span>
                  {activeGroup && (
                    <button type="button" onClick={() => { setActiveGroup(null); setQ(''); }}
                      style={{ fontSize: '.75rem', border: 'none', background: 'none', color: 'var(--accent, #3a609c)', cursor: 'pointer', padding: 0 }}>
                      ← All groups
                    </button>
                  )}
                </div>

                {shownAssets.length === 0 ? (
                  <div className="muted small" style={{ padding: '12px 14px' }}>No matching assets.</div>
                ) : (
                  shownAssets.map((a) => {
                    const isSelected = selected.includes(a.id);
                    const ws = warrantyStatus(a.warranty_end);
                    const wm = WARRANTY_META[ws];
                    return (
                      <div
                        key={a.id}
                        onClick={() => onToggle(a.id)}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', cursor: 'pointer',
                          background: isSelected ? 'rgba(58,96,156,.07)' : 'transparent',
                          borderBottom: '1px solid var(--border)',
                        }}
                      >
                        <input type="checkbox" checked={isSelected} readOnly style={{ pointerEvents: 'none', flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 600 }}>{a.tag}</span>
                            <span style={{ color: 'var(--text, #1f2933)', fontSize: '.88rem' }}>{a.type}</span>
                            <WarrantyBadge warranty_end={a.warranty_end} />
                          </div>
                          <div style={{ fontSize: '.8rem', color: 'var(--muted)', marginTop: 2 }}>
                            {[a.brand && a.model ? `${a.brand} ${a.model}` : a.brand, a.department, a.sap_product_code ? `SAP: ${a.sap_product_code}` : null].filter(Boolean).join(' · ')}
                          </div>
                        </div>
                        {ws === 'expired' && !isSelected && (
                          <span style={{ fontSize: '.72rem', color: '#c62828', fontWeight: 600, whiteSpace: 'nowrap' }}>AMC candidate</span>
                        )}
                      </div>
                    );
                  })
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Warranty legend */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 8, fontSize: '.76rem' }}>
        {[['expired', 'Out of warranty — AMC candidate'], ['expiring', 'Expiring ≤90 days — plan ahead'], ['active', 'In warranty — not due yet'], ['none', 'No warranty info']].map(([s, text]) => (
          <span key={s} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ color: WARRANTY_META[s].color, fontSize: '.55rem' }}>●</span>
            <span style={{ color: 'var(--muted)' }}>{text}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function AMCForm() {
  const { id } = useParams();
  const editId = id ? Number(id) : null;
  const navigate = useNavigate();
  const { data: existing, loading: loadingExisting } = useFetch(
    () => (editId ? api(`/api/amc/${editId}`) : Promise.resolve(null)),
    [editId]
  );
  const { data: nextCode } = useFetch(() => (editId ? Promise.resolve(null) : api('/api/amc/next-code')), [editId]);
  const vendors = useVendors();
  const [includeMinor, setIncludeMinor] = useState(false);
  const assets = useAssets(includeMinor);
  const [f, setF] = useState(EMPTY);
  const [assetIds, setAssetIds] = useState([]);
  const [attachment, setAttachment] = useState(null);
  const attachmentInput = useRef(null);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const downloadTemplate = async () => {
    try {
      downloadBlob(await api('/api/amc/import-template', { blob: true }), 'amc-import-template.xlsx');
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  useEffect(() => {
    if (existing) {
      setF({
        vendor_id: String(existing.vendor.id), contract_no: existing.contract_no || '',
        sap_code: existing.sap_code || '',
        contract_type: existing.contract_type || '',
        start_date: existing.start_date, end_date: existing.end_date, renewal_date: existing.renewal_date || '',
        annual_cost: existing.annual_cost ?? '', payment_terms: existing.payment_terms || '',
        visits_included: existing.visits_included ?? '', reminder_days: existing.reminder_days || '',
        reminder_emails: existing.reminder_emails || '',
        notes: existing.notes || '',
      });
      setAssetIds(existing.assets.map((a) => a.id));
    }
  }, [existing]);

  if (editId && loadingExisting && !existing) return <Loading />;
  if (editId && !loadingExisting && !existing) {
    return (
      <div>
        <ErrorBox error="Contract not found." />
        <Breadcrumb trail={[['AMC Contracts', '/admin/amc'], ['Edit AMC']]} />
      </div>
    );
  }

  const toggleAsset = (assetId) => setAssetIds((ids) => (ids.includes(assetId) ? ids.filter((x) => x !== assetId) : [...ids, assetId]));

  const resetForAnother = () => {
    setF(EMPTY);
    setAssetIds([]);
    setAttachment(null);
    if (attachmentInput.current) attachmentInput.current.value = '';
  };

  const save = async (e, addAnother = false) => {
    e.preventDefault();
    setMsg({ error: '', ok: '' });
    const emails = f.reminder_emails.split(',').map((s) => s.trim()).filter(Boolean);
    if (emails.length === 0) {
      setMsg({ error: 'Reminder email(s) are required.', ok: '' });
      return;
    }
    const badEmail = emails.find((em) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em));
    if (badEmail) {
      setMsg({ error: `Not a valid email address: ${badEmail}`, ok: '' });
      return;
    }
    setSaving(true);
    try {
      if (editId) {
        await api(`/api/amc/${editId}`, {
          method: 'PATCH',
          json: {
            vendor_id: Number(f.vendor_id),
            contract_no: f.contract_no || null, sap_code: f.sap_code.trim() || null, contract_type: f.contract_type || null, asset_ids: assetIds,
            start_date: f.start_date, end_date: f.end_date, renewal_date: f.renewal_date || null,
            annual_cost: f.annual_cost === '' ? null : Number(f.annual_cost), payment_terms: f.payment_terms || null,
            visits_included: f.visits_included === '' ? null : Number(f.visits_included),
            reminder_days: f.reminder_days.trim() || null, reminder_emails: emails.join(', '), notes: f.notes || null,
          },
        });
      } else {
        const form = new FormData();
        form.append('vendor_id', f.vendor_id);
        form.append('asset_ids', assetIds.join(','));
        form.append('contract_no', f.contract_no || '');
        if (f.sap_code.trim()) form.append('sap_code', f.sap_code.trim());
        form.append('contract_type', f.contract_type || '');
        form.append('start_date', f.start_date);
        form.append('end_date', f.end_date);
        if (f.renewal_date) form.append('renewal_date', f.renewal_date);
        if (f.annual_cost !== '') form.append('annual_cost', f.annual_cost);
        form.append('payment_terms', f.payment_terms || '');
        if (f.visits_included !== '') form.append('visits_included', f.visits_included);
        form.append('reminder_days', f.reminder_days.trim());
        form.append('reminder_emails', emails.join(', '));
        form.append('notes', f.notes || '');
        if (attachment) form.append('file', attachment);
        await api('/api/amc/create-with-attachment', { method: 'POST', form });
      }
      if (addAnother) {
        resetForAnother();
        setMsg({ error: '', ok: 'Contract added. Add another below.' });
      } else {
        navigate('/admin/amc', { state: { toast: editId ? 'Contract updated' : 'Contract added' } });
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
          title="Import AMC contracts"
          description="Upload a filled-in copy of the import template (.xlsx, or .csv with the same columns). Each row is validated on its own, so a few bad rows do not stop the good ones."
          endpoint="/api/amc/import"
          itemLabel="AMC contract"
          onClose={() => setImportOpen(false)}
          onDone={(m) => {
            setImportOpen(false);
            navigate('/admin/amc', { state: { toast: m } });
          }}
        />
      )}
      <Breadcrumb trail={[['AMC Contracts', '/admin/amc'], [editId ? 'Edit AMC' : 'Add AMC']]} />
      <div className="page-head">
        <div>
          <h1>{editId ? `Edit AMC${existing ? ` — ${existing.code}` : ''}` : 'Add AMC'}</h1>
          <span className="muted">Annual maintenance contracts with vendors - products covered, bills and service visits</span>
          {!editId && <AutoCodeBadge label="AMC code will be:" code={nextCode?.code} />}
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
          <h2>Basic info</h2>
          <div className="grid3">
            <div className="field">
              <label>AMC number</label>
              <input value={editId ? existing?.code || '' : nextCode?.code || '—'} disabled style={{ fontFamily: 'monospace', fontWeight: 700, letterSpacing: 1 }} />
              <span className="muted small">System-generated — assigned on save</span>
            </div>
            <div className="field">
              <label>Vendor * <Link to="/admin/vendors/new" className="small">Add vendor</Link></label>
              <Select value={f.vendor_id} onChange={set('vendor_id')} required>
                <option value="">Select a vendor</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </Select>
            </div>
            <div className="field">
              <label>Contract no.</label>
              <input value={f.contract_no} onChange={set('contract_no')} placeholder="Vendor's own PO/contract number" />
            </div>
            <div className="field">
              <label>SAP code</label>
              <input value={f.sap_code} onChange={set('sap_code')} placeholder="SAP reference for this contract (optional)" />
            </div>
            <div className="field">
              <label>Contract type</label>
              <ComboInput value={f.contract_type} onChange={(v) => setF({ ...f, contract_type: v })} options={CONTRACT_TYPE_OPTIONS} placeholder="Pick or type…" />
            </div>
          </div>
        </div>

        <div className="card">
          <h2>Coverage</h2>
          <AssetPicker
            assets={assets}
            selected={assetIds}
            onToggle={toggleAsset}
            onClearAll={() => setAssetIds([])}
            includeMinor={includeMinor}
            onToggleMinor={() => setIncludeMinor((v) => !v)}
          />
        </div>

        <div className="card">
          <h2>Contract</h2>
          <div className="grid3">
            <div className="field">
              <label>Start date *</label>
              <input type="date" value={f.start_date} onChange={set('start_date')} required />
            </div>
            <div className="field">
              <label>End date *</label>
              <input type="date" value={f.end_date} onChange={set('end_date')} required />
            </div>
            <div className="field">
              <label>Renewal date</label>
              <input type="date" value={f.renewal_date} onChange={set('renewal_date')} />
            </div>
          </div>
          <div className="grid3">
            <div className="field">
              <label>Amount (annual cost) (₹)</label>
              <CurrencyInput value={f.annual_cost} onChange={set('annual_cost')} placeholder="e.g. 50,000" />
            </div>
            <div className="field">
              <label>Payment terms</label>
              <ComboInput value={f.payment_terms} onChange={(v) => setF({ ...f, payment_terms: v })} options={PAYMENT_TERMS_OPTIONS} placeholder="Pick or type…" />
            </div>
            <div className="field">
              <label>Visits included</label>
              <input type="number" min={0} value={f.visits_included} onChange={set('visits_included')} />
            </div>
          </div>
          <div className="grid2">
            <div className="field">
              <label>Reminder days before expiry</label>
              <input value={f.reminder_days} onChange={set('reminder_days')} placeholder="30, 15, 7" />
              <span className="muted small">Enter days as comma-separated numbers</span>
            </div>
            <div className="field">
              <label>Reminder email(s) <span className="muted">*</span></label>
              <input
                required
                value={f.reminder_emails}
                onChange={set('reminder_emails')}
                placeholder="it@aakarfoundry.com, vendor@example.com"
              />
              <span className="muted small">Required - comma-separated, for multiple recipients</span>
            </div>
          </div>
        </div>

        <div className="card">
          <h2>Notes &amp; attachments</h2>
          <div className="field">
            <label>Notes</label>
            <input value={f.notes} onChange={set('notes')} />
          </div>
          {!editId && (
            <div className="field">
              <label>Attachment (optional)</label>
              <input ref={attachmentInput} type="file" accept=".pdf,image/jpeg,image/png,image/webp" onChange={(e) => setAttachment(e.target.files?.[0] || null)} />
              <span className="muted small">Optional AMC agreement, bill or supporting document</span>
            </div>
          )}
          {editId && (
            <div className="muted small">Service visits and additional bills/documents are managed from the AMC detail page.</div>
          )}
        </div>

        <div className="row" style={{ marginBottom: 24 }}>
          <button disabled={saving}>Save</button>
          {!editId && (
            <button type="button" className="secondary" disabled={saving} onClick={(e) => save(e, true)}>
              Save &amp; Add Another
            </button>
          )}
          <button type="button" className="secondary" onClick={() => navigate('/admin/amc')}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
