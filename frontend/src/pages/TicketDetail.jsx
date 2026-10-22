import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import RemotePanel from '../components/RemotePanel.jsx';
import TicketImage from '../components/TicketImage.jsx';
import {
  ErrorBox,
  Loading,
  PriorityBadge,
  STATUSES,
  StatusBadge,
  Success,
  catLabel,
  fmtDateTime,
  parseDate,
  useFetch,
} from '../components/ui.jsx';

const FORWARD = { Open: ['In Progress', 'Closed'], 'In Progress': ['Closed'], Closed: [] };

export default function TicketDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { data: t, error, loading, reload } = useFetch(() => api(`/api/tickets/${id}`), [id]);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  // admin only: list of support members for reassignment
  const team = useFetch(() => (user.role === 'admin' ? api('/api/admin/support') : Promise.resolve([])), [user.role]);
  const [reassignTo, setReassignTo] = useState('');

  if (loading && !t) return <Loading />;
  if (error && !t)
    return (
      <div>
        <ErrorBox error={error} />
        <Link to="/tickets">← Back</Link>
      </div>
    );
  if (!t) return null;

  const isAssignee = user.role === 'support' && t.assigned_to?.id === user.id;
  const statusOptions = user.role === 'admin' ? STATUSES.filter((s) => s !== t.status) : isAssignee ? FORWARD[t.status] : [];

  const run = async (fn, okText) => {
    setBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      await fn();
      await reload();
      if (okText) setMsg({ error: '', ok: okText });
    } catch (e) {
      setMsg({ error: e.message, ok: '' });
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = (status) =>
    run(() => api(`/api/tickets/${t.id}/status`, { method: 'PATCH', json: { status } }), `Status changed to ${status}`);

  const doReassign = () =>
    run(async () => {
      await api(`/api/tickets/${t.id}/reassign`, { method: 'PATCH', json: { to_user_id: Number(reassignTo) } });
      setReassignTo('');
    }, 'Ticket reassigned');

  const addComment = async (e) => {
    e.preventDefault();
    if (!comment.trim()) return;
    await run(async () => {
      await api(`/api/tickets/${t.id}/comments`, { method: 'POST', json: { text: comment } });
      setComment('');
    });
  };

  const archive = () => {
    if (!window.confirm('Archive this ticket? It will be hidden from everyone except the admin.')) return;
    run(() => api(`/api/tickets/${t.id}/archive`, { method: 'PATCH' }), 'Ticket archived');
  };

  const printPdf = async () => {
    setMsg({ error: '', ok: '' });
    try {
      const blob = await api(`/api/tickets/${t.id}/pdf`, { blob: true });
      const url = URL.createObjectURL(blob);
      const w = window.open(url, '_blank');
      if (!w) {
        // pop-up blocked: fall back to a download
        const a = document.createElement('a');
        a.href = url;
        a.download = `${t.code}.pdf`;
        a.click();
      }
    } catch (e) {
      setMsg({ error: e.message, ok: '' });
    }
  };

  const timeline = [
    ...t.history.map((h) => ({
      at: h.created_at,
      kind: 'st',
      text: (
        <>
          Status <b>{h.status}</b> <span className="muted">by {h.changed_by_name}</span>
        </>
      ),
    })),
    ...t.reassignments.map((r) => ({
      at: r.created_at,
      kind: 're',
      text: (
        <>
          Reassigned from <b>{r.from_user_name || 'Unassigned'}</b> to <b>{r.to_user_name}</b>{' '}
          <span className="muted">by {r.by_user_name}</span>
        </>
      ),
    })),
  ].sort((a, b) => parseDate(a.at) - parseDate(b.at));

  const reassignOptions = (team.data || []).filter((m) => m.id !== t.assigned_to?.id);

  return (
    <div>
      <div className="page-head">
        <div>
          <Link to={user.role === 'admin' ? '/admin/tickets' : '/tickets'} className="small">
            ← Back to tickets
          </Link>
          <h1 style={{ marginTop: 6 }}>
            {t.code}: {t.title}
          </h1>
          <div className="row">
            <StatusBadge status={t.status} />
            <PriorityBadge priority={t.priority} />
            <span className="chip">{catLabel(t.category)}</span>
            {t.is_archived && <span className="badge bk-cancelled">archived</span>}
          </div>
        </div>
        <div className="row">
          <button className="secondary" onClick={printPdf}>
            Print / Save PDF
          </button>
          {user.role === 'admin' && !t.is_archived && (
            <button className="danger" disabled={busy} onClick={archive}>
              Archive
            </button>
          )}
        </div>
      </div>

      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />

      <div className="grid2">
        <div>
          <div className="card">
            <h2>Details</h2>
            <dl className="kv">
              <dt>Raised by</dt>
              <dd>
                {t.raised_by_name} <span className="muted">({t.department})</span>
              </dd>
              <dt>Assigned to</dt>
              <dd>{t.assigned_to ? t.assigned_to.name : <span className="muted">Unassigned</span>}</dd>
              <dt>Created</dt>
              <dd>{fmtDateTime(t.created_at)}</dd>
              <dt>Closed</dt>
              <dd>{t.closed_at ? fmtDateTime(t.closed_at) : '-'}</dd>
            </dl>
            <h3 style={{ marginTop: 16 }}>Description</h3>
            <div className="desc">{t.description}</div>
            {t.image_url && (
              <div style={{ marginTop: 14 }}>
                <h3>Screenshot</h3>
                <TicketImage url={t.image_url} />
              </div>
            )}
          </div>

          <div className="card">
            <h2>Comments ({t.comments.length})</h2>
            {t.comments.length === 0 && <div className="muted small">No comments yet.</div>}
            {t.comments.map((c) => (
              <div className="comment" key={c.id}>
                <b>{c.author_name}</b> <span className="muted small">{fmtDateTime(c.created_at)}</span>
                <p>{c.text}</p>
              </div>
            ))}
            <form onSubmit={addComment} style={{ marginTop: 12 }}>
              <textarea
                style={{ minHeight: 70 }}
                placeholder="Write a comment…"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={4000}
              />
              <button style={{ marginTop: 8 }} disabled={busy || !comment.trim()}>
                Add comment
              </button>
            </form>
          </div>
        </div>

        <div>
          {(statusOptions.length > 0 || user.role === 'admin') && (
            <div className="card">
              <h2>Manage ticket</h2>
              {statusOptions.length > 0 && (
                <div className="field">
                  <label>Update status</label>
                  <div className="row">
                    {statusOptions.map((s) => (
                      <button key={s} className={s === 'Closed' ? 'ok' : ''} disabled={busy} onClick={() => changeStatus(s)}>
                        {user.role === 'admin' && t.status === 'Closed' && s === 'Open' ? 'Re-open' : `Mark ${s}`}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {user.role === 'admin' && (
                <div className="field">
                  <label>Reassign to</label>
                  <div className="row">
                    <select value={reassignTo} onChange={(e) => setReassignTo(e.target.value)} style={{ flex: 1 }}>
                      <option value="">Select support member…</option>
                      {reassignOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.sub_types.join(', ')}) · {m.open_tickets} open
                          {m.availability === 'on_leave' ? ' · ON LEAVE' : ''}
                        </option>
                      ))}
                    </select>
                    <button disabled={busy || !reassignTo} onClick={doReassign}>
                      Reassign
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="card">
            <h2>Timeline</h2>
            <ul className="timeline">
              {timeline.map((e, i) => (
                <li key={i} className={e.kind}>
                  {e.text}
                  <div className="muted small">{fmtDateTime(e.at)}</div>
                </li>
              ))}
            </ul>
          </div>

          <RemotePanel ticket={t} user={user} />
        </div>
      </div>
    </div>
  );
}
