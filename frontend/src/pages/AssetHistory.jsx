import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import BackButton from '../components/BackButton.jsx';
import { Badge, ErrorBox, Loading, fmtDateTime, useFetch } from '../components/ui.jsx';

const STATUS_BADGE = {
  in_use: 'bk-approved', upcoming: 'bk-pending', in_store: 'bk-pending', under_repair: 'bk-pending',
  expired: 'bk-cancelled', lost: 'bk-rejected',
};
const STATUS_LABEL = {
  in_use: 'In use', upcoming: 'Upcoming (ordered)', in_store: 'In store (spare)', under_repair: 'Under repair',
  expired: 'Expired', lost: 'Lost',
};

/** A dedicated "History" page for one asset - deliberately different from the Detail page's own layout
 * (a dark banner header instead of the usual white page-head) so History reads as its own place, not
 * just another card on the detail page. */
export default function AssetHistory() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: a, error, loading } = useFetch(() => api(`/api/assets/${id}`), [id]);

  if (loading && !a) return <Loading />;
  if (error && !a) return <ErrorBox error={error} />;
  if (!a) return null;

  return (
    <div>
      <div className="history-banner">
        <BackButton className="history-back" fallback={`/admin/assets/${a.id}`}>← Back to asset</BackButton>
        <div className="history-banner-main">
          <div className="history-banner-icon">🕒</div>
          <div>
            <div className="history-banner-kicker">Asset History</div>
            <h1>{a.tag} <span className="history-banner-sub">— {a.type}{a.brand ? ` · ${a.brand}` : ''}</span></h1>
            <div className="history-banner-meta">
              <Badge kind={STATUS_BADGE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
              {a.sap_product_code && <span>SAP: {a.sap_product_code}</span>}
              {a.assigned_to && <span>Assigned to {a.assigned_to.name}</span>}
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Full activity log</h2>
        {a.history.length === 0 ? (
          <div className="empty">No history recorded for this asset yet.</div>
        ) : (
          <ul className="timeline history-timeline">
            {a.history.map((h) => (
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
