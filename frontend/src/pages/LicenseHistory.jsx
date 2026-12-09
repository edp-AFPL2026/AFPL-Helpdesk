import { useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Breadcrumb, ErrorBox, Loading, fmtDateTime, useFetch } from '../components/ui.jsx';

export default function LicenseHistory() {
  const { id } = useParams();
  const { data: lic, error, loading } = useFetch(() => api(`/api/licenses/${id}`), [id]);

  if (loading && !lic) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!lic) return null;

  return (
    <div>
      <Breadcrumb
        trail={[
          ['Licenses', '/admin/licenses'],
          [lic.code, `/admin/licenses/${id}`],
          ['History'],
        ]}
      />
      <div className="page-head">
        <h1>{lic.code} — History</h1>
      </div>

      <div className="card">
        {lic.history.length === 0 ? (
          <div className="empty">No history yet.</div>
        ) : (
          <ul className="timeline">
            {lic.history.map((h) => (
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
