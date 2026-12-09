import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import BackButton from '../components/BackButton.jsx';
import { api } from '../api.js';
import { Badge, Breadcrumb, ErrorBox, Loading, fmtDay, useFetch } from '../components/ui.jsx';

function contractStatus(contract) {
  if (contract.is_expired) return ['Expired', 'bk-rejected'];
  if (contract.status === 'cancelled') return ['Cancelled', 'bk-cancelled'];
  if (contract.status === 'renewed') return ['Renewed', 'bk-cancelled'];
  if (contract.is_expiring_soon) return ['Expiring soon', 'bk-pending'];
  return [contract.status === 'active' ? 'Active' : contract.status, 'bk-approved'];
}

function HistoryTimeline({ events, empty }) {
  if (!events || events.length === 0) return <div className="empty">{empty}</div>;
  return (
    <ul className="timeline">
      {events.map((h) => (
        <li key={h.id}><span>{h.event}</span><span className="muted small">{h.by_user_name || '-'} · {new Date(h.created_at).toLocaleString()}</span></li>
      ))}
    </ul>
  );
}

// A dedicated page for one AMC contract covering an asset of MINE - read-only, scoped to only the
// asset(s) actually assigned to me (the backend narrows `assets` the same way for everyone).
export default function MyAmcDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { data: c, error, loading } = useFetch(() => api(`/api/amc/mine/${id}`), [id]);
  const [tab, setTab] = useState(params.get('tab') === 'history' ? 'history' : 'details');

  if (loading && !c) return <Loading />;
  if (error && !c) {
    return (
      <div>
        <ErrorBox error={error} />
        <Breadcrumb trail={[['My Assets', '/my-assets/amc']]} />
      </div>
    );
  }
  if (!c) return null;

  const [label, kind] = contractStatus(c);

  return (
    <div>
      <Breadcrumb trail={[['My Assets', '/my-assets/amc']]} />
      <div className="page-head">
        <div>
          <h1>{c.code} — {c.title}</h1>
          <span className="muted">Read-only · {c.contract_type || 'AMC'} · {c.vendor?.name || 'No vendor on file'}</span>
        </div>
        <BackButton fallback="/my-assets/amc" />
      </div>

      <div className="card">
        <div className="tabs sm">
          <button type="button" className={tab === 'details' ? 'active' : ''} onClick={() => setTab('details')}>Details</button>
          <button type="button" className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>History</button>
        </div>
        {tab === 'details' ? (
          <>
            <div className="grid2" style={{ marginTop: 14 }}>
              <div className="field"><label>Vendor</label><div>{c.vendor?.name || '—'}</div></div>
              <div className="field"><label>Status</label><div><Badge kind={kind}>{label}</Badge></div></div>
              <div className="field"><label>Period</label><div>{fmtDay(c.start_date)} – {fmtDay(c.end_date)}</div></div>
              <div className="field"><label>Covered assets assigned to you</label><div>{(c.assets || []).map((a) => `${a.tag} · ${a.type}${a.brand ? ` · ${a.brand}` : ''}`).join('  |  ') || 'No matching assigned assets'}</div></div>
            </div>
          </>
        ) : (
          <div style={{ marginTop: 14 }}>
            <h3>Contract activity</h3>
            <HistoryTimeline events={c.history} empty="No history recorded for this contract." />
            <h3 style={{ marginTop: 20 }}>Service visits</h3>
            {(c.visits || []).length === 0 ? <div className="empty">No service visits recorded.</div> : (
              <div className="table-wrap"><table><thead><tr><th>Visit date</th><th>Technician</th><th>Work done</th></tr></thead><tbody>
                {c.visits.map((v) => <tr key={v.id}><td>{fmtDay(v.visit_date)}</td><td>{v.technician || '-'}</td><td>{v.work_done}</td></tr>)}
              </tbody></table></div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
