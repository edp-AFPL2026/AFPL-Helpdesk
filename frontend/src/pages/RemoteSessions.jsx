import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Badge, ErrorBox, Loading, Success, fmtDateTime, useFetch } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';

const TOOL_NAMES = { rustdesk: 'RustDesk', quickassist: 'Quick Assist' };
const STATUS_BADGE = { requested: 'bk-pending', consented: 'bk-approved' };
const STATUS_LABEL = { requested: 'Waiting for consent', consented: 'Connected / in progress' };

// A session this old and still open almost certainly isn't actually running any more - just never closed.
const STALE_HOURS = 2;
const hoursOpen = (requestedAt) => (Date.now() - new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(requestedAt) ? requestedAt : `${requestedAt}Z`).getTime()) / 3600000;

export default function RemoteSessions() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useFetch(() => api('/api/remote/active'), []);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [busy, setBusy] = useState(null);

  const end = async (s) => {
    if (!window.confirm(`End the remote session on ${s.ticket_code}? Do this only once the connection is actually finished.`)) return;
    setBusy(s.id);
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/remote/${s.id}/end`, { method: 'PATCH' });
      setMsg({ error: '', ok: `Session on ${s.ticket_code} ended.` });
      reload();
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Remote Sessions</h1>
          <span className="muted">
            {user.role === 'admin'
              ? 'Every remote-assistance session nobody has ended yet, across all tickets.'
              : 'Remote-assistance sessions you started that are still open.'}
          </span>
        </div>
      </div>
      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />
      <div className="card">
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : data && data.length === 0 ? (
          <div className="empty">No open remote sessions. 🎉</div>
        ) : (
          data && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Ticket</th>
                    <th className="hide-tablet">Support</th>
                    <th className="hide-tablet">With</th>
                    <th>Tool</th>
                    <th>Status</th>
                    <th>Requested</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.map((s) => {
                    const stale = hoursOpen(s.requested_at) > STALE_HOURS;
                    return (
                      <tr key={s.id}>
                        <td>
                          <Link to={`/tickets/${s.ticket_id}`}><b>{s.ticket_code}</b></Link>
                          <div className="muted small">{s.ticket_title}</div>
                        </td>
                        <td className="hide-tablet">{s.support_name}</td>
                        <td className="hide-tablet">{s.end_user_name}</td>
                        <td>{TOOL_NAMES[s.tool] || s.tool}</td>
                        <td>
                          <Badge kind={STATUS_BADGE[s.status] || 'bk-pending'}>{STATUS_LABEL[s.status] || s.status}</Badge>
                          {stale && <div className="muted small" style={{ color: 'var(--accent)' }}>Open {Math.round(hoursOpen(s.requested_at))}h - likely stale</div>}
                        </td>
                        <td className="small nowrap">{fmtDateTime(s.requested_at)}</td>
                        <td className="actions-cell">
                          <button className="secondary sm" disabled={busy === s.id} onClick={() => end(s)}>
                            {busy === s.id ? 'Ending…' : 'End session'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </div>
  );
}
