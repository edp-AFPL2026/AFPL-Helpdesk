import { useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton.jsx';
import { api } from '../api.js';
import { Badge, Breadcrumb, ErrorBox, Loading, fmtDay, useFetch } from '../components/ui.jsx';

const AMC_BADGE = { active: 'bk-approved', expired: 'bk-expired', cancelled: 'bk-cancelled' };

// A dedicated, read-only page for one AMC contract a HOD can see, reached from Department Assets.
// A HOD never edits a contract regardless of whose department owns the asset it covers.
export default function DepartmentAmcDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: c, error, loading } = useFetch(() => api(`/api/amc/department/${id}`), [id]);

  if (loading && !c) return <Loading />;
  if (error && !c) {
    return (
      <div>
        <ErrorBox error={error} />
        <Breadcrumb trail={[['Department Assets', '/department-assets']]} />
      </div>
    );
  }
  if (!c) return null;

  return (
    <div>
      <Breadcrumb trail={[['Department Assets', '/department-assets']]} />
      <div className="page-head">
        <div>
          <h1>{c.code} — {c.title}</h1>
          <span className="muted">Read-only · {c.vendor?.name || 'No vendor on file'}</span>
        </div>
        <BackButton fallback="/department-assets" />
      </div>

      <div className="card">
        <div className="row">
          <Badge kind={AMC_BADGE[c.status] || 'bk-pending'}>
            {c.is_expired ? 'Expired' : c.is_expiring_soon ? 'Expiring soon' : c.status}
          </Badge>
        </div>
        <div className="grid3" style={{ marginTop: 14 }}>
          <div className="field"><label>Contract no.</label><div>{c.contract_no || '—'}</div></div>
          <div className="field"><label>Start date</label><div>{fmtDay(c.start_date)}</div></div>
          <div className="field"><label>End date</label><div>{fmtDay(c.end_date)}</div></div>
          <div className="field"><label>Annual cost</label><div>{c.annual_cost != null ? c.annual_cost : '—'}</div></div>
          <div className="field"><label>Visits included</label><div>{c.visits_included != null ? c.visits_included : '—'}</div></div>
          <div className="field"><label>Payment terms</label><div>{c.payment_terms || '—'}</div></div>
        </div>
        <h3 style={{ marginTop: 14 }}>Assets covered</h3>
        {(c.assets || []).length ? (
          <ul>
            {c.assets.map((a) => <li key={a.id}>{a.tag} — {a.type}{a.brand ? ` · ${a.brand}` : ''}</li>)}
          </ul>
        ) : <div className="muted">No assets linked.</div>}

        <h3 style={{ marginTop: 14 }}>Service visits</h3>
        {(c.visits || []).length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Visit date</th><th>Technician</th><th>Work done</th></tr></thead>
              <tbody>
                {c.visits.map((v) => <tr key={v.id}><td>{fmtDay(v.visit_date)}</td><td>{v.technician || '-'}</td><td>{v.work_done}</td></tr>)}
              </tbody>
            </table>
          </div>
        ) : <div className="muted">No service visits recorded.</div>}
      </div>
    </div>
  );
}
