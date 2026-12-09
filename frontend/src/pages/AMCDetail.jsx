import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton.jsx';
import { api } from '../api.js';
import { Badge, Breadcrumb, ErrorBox, Loading, Success, fmtDateTime, fmtDay, useFetch } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';

const VISIT_EMPTY = { visit_date: '', technician: '', work_done: '' };
const RENEW_EMPTY = { start_date: '', end_date: '', annual_cost: '', visits_included: '' };

const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function statusBadge(c) {
  if (c.is_expired) return { kind: 'bk-rejected', label: 'Expired' };
  if (c.is_expiring_soon) return { kind: 'bk-pending', label: `Expiring in ${c.days_to_expiry}d` };
  if (c.status === 'renewed') return { kind: 'bk-cancelled', label: 'Renewed' };
  if (c.status === 'cancelled') return { kind: 'bk-cancelled', label: 'Cancelled' };
  return { kind: 'bk-approved', label: 'Active' };
}

export default function AMCDetail() {
  const { user } = useAuth();
  const isManager = user?.role === 'admin' || user?.is_asset_manager;
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: c, error, loading, reload } = useFetch(() => api(`/api/amc/${id}`), [id]);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [visit, setVisit] = useState(VISIT_EMPTY);
  const [renew, setRenew] = useState(RENEW_EMPTY);
  const [renewed, setRenewed] = useState(null);
  const [billFile, setBillFile] = useState(null);
  const [billBusy, setBillBusy] = useState(false);
  const billInput = useRef(null);
  const historyRef = useRef(null);

  // Coming here from "History" in the list (…/admin/amc/42#history) jumps straight to the card and
  // briefly highlights it, instead of landing on the page top and leaving the person to scroll and hunt.
  useEffect(() => {
    if (location.hash !== '#history' || !c || !historyRef.current) return;
    const el = historyRef.current;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('flash-highlight');
    const t = setTimeout(() => el.classList.remove('flash-highlight'), 1800);
    return () => clearTimeout(t);
  }, [location.hash, c]);

  if (loading && !c) return <Loading />;
  if (error && !c)
    return (
      <div>
        <ErrorBox error={error} />
        <Breadcrumb trail={[['AMC Contracts', '/admin/amc']]} />
      </div>
    );
  if (!c) return null;

  const removeContract = async () => {
    if (!window.confirm(`Delete AMC ${c.code}? Its visits, history and attachments will also be removed.`)) return;
    try {
      await api(`/api/amc/${c.id}`, { method: 'DELETE' });
      navigate('/admin/amc', { state: { toast: 'AMC deleted' } });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const logVisit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/amc/${c.id}/visits`, {
        method: 'POST',
        json: { visit_date: visit.visit_date, technician: visit.technician || null, work_done: visit.work_done },
      });
      setVisit(VISIT_EMPTY);
      reload();
      setMsg({ error: '', ok: 'Visit logged' });
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const uploadBill = async (e) => {
    e.preventDefault();
    if (!billFile) return;
    setBillBusy(true);
    try {
      const form = new FormData();
      form.append('file', billFile);
      await api(`/api/amc/${c.id}/attachments`, { method: 'POST', form });
      setBillFile(null);
      if (billInput.current) billInput.current.value = '';
      reload();
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setBillBusy(false);
    }
  };

  const openBill = async (att) => {
    try {
      const blob = await api(`/api/amc/${c.id}/attachments/${att.id}`, { blob: true });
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

  const removeBill = async (att) => {
    if (!window.confirm(`Remove "${att.filename}"?`)) return;
    try {
      await api(`/api/amc/${c.id}/attachments/${att.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const doRenew = async (e) => {
    e.preventDefault();
    try {
      const created = await api(`/api/amc/${c.id}/renew`, {
        method: 'POST',
        json: {
          start_date: renew.start_date, end_date: renew.end_date,
          annual_cost: renew.annual_cost === '' ? null : Number(renew.annual_cost),
          visits_included: renew.visits_included === '' ? null : Number(renew.visits_included),
        },
      });
      setRenewed(created);
      setMsg({ error: '', ok: 'Contract renewed' });
      reload();
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const b = statusBadge(c);

  return (
    <div>
      <Breadcrumb trail={[['AMC Contracts', '/admin/amc'], [c.code]]} />
      <div className="page-head">
        <div>
          <h1>
            {c.code} — {c.title}
          </h1>
          <div className="row">
            <span className="muted small">Contract #{c.id}</span>
            <Badge kind={b.kind}>{b.label}</Badge>
            {c.contract_type && <span className="chip">{c.contract_type}</span>}
          </div>
        </div>
        <div className="row">
          <BackButton fallback="/admin/amc" />
          {isManager && (
            <>
              <button className="secondary" onClick={() => navigate(`/admin/amc/${c.id}/edit`)}>Edit</button>
              <button className="danger" onClick={removeContract}>Delete</button>
            </>
          )}
        </div>
      </div>

      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />

      {renewed && (
        <div className="card" style={{ borderLeft: '4px solid var(--accent)' }}>
          Renewed as{' '}
          <Link to={`/admin/amc/${renewed.id}`}>
            <b>{renewed.code}</b>
          </Link>
          .
        </div>
      )}

      <div className="grid2">
        <div className="card">
          <h2>Basic info</h2>
          <dl className="kv">
            <dt>AMC number</dt>
            <dd>{c.code}</dd>
            <dt>Vendor</dt>
            <dd>{c.vendor.name}{c.vendor.sap_code ? ` (SAP: ${c.vendor.sap_code})` : ''}</dd>
            <dt>Contract no.</dt>
            <dd>{c.contract_no || <span className="muted">Not recorded</span>}</dd>
            <dt>SAP code</dt>
            <dd>{c.sap_code || <span className="muted">Not recorded</span>}</dd>
            <dt>Status</dt>
            <dd><Badge kind={b.kind}>{b.label}</Badge></dd>
          </dl>
        </div>
        <div className="card">
          <h2>Contract</h2>
          <dl className="kv">
            <dt>Start date</dt>
            <dd>{fmtDay(c.start_date)}</dd>
            <dt>End date</dt>
            <dd>{fmtDay(c.end_date)}</dd>
            <dt>Renewal date</dt>
            <dd>{c.renewal_date ? fmtDay(c.renewal_date) : <span className="muted">Not recorded</span>}</dd>
            <dt>Amount</dt>
            <dd>{c.annual_cost != null ? `₹${c.annual_cost.toLocaleString()}` : <span className="muted">Not recorded</span>}</dd>
            <dt>Payment terms</dt>
            <dd>{c.payment_terms || <span className="muted">Not recorded</span>}</dd>
            <dt>Visits included</dt>
            <dd>{c.visits_included ?? <span className="muted">Not recorded</span>}</dd>
          </dl>
        </div>
      </div>

      <div className="card">
        <h2>Coverage</h2>
        {c.assets.length === 0 ? (
          <div className="empty">No assets linked.</div>
        ) : (
          <div className="chips">
            {c.assets.map((a) => (
              <Link key={a.id} to={`/admin/assets/${a.id}`} className="chip" title={a.sap_product_code ? `SAP: ${a.sap_product_code}` : ''}>
                {a.tag} - {a.type}
              </Link>
            ))}
          </div>
        )}
        <div className="muted small" style={{ marginTop: 8 }}>Notes: {c.notes || '—'}</div>
      </div>

      <div className="card">
        <h3>Service visits</h3>
        {c.visits.length === 0 ? (
          <div className="empty">No visits logged yet.</div>
        ) : (
          <ul className="timeline">
            {c.visits.map((v) => (
              <li key={v.id}>
                <span>
                  {fmtDay(v.visit_date)} - {v.work_done}
                </span>
                <span className="muted small">
                  {v.technician ? `${v.technician} · ` : ''}logged by {v.logged_by_name}
                </span>
              </li>
            ))}
          </ul>
        )}
        {isManager && c.status === 'active' && (
          <form onSubmit={logVisit} className="grid3" style={{ marginTop: 10 }}>
            <div className="field">
              <label>Visit date *</label>
              <input type="date" value={visit.visit_date} onChange={(e) => setVisit({ ...visit, visit_date: e.target.value })} required />
            </div>
            <div className="field">
              <label>Technician</label>
              <input value={visit.technician} onChange={(e) => setVisit({ ...visit, technician: e.target.value })} />
            </div>
            <div className="field">
              <label>Work done *</label>
              <input value={visit.work_done} onChange={(e) => setVisit({ ...visit, work_done: e.target.value })} required minLength={2} />
            </div>
            <div className="row">
              <button>Log visit</button>
            </div>
          </form>
        )}
      </div>

      <div className="card">
        <h3>Bills</h3>
        {c.attachments.length === 0 ? (
          <div className="empty">No bills attached yet.</div>
        ) : (
          c.attachments.map((a) => (
            <div className="comment" key={a.id}>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                <div>
                  <b>{a.content_type === 'application/pdf' ? '📄' : '🖼️'} {a.filename}</b>{' '}
                  <span className="muted small">
                    {sizeText(a.size)} · {a.uploaded_by_name} · {fmtDateTime(a.created_at)}
                  </span>
                </div>
                <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                  <button type="button" className="secondary sm" onClick={() => openBill(a)}>
                    Open
                  </button>
                  {isManager && (
                    <button type="button" className="secondary sm" onClick={() => removeBill(a)}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
        {isManager && <form onSubmit={uploadBill} style={{ marginTop: 10 }}>
          <input ref={billInput} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setBillFile(e.target.files?.[0] || null)} />
          <button style={{ marginLeft: 8 }} disabled={billBusy || !billFile}>
            {billBusy ? 'Uploading…' : 'Attach bill'}
          </button>
          <span className="muted small" style={{ marginLeft: 10 }}>PDF, JPG, PNG or WebP · optional</span>
        </form>}
      </div>

      <div className="card" id="history" ref={historyRef}>
        <div className="row spread">
          <h3>History</h3>
          <Link to={`/admin/amc/${c.id}/history`} className="muted small">Open full history page →</Link>
        </div>
        {c.history.length === 0 ? (
          <div className="empty">No history yet.</div>
        ) : (
          <ul className="timeline">
            {c.history.slice(0, 5).map((h) => (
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

      {isManager && c.status === 'active' && (
        <div className="card">
          <h3>Renew this contract</h3>
          <form onSubmit={doRenew} className="grid3">
            <div className="field">
              <label>New start date *</label>
              <input type="date" value={renew.start_date} onChange={(e) => setRenew({ ...renew, start_date: e.target.value })} required />
            </div>
            <div className="field">
              <label>New end date *</label>
              <input type="date" value={renew.end_date} onChange={(e) => setRenew({ ...renew, end_date: e.target.value })} required />
            </div>
            <div className="field">
              <label>Annual cost</label>
              <input type="number" min={0} value={renew.annual_cost} onChange={(e) => setRenew({ ...renew, annual_cost: e.target.value })} />
            </div>
            <div className="row">
              <button>Renew</button>
            </div>
          </form>
          <div className="muted small">Renewing creates a new contract carrying over the vendor, title, products covered - and marks this one "renewed".</div>
        </div>
      )}
    </div>
  );
}
