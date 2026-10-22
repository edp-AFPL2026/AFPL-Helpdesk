import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Badge, ErrorBox, fmtDateTime, useFetch } from './ui.jsx';

const TOOL_NAMES = { rustdesk: 'RustDesk', anydesk: 'AnyDesk', quickassist: 'Microsoft Quick Assist' };

/**
 * Remote assistance around an existing tool (RustDesk / AnyDesk / Quick Assist).
 * The user must consent to EVERY session; connection details are only shown to
 * support after consent.
 */
export default function RemotePanel({ ticket, user }) {
  const isOwner = ticket.raised_by.id === user.id;
  const isHelper = user.role === 'admin' || (user.role === 'support' && ticket.assigned_to?.id === user.id);
  const sessions = useFetch(() => api(`/api/tickets/${ticket.id}/remote`), [ticket.id, ticket.status]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // pick up consent / decline from the other side without a manual refresh
  useEffect(() => {
    const t = setInterval(() => sessions.reload(), 8000);
    return () => clearInterval(t);
  }, [sessions.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = sessions.data || [];
  const active = list.find((s) => s.status === 'requested' || s.status === 'consented');
  const canStart = isHelper && !isOwner && !active && ticket.status !== 'Closed';

  const act = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await sessions.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!isOwner && !isHelper) return null;
  if (!canStart && list.length === 0 && !active) return null;

  return (
    <div className="card">
      <div className="row spread">
        <h2>Remote assistance</h2>
        {canStart && (
          <button disabled={busy} onClick={() => act(() => api(`/api/tickets/${ticket.id}/remote`, { method: 'POST' }))}>
            Start remote session
          </button>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        Support connects to the user's computer with an external tool. The user must give consent every time.
      </p>
      <ErrorBox error={error} />

      {list.length === 0 && <div className="muted small">No remote sessions yet.</div>}

      {[...list].reverse().map((s) => (
        <div key={s.id} className="session">
          <div className="row spread">
            <div>
              <b>{s.support_name}</b> → {s.end_user_name}{' '}
              <span className="muted small">via {TOOL_NAMES[s.tool] || s.tool}</span>
            </div>
            <Badge kind={`rs-${s.status}`}>{s.status}</Badge>
          </div>
          <div className="muted small">
            Requested {fmtDateTime(s.requested_at)}
            {s.consent_at && ` · consent ${fmtDateTime(s.consent_at)}`}
            {s.ended_at && ` · ended ${fmtDateTime(s.ended_at)}`}
          </div>

          {s.status === 'requested' && isOwner && (
            <ConsentForm
              session={s}
              user={user}
              busy={busy}
              onConsent={(body) => act(() => api(`/api/remote/${s.id}/consent`, { method: 'PATCH', json: body }))}
              onDecline={() => act(() => api(`/api/remote/${s.id}/decline`, { method: 'PATCH' }))}
            />
          )}

          {s.status === 'requested' && isHelper && (
            <div className="row" style={{ marginTop: 8 }}>
              <span className="muted small">Waiting for the user's consent…</span>
              <button className="secondary sm" disabled={busy} onClick={() => act(() => api(`/api/remote/${s.id}/end`, { method: 'PATCH' }))}>
                Cancel request
              </button>
            </div>
          )}

          {s.status === 'consented' && (
            <div style={{ marginTop: 8 }}>
              {isHelper && s.remote_id && (
                <div className="connbox">
                  Connect with <b>{TOOL_NAMES[s.tool] || s.tool}</b> using ID <b className="mono">{s.remote_id}</b>
                  {s.one_time_password && (
                    <>
                      {' '}
                      and password <b className="mono">{s.one_time_password}</b>
                    </>
                  )}
                </div>
              )}
              {isOwner && <div className="alert info">You allowed this session. You can end it at any time.</div>}
              <button className="danger sm" style={{ marginTop: 8 }} disabled={busy} onClick={() => act(() => api(`/api/remote/${s.id}/end`, { method: 'PATCH' }))}>
                End session
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ConsentForm({ user, busy, onConsent, onDecline, session }) {
  const [remoteId, setRemoteId] = useState(user.remote_id || '');
  const [pwd, setPwd] = useState('');
  return (
    <div className="connbox">
      <b>{session.support_name}</b> asks to connect to your computer. Only allow this if you expect it.
      <div className="grid2" style={{ marginTop: 10 }}>
        <div>
          <label>Your {TOOL_NAMES[session.tool] || 'remote tool'} ID *</label>
          <input value={remoteId} onChange={(e) => setRemoteId(e.target.value)} placeholder="e.g. 123 456 789" />
        </div>
        <div>
          <label>One-time password (optional)</label>
          <input value={pwd} onChange={(e) => setPwd(e.target.value)} />
        </div>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button
          className="ok sm"
          disabled={busy || remoteId.trim().length < 3}
          onClick={() => onConsent({ remote_id: remoteId.trim(), one_time_password: pwd || null })}
        >
          Allow this session
        </button>
        <button className="danger sm" disabled={busy} onClick={onDecline}>
          Decline
        </button>
      </div>
    </div>
  );
}
