import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import { Breadcrumb, ErrorBox, Loading, Pagination, PriorityBadge, StatusBadge, Success, fmtDateTime, useFetch } from '../components/ui.jsx';

const TABS = [
  { key: 'pending',  label: 'Pending',  color: '#3a609c' },
  { key: 'approved', label: 'Approved', color: '#1a7a4a' },
  { key: 'rejected', label: 'Rejected', color: '#c0392b' },
];

export default function HodApprovals() {
  const [tab, setTab] = useState('pending');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [rejectId, setRejectId] = useState(null);
  const [rejectNote, setRejectNote] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [limit, setLimit] = useState(25);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    document.title = 'Approvals · Aakar Foundry IT Helpdesk';
  }, []);

  const { data, loading, error, reload } = useFetch(
    () => api('/api/tickets/pending-approval' + qs({ tab })),
    [tab]
  );
  const tickets = data?.items || [];
  const shown = tickets.slice(offset, offset + limit);

  const act = async (id, action, note) => {
    setBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/tickets/${id}/${action}`, { method: 'POST', json: { note: note || null } });
      setMsg({ error: '', ok: action === 'approve' ? 'Ticket approved and assigned to support.' : 'Ticket rejected.' });
      setRejectId(null);
      setRejectNote('');
      reload();
    } catch (e) {
      setMsg({ error: e.message, ok: '' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <Breadcrumb trail={[['My Department', '/department-dashboard'], ['Approvals']]} />
      <div className="page-head">
        <div>
          <h1>Approval Records</h1>
          <span className="muted">Tickets from your department — pending, approved, and rejected</span>
        </div>
      </div>

      {/* Tab bar */}
      <div className="row" style={{ gap: 8, marginBottom: 16 }}>
        {TABS.map(({ key, label, color }) => (
          <button
            key={key}
            type="button"
            onClick={() => { setTab(key); setExpandedId(null); setMsg({ error: '', ok: '' }); setOffset(0); }}
            style={{
              padding: '6px 18px', borderRadius: 20, fontSize: '.82rem', fontWeight: tab === key ? 700 : 500,
              border: tab === key ? `2px solid ${color}` : '1.5px solid var(--border)',
              background: tab === key ? `${color}18` : 'transparent',
              color: tab === key ? color : 'var(--fg)',
              cursor: 'pointer',
            }}
          >
            {label}
            {tab === key && data ? ` (${data.total})` : ''}
          </button>
        ))}
      </div>

      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />

      {loading && !data ? (
        <Loading />
      ) : error ? (
        <ErrorBox error={error} />
      ) : tickets.length === 0 ? (
        <div className="card">
          <div className="empty">
            {tab === 'pending' ? 'No tickets are waiting for your approval.' :
             tab === 'approved' ? 'No tickets have been approved yet.' :
             'No tickets have been rejected.'}
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Raised by</th>
                  <th>Category</th>
                  <th>Priority</th>
                  <th>Raised</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <Fragment key={t.id}>
                    <tr
                      style={{ cursor: 'pointer' }}
                      onClick={(e) => {
                        // don't expand when clicking buttons or links
                        if (e.target.closest('button, a')) return;
                        setExpandedId(expandedId === t.id ? null : t.id);
                      }}
                    >
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: '.75rem', color: 'var(--primary)', opacity: .7 }}>
                            {expandedId === t.id ? '▾' : '▸'}
                          </span>
                          <div>
                            <Link to={`/tickets/${t.id}`} style={{ fontWeight: 600 }} onClick={(e) => e.stopPropagation()}>{t.code}</Link>
                            <div className="muted small" style={{ maxWidth: 260 }}>{t.title}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div>{t.raised_by_name}</div>
                        <div className="muted small">{t.department}</div>
                      </td>
                      <td><span className="chip">{t.category}</span></td>
                      <td><PriorityBadge priority={t.priority} /></td>
                      <td className="muted small">{fmtDateTime(t.created_at)}</td>
                      <td>
                        {tab === 'pending' && rejectId !== t.id && (
                          <div className="row" style={{ gap: 6 }}>
                            <button
                              className="ok sm"
                              disabled={busy}
                              onClick={(e) => { e.stopPropagation(); act(t.id, 'approve', null); }}
                            >
                              ✓ Approve
                            </button>
                            <button
                              className="secondary sm"
                              disabled={busy}
                              style={{ color: 'var(--accent, #c0392b)', borderColor: 'var(--accent, #c0392b)' }}
                              onClick={(e) => { e.stopPropagation(); setRejectId(t.id); setRejectNote(''); }}
                            >
                              ✗ Reject
                            </button>
                          </div>
                        )}
                        {tab !== 'pending' && (
                          <StatusBadge status={t.status} />
                        )}
                      </td>
                    </tr>

                    {/* Expandable detail row */}
                    {expandedId === t.id && (
                      <tr>
                        <td colSpan={6} style={{ background: 'rgba(58,96,156,.04)', padding: '12px 18px 14px', borderTop: '1px solid var(--border)' }}>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 24px', marginBottom: 10 }}>
                            <div><span className="muted small">Status: </span><StatusBadge status={t.status} /></div>
                            <div><span className="muted small">Priority: </span><PriorityBadge priority={t.priority} /></div>
                            <div><span className="muted small">Category: </span><span style={{ fontWeight: 500 }}>{t.category}</span></div>
                            <div><span className="muted small">Raised by: </span><span style={{ fontWeight: 500 }}>{t.raised_by_name}</span></div>
                          </div>
                          {t.description && (
                            <div style={{ marginBottom: 8 }}>
                              <div style={{ fontWeight: 600, fontSize: '.82rem', color: 'var(--primary)', marginBottom: 4 }}>Problem Description</div>
                              <div style={{ fontSize: '.88rem', lineHeight: 1.5, whiteSpace: 'pre-wrap', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px' }}>
                                {t.description}
                              </div>
                            </div>
                          )}
                          <div className="row" style={{ gap: 8, marginTop: 6 }}>
                            <Link to={`/tickets/${t.id}`} className="btn secondary sm" style={{ fontSize: '.8rem' }}>
                              Open full detail →
                            </Link>
                          </div>
                        </td>
                      </tr>
                    )}

                    {rejectId === t.id && (
                      <tr>
                        <td colSpan={6} style={{ background: 'rgba(201,56,44,.04)', padding: '10px 14px' }}>
                          <b style={{ fontSize: '.88rem' }}>Rejection reason (optional)</b>
                          <textarea
                            value={rejectNote}
                            onChange={(e) => setRejectNote(e.target.value)}
                            placeholder="Explain why this ticket was rejected (the raiser will see this)…"
                            rows={2}
                            maxLength={500}
                            style={{ width: '100%', marginTop: 6 }}
                          />
                          <div className="row" style={{ gap: 8, marginTop: 8 }}>
                            <button
                              disabled={busy}
                              style={{ background: 'var(--accent, #c0392b)', color: '#fff', border: 'none', borderRadius: 6, padding: '6px 16px', fontWeight: 600, cursor: 'pointer' }}
                              onClick={() => act(t.id, 'reject', rejectNote)}
                            >
                              Confirm Reject
                            </button>
                            <button
                              type="button"
                              className="secondary sm"
                              disabled={busy}
                              onClick={() => setRejectId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            total={tickets.length}
            limit={limit}
            offset={offset}
            onChange={setOffset}
            onLimitChange={(n) => { setLimit(n); setOffset(0); }}
          />
        </div>
      )}
    </div>
  );
}
