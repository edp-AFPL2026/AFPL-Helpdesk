import { useEffect, useRef } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton.jsx';
import { api } from '../api.js';
import { Badge, Breadcrumb, ErrorBox, Loading, fmtDateTime, useFetch } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';

const STATUS_BADGE = { active: 'bk-approved', inactive: 'bk-cancelled', blacklisted: 'bk-rejected' };

export default function VendorDetail() {
  const { user } = useAuth();
  const isManager = user?.role === 'admin' || user?.is_asset_manager;
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: v, error, loading } = useFetch(() => api(`/api/vendors/${id}`), [id]);
  const historyRef = useRef(null);

  useEffect(() => {
    if (location.hash !== '#history' || !v || !historyRef.current) return;
    const el = historyRef.current;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('flash-highlight');
    const t = setTimeout(() => el.classList.remove('flash-highlight'), 1800);
    return () => clearTimeout(t);
  }, [location.hash, v]);

  if (loading && !v) return <Loading />;
  if (error && !v)
    return (
      <div>
        <ErrorBox error={error} />
        <Breadcrumb trail={[['Vendors', '/admin/vendors']]} />
      </div>
    );
  if (!v) return null;

  return (
    <div>
      <Breadcrumb trail={[['Vendors', '/admin/vendors'], [v.code]]} />
      <div className="page-head">
        <div>
          <h1>{v.name}</h1>
          <span className="muted">{v.code} · {v.vendor_type === 'amc_provider' ? 'AMC service provider' : 'Supplier'}</span>
        </div>
        <div className="row">
          <Badge kind={STATUS_BADGE[v.status]}>{v.status}</Badge>
          <BackButton fallback="/admin/vendors" />
          {isManager && <button onClick={() => navigate(`/admin/vendors/${v.id}/edit`)}>Edit</button>}
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Details</h2>
          <dl className="kv">
            <dt>Vendor code</dt>
            <dd>{v.code}</dd>
            <dt>SAP code</dt>
            <dd>{v.sap_code || <span className="muted">Not recorded</span>}</dd>
            <dt>Services</dt>
            <dd>{v.services.length ? v.services.join(', ') : <span className="muted">Not recorded</span>}</dd>
            <dt>Payment terms</dt>
            <dd>{v.payment_terms || <span className="muted">Not recorded</span>}</dd>
            <dt>Linked assets</dt>
            <dd>{v.linked_asset_count}</dd>
            <dt>Active AMC contracts</dt>
            <dd>{v.active_amc_count}</dd>
          </dl>
        </div>
        <div className="card">
          <h2>Contact</h2>
          <dl className="kv">
            <dt>Contact name</dt>
            <dd>{v.contact_name || <span className="muted">Not recorded</span>}</dd>
            <dt>Phone</dt>
            <dd>{v.phone || <span className="muted">Not recorded</span>}</dd>
            <dt>Email</dt>
            <dd>{v.email || <span className="muted">Not recorded</span>}</dd>
            <dt>Alternate contact</dt>
            <dd>{v.alt_contact_name ? `${v.alt_contact_name}${v.alt_phone ? ` · ${v.alt_phone}` : ''}` : <span className="muted">Not recorded</span>}</dd>
          </dl>
        </div>
      </div>

      <div className="card">
        <h2>Other</h2>
        <dl className="kv">
          <dt>Address</dt>
          <dd>{v.address || <span className="muted">Not recorded</span>}</dd>
          <dt>Notes</dt>
          <dd>{v.notes || <span className="muted">—</span>}</dd>
        </dl>
      </div>

      <div className="card" id="history" ref={historyRef}>
        <h3>History</h3>
        {v.history.length === 0 ? (
          <div className="empty">No history yet.</div>
        ) : (
          <ul className="timeline">
            {v.history.map((h) => (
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
    </div>
  );
}
