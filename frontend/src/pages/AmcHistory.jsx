import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import BackButton from '../components/BackButton.jsx';
import { Badge, ErrorBox, Loading, fmtDateTime, fmtDay, useFetch } from '../components/ui.jsx';

function statusBadge(c) {
  if (c.is_expired) return { kind: 'bk-rejected', label: 'Expired' };
  if (c.is_expiring_soon) return { kind: 'bk-pending', label: 'Expiring soon' };
  if (c.status === 'renewed') return { kind: 'bk-cancelled', label: 'Renewed' };
  if (c.status === 'cancelled') return { kind: 'bk-cancelled', label: 'Cancelled' };
  return { kind: 'bk-approved', label: 'Active' };
}

/** A dedicated "History" page for one AMC contract - same distinct banner treatment as AssetHistory,
 * so History reads as its own place rather than another card buried on the contract's detail page. */
export default function AmcHistory() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: c, error, loading } = useFetch(() => api(`/api/amc/${id}`), [id]);

  if (loading && !c) return <Loading />;
  if (error && !c) return <ErrorBox error={error} />;
  if (!c) return null;

  const b = statusBadge(c);

  return (
    <div>
      <div className="history-banner">
        <BackButton className="history-back" fallback={`/admin/amc/${c.id}`}>← Back to contract</BackButton>
        <div className="history-banner-main">
          <div className="history-banner-icon">🕒</div>
          <div>
            <div className="history-banner-kicker">AMC History</div>
            <h1>{c.code} <span className="history-banner-sub">— {c.title}</span></h1>
            <div className="history-banner-meta">
              <Badge kind={b.kind}>{b.label}</Badge>
              <span>Vendor: {c.vendor.name}</span>
              <span>{fmtDay(c.start_date)} – {fmtDay(c.end_date)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Full activity log</h2>
        {c.history.length === 0 ? (
          <div className="empty">No history recorded for this contract yet.</div>
        ) : (
          <ul className="timeline history-timeline">
            {c.history.map((h) => (
              <li key={h.id}>
                <span>{h.event}</span>
                <span className="muted small">{h.by_user_name} · {fmtDateTime(h.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <h2>Service visits</h2>
        {(c.visits || []).length === 0 ? (
          <div className="empty">No service visits logged.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Visit date</th><th>Technician</th><th>Work done</th></tr></thead>
              <tbody>
                {c.visits.map((v) => <tr key={v.id}><td>{fmtDay(v.visit_date)}</td><td>{v.technician || '-'}</td><td>{v.work_done}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
