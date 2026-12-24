import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Attachments from '../components/Attachments.jsx';
import BackButton from '../components/BackButton.jsx';
import RemotePanel from '../components/RemotePanel.jsx';
import TicketImage from '../components/TicketImage.jsx';
import {
  ErrorBox,
  Loading,
  OverdueBadge,
  PriorityBadge,
  PRIORITIES,
  STATUSES,
  StatusBadge,
  Success,
  catLabel,
  fmtDateTime,
  fmtDay,
  parseDate,
  useCategories,
  useFetch,
  useSettings,
} from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import SolutionCards from '../components/SolutionCards.jsx';

function fmtDuration(ms) {
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins} minute${mins !== 1 ? 's' : ''}`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs !== 1 ? 's' : ''}`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days !== 1 ? 's' : ''}`;
}

const FORWARD = {
  Open: ['In Progress', 'Closed'],
  'In Progress': ['Closed'],
  Closed: [],
  'Pending Approval': [],
  Rejected: [],
};

export default function TicketDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  // Back to whichever list this ticket was actually opened from (My Tickets, Assigned to Me, Department
  // Tickets, All Tickets, ...) via the browser's own navigation stack - BackButton falls back to this
  // role-based guess only when there's nothing to go back to (a notification, a direct link, a refresh).
  const backFallback = user.role === 'admin' ? '/admin/tickets' : user.role === 'hod' ? '/department-tickets' : '/tickets';
  const { data: t, error, loading, reload } = useFetch(() => api(`/api/tickets/${id}`), [id]);
  const { settings } = useSettings();
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [comment, setComment] = useState('');
  const [commentFiles, setCommentFiles] = useState([]);
  const commentFileRef = useRef(null);
  const [closeFiles, setCloseFiles] = useState([]);
  const closeFileRef = useRef(null);
  const [mailOpen, setMailOpen] = useState(false);
  const [mailText, setMailText] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);

  // Who may reassign: admin always, anywhere. A plain support member only on a ticket that is already
  // theirs, or still unassigned in a category they personally cover (picking it up). A Department-Support-
  // HOD instead has oversight of their whole department's queue - any ticket whose category belongs to
  // their department, including one a teammate already holds - matching the backend's /reassign.
  const isHodSupport = user.role === 'hod' && user.is_support;
  const isSupportCapableUser = user.role === 'support' || isHodSupport;
  const { items: categoryItems } = useCategories();
  const ticketData = t; // may still be undefined on first render - this hook must run every render regardless
  const canReassign = user.role === 'admin' || (
    isSupportCapableUser && !!ticketData && (
      isHodSupport
        ? (categoryItems.find((c) => c.name === ticketData.category)?.department || '').trim().toLowerCase() === (user.department || '').trim().toLowerCase()
        : (user.sub_types || []).includes(ticketData.category) && (!ticketData.assigned_to || ticketData.assigned_to.id === user.id)
    )
  );
  const team = useFetch(() => {
    if (user.role === 'admin') return api('/api/admin/support');
    if (canReassign && ticketData) {
      return api(`/api/tickets/${ticketData.id}/reassign-options`).then((rows) =>
        rows.map((r) => ({ id: r.support_id, name: r.support_name, sub_types: r.sub_types, availability: r.availability, open_tickets: r.open_tickets }))
      );
    }
    return Promise.resolve([]);
  }, [user.role, canReassign, ticketData?.id]);
  const [reassignTo, setReassignTo] = useState('');
  const [priorityPick, setPriorityPick] = useState('');
  const [targetDatePick, setTargetDatePick] = useState('');

  // Closing asks "how was it solved?" - that written answer is what later, similar tickets get suggested
  const [closing, setClosing] = useState(false);
  const [resolution, setResolution] = useState('');
  // already-SOLVED look-alikes of this ticket (never open or unsolved ones), with how each was fixed
  const related = useFetch(() => api(`/api/tickets/${id}/related`), [id]);

  useEffect(() => {
    if (t) setTargetDatePick(t.target_date || '');
  }, [t?.id, t?.target_date]);

  if (loading && !t) return <Loading />;
  if (error && !t)
    return (
      <div>
        <ErrorBox error={error} />
        <BackButton className="linklike" fallback={backFallback}>← Back</BackButton>
      </div>
    );
  if (!t) return null;

  // support member, or a HOD the admin has also made a support member, acting as the assignee
  const isAssignee = (user.role === 'support' || (user.role === 'hod' && user.is_support)) && t.assigned_to?.id === user.id;
  const statusOptions = user.role === 'admin' ? STATUSES.filter((s) => s !== t.status) : isAssignee ? FORWARD[t.status] : [];
  // HOD: read-only view of every ticket in their department, except one they raised themselves or
  // (for a HOD also made a support member) one actually assigned to them
  const isReadOnlyForHod = user.role === 'hod' && t.raised_by?.id !== user.id && !isAssignee;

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

  const MIN_SOLUTION = 10; // matches the server: shorter than this is not worth suggesting to anyone
  const submitClose = async (e) => {
    e.preventDefault();
    if (resolution.trim().length < MIN_SOLUTION) return;
    setClosing(false);
    const filesToUpload = [...closeFiles];
    setCloseFiles([]);
    if (closeFileRef.current) closeFileRef.current.value = '';
    return run(async () => {
      await api(`/api/tickets/${t.id}/status`, { method: 'PATCH', json: { status: 'Closed', resolution: resolution.trim() } });
      if (filesToUpload.length > 0) {
        const form = new FormData();
        filesToUpload.forEach((f) => form.append('files', f));
        await api(`/api/tickets/${t.id}/attachments`, { method: 'POST', form });
      }
    }, 'Ticket closed - the solution is saved to help with similar tickets');
  };

  const changeStatus = (status) => {
    if (status === 'Closed') {
      setResolution(t.resolution || '');
      setClosing(true);
      return;
    }
    if (t.status === 'Closed' && !window.confirm(`Re-open ticket ${t.code}? It will move back to "${status}" and the closed date will be cleared.`)) return;
    return run(() => api(`/api/tickets/${t.id}/status`, { method: 'PATCH', json: { status } }), `${t.status === 'Closed' ? 'Ticket re-opened. Status is now' : 'Status changed to'} ${status}`);
  };

  const doReopen = () =>
    run(() => api(`/api/tickets/${t.id}/reopen`, { method: 'POST' }), 'Ticket reopened — support has been notified');

  const doReassign = () =>
    run(async () => {
      await api(`/api/tickets/${t.id}/reassign`, { method: 'PATCH', json: { to_user_id: Number(reassignTo) } });
      setReassignTo('');
    }, 'Ticket reassigned');

  const changePriority = (priority) => run(() => api(`/api/tickets/${t.id}/priority`, { method: 'PATCH', json: { priority } }), `Priority changed to ${priority}`);

  const changeTargetDate = (value) =>
    run(() => api(`/api/tickets/${t.id}/target-date`, { method: 'PATCH', json: { target_date: value || null } }), value ? `Target date set to ${fmtDay(value)}` : 'Target date cleared');

  const addComment = async (e) => {
    e.preventDefault();
    if (!comment.trim() && commentFiles.length === 0) return;
    await run(async () => {
      if (comment.trim()) {
        await api(`/api/tickets/${t.id}/comments`, { method: 'POST', json: { text: comment } });
      }
      if (commentFiles.length > 0) {
        const form = new FormData();
        commentFiles.forEach((f) => form.append('files', f));
        await api(`/api/tickets/${t.id}/attachments`, { method: 'POST', form });
      }
      setComment('');
      setCommentFiles([]);
      if (commentFileRef.current) commentFileRef.current.value = '';
    });
  };

  const sendMail = async (e) => {
    e.preventDefault();
    if (!mailText.trim()) return;
    await run(async () => {
      await api(`/api/tickets/${t.id}/email`, { method: 'POST', json: { message: mailText } });
      setMailText('');
      setMailOpen(false);
    }, 'Email sent');
  };

  const deleteTicket = async () => {
    const typed = window.prompt(
      `This permanently deletes ${t.code} — comments, history, attachments, remote-assist sessions, the raiser's and support's copies, everything. ` +
      `It cannot be undone.\n\nType ${t.code} to confirm:`
    );
    if (typed !== t.code) return;
    setDeleting(true);
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/tickets/${t.id}`, { method: 'DELETE' });
      navigate(user.role === 'admin' ? '/admin/tickets' : '/tickets');
    } catch (e) {
      setMsg({ error: e.message, ok: '' });
      setDeleting(false);
    }
  };

  const hodAct = async (action) => {
    setBusy(true);
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/tickets/${t.id}/${action}`, { method: 'POST', json: { note: rejectNote || null } });
      setMsg({ error: '', ok: action === 'approve' ? 'Ticket approved and assigned to support.' : 'Ticket rejected.' });
      setRejectOpen(false);
      setRejectNote('');
      reload();
    } catch (e) {
      setMsg({ error: e.message, ok: '' });
    } finally {
      setBusy(false);
    }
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
    ...t.history.map((h) => {
      const isApproval = h.is_hod_action && h.status === 'Open';
      const isRejection = h.is_hod_action && h.status === 'Rejected';
      const isPending = h.status === 'Pending Approval';
      let text;
      if (isPending) {
        text = (
          <>
            <span style={{ color: 'var(--primary, #3a609c)', fontWeight: 700 }}>⏳ Sent for HOD approval</span>
            {' '}<span className="muted">by {h.changed_by_name}</span>
          </>
        );
      } else if (isApproval) {
        text = (
          <>
            <span style={{ color: '#1e8e5a', fontWeight: 700 }}>✓ Approved by HOD</span>
            {' '}<span className="muted">{h.changed_by_name}</span>
            {t.approval_note && <div className="muted small" style={{ marginTop: 2 }}>Note: {t.approval_note}</div>}
          </>
        );
      } else if (isRejection) {
        text = (
          <>
            <span style={{ color: 'var(--accent, #d93029)', fontWeight: 700 }}>✗ Rejected by HOD</span>
            {' '}<span className="muted">{h.changed_by_name}</span>
            {t.approval_note && <div className="muted small" style={{ marginTop: 2 }}>Reason: {t.approval_note}</div>}
          </>
        );
      } else if (h.note === 'Reopened') {
        text = (
          <>
            <span style={{ color: 'var(--primary,#3a609c)', fontWeight: 700 }}>↩ Reopened</span>
            {' '}<span className="muted">by {h.changed_by_name}</span>
          </>
        );
      } else {
        text = (
          <>
            Status <b>{h.status}</b> <span className="muted">by {h.changed_by_name}</span>
          </>
        );
      }
      return { at: h.created_at, kind: 'st', text };
    }),
    ...t.reassignments.map((r) => ({
      at: r.created_at,
      kind: 're',
      text: (
        <>
          Reassigned from <b>{r.from_user_name || 'Unassigned'}</b> to <b>{r.to_user_name}</b>{' '}
          <span className="muted">by {r.by_user_name}</span>
          {r.note && <span className="muted" style={{ display: 'block', fontSize: '0.82em', marginTop: 2 }}>{r.note}</span>}
        </>
      ),
    })),
  ].sort((a, b) => parseDate(a.at) - parseDate(b.at));

  // the portal sends the mail (replies go to the sender), so no mail app is needed on the PC
  const mailPerson = user.id === t.assigned_to?.id ? t.raised_by : t.assigned_to;
  const canMail = !!mailPerson?.email && mailPerson.id !== user.id && !isReadOnlyForHod;
  const reassignOptions = (team.data || []).filter((m) => m.id !== t.assigned_to?.id);

  // who gets the "solved before" panel: support/admin (to fix it faster) and the requester while it is
  // still open (the same list the system sent them). A HOD's read-only view gets none.
  const isStaff = isAssignee || user.role === 'admin';
  const isRequester = t.raised_by_id === user.id || t.raised_by?.id === user.id;
  const matches = related.data || [];
  const showRelated = matches.length > 0 && (isStaff || (isRequester && t.status !== 'Closed'));
  const canClose = statusOptions.includes('Closed') && t.status !== 'Closed';

  const replyWithSolution = (m) => {
    setComment(`Hi ${t.raised_by_name}, we've solved something like this before (${m.code}). Please try this:\n\n${m.solution}`);
    document.getElementById('comment-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const closeWith = (m) => {
    setResolution(m.solution);
    setClosing(true);
  };

  return (
    <div>
      {closing && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setClosing(false)}>
          <form className="modal" onSubmit={submitClose}>
            <h2 style={{ marginTop: 0 }}>Close {t.code}</h2>
            <p className="muted small">
              How was it solved? Write it so any colleague could follow it - it is shown to people who hit the same problem later,
              so leave out passwords and personal details.
            </p>
            <textarea
              rows={6} autoFocus required maxLength={4000} value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              placeholder="e.g. Restarted the Print Spooler service and re-added the printer using its IP address."
              style={{ width: '100%' }}
            />
            <div className="muted small" style={{ marginTop: 4 }}>
              {resolution.trim().length < MIN_SOLUTION ? `At least ${MIN_SOLUTION} characters, please.` : `${resolution.trim().length}/4000`}
            </div>
            {/* SOP / solution file attachments */}
            <div style={{ marginTop: 12 }}>
              <div className="muted small" style={{ marginBottom: 6 }}>
                Attach SOP or reference files <span className="muted">(optional — PDF, image)</span>
              </div>
              <button
                type="button"
                className="secondary sm"
                onClick={() => closeFileRef.current?.click()}
              >
                📎 Attach file
              </button>
              <input
                type="file"
                multiple
                accept="application/pdf,image/*"
                ref={closeFileRef}
                style={{ display: 'none' }}
                onChange={(e) => {
                  const added = Array.from(e.target.files || []);
                  setCloseFiles((prev) => [...prev, ...added]);
                  e.target.value = '';
                }}
              />
              {closeFiles.length > 0 && (
                <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {closeFiles.map((f, i) => (
                    <span key={i} className="chip" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      {f.name}
                      <button
                        type="button"
                        className="linklike"
                        style={{ fontSize: 12, lineHeight: 1 }}
                        onClick={() => {
                          const next = closeFiles.filter((_, j) => j !== i);
                          setCloseFiles(next);
                          if (next.length === 0 && closeFileRef.current) closeFileRef.current.value = '';
                        }}
                      >✕</button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            {matches.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div className="muted small" style={{ marginBottom: 4 }}>Fixed something like this before - reuse a solution:</div>
                <div className="chips">
                  {matches.map((m) => (
                    <button key={m.ticket_id} type="button" className="secondary sm" onClick={() => setResolution(m.solution)} title={m.solution}>
                      {m.code}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
              <button type="button" className="secondary" onClick={() => { setClosing(false); setCloseFiles([]); if (closeFileRef.current) closeFileRef.current.value = ''; }}>Cancel</button>
              <button type="submit" className="ok" disabled={resolution.trim().length < MIN_SOLUTION}>Close ticket</button>
            </div>
          </form>
        </div>
      )}
      {mailOpen && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setMailOpen(false)}>
          <form className="modal" onSubmit={sendMail}>
            <h2 style={{ marginTop: 0 }}>Email {mailPerson.name}</h2>
            <p className="muted small">About {t.code}: {t.title}. They can reply straight to your email ({user.email}).</p>
            <textarea rows={6} autoFocus required maxLength={4000} value={mailText} onChange={(e) => setMailText(e.target.value)} placeholder="Write your message" style={{ width: '100%' }} />
            <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
              <button type="button" className="secondary" onClick={() => setMailOpen(false)}>Cancel</button>
              <button type="submit">Send email</button>
            </div>
          </form>
        </div>
      )}
      <div className="page-head">
        <div>
          <BackButton className="linklike small" fallback={backFallback}>← Back to tickets</BackButton>
          <h1 style={{ marginTop: 6 }}>
            {t.code}: {t.title}
          </h1>
          <div className="row">
            <StatusBadge status={t.status} />
            <PriorityBadge priority={t.priority} />
            <span className="chip">{catLabel(t.category)}</span>
            <OverdueBadge ticket={t} />
          </div>
        </div>
        <div className="row">
          {canMail && (
            <button className="secondary" onClick={() => setMailOpen(true)} title="Sent by the portal; replies come to your own email">
              ✉ Email {user.id === t.assigned_to?.id ? 'requester' : 'support'}
            </button>
          )}
          {(user.role === 'support' || user.role === 'admin' || (user.role === 'hod' && user.is_support)) && (
            <button className="secondary" onClick={printPdf}>
              Print / Save PDF
            </button>
          )}
          {user.role === 'admin' && (
            <button className="danger" disabled={busy || deleting} onClick={deleteTicket} title="Permanently deletes it — cannot be undone">
              {deleting ? 'Deleting…' : 'Delete ticket'}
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
              {t.created_by_name && (
                <>
                  <dt>Raised on behalf by</dt>
                  <dd>{t.created_by_name}</dd>
                </>
              )}
              <dt>Assigned to</dt>
              <dd>{t.assigned_to ? t.assigned_to.name : <span className="muted">Unassigned</span>}</dd>
              <dt>Created</dt>
              <dd>{fmtDateTime(t.created_at)}</dd>
              <dt>Target date</dt>
              <dd>
                {t.target_date ? fmtDay(t.target_date) : <span className="muted">Not set</span>}{' '}
                <OverdueBadge ticket={t} />
              </dd>
              <dt>Closed</dt>
              <dd>{t.closed_at ? fmtDateTime(t.closed_at) : '-'}</dd>
              <dt>Device</dt>
              <dd>{t.device_type === 'mobile' ? 'Mobile / tablet' : t.device_type === 'pc' ? 'PC' : <span className="muted">Not recorded</span>}</dd>
              {t.computer_name && (
                <>
                  <dt>Computer name</dt>
                  <dd className="mono">{t.computer_name}</dd>
                </>
              )}
              {t.os_username && (
                <>
                  <dt>Windows username</dt>
                  <dd className="mono">{t.os_username}</dd>
                </>
              )}
              {t.client_ip && (
                <>
                  <dt>IP address</dt>
                  <dd className="mono">{t.client_ip}</dd>
                </>
              )}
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

          {t.resolution && (
            <div className="card sol-resolution">
              <h2>✅ Solution</h2>
              <div className="sol-text">{t.resolution}</div>
              <div className="muted small" style={{ marginTop: 8 }}>
                {t.resolved_by_name ? `Written by ${t.resolved_by_name}` : 'Written by support'}
                {t.closed_at ? ` · ${fmtDateTime(t.closed_at)}` : ''}
              </div>
            </div>
          )}

          {(t.status === 'Rejected' || t.status === 'Pending Approval') && (
            <div className="card" style={{ borderLeft: `4px solid ${t.status === 'Rejected' ? 'var(--accent)' : 'var(--primary, #3a609c)'}` }}>
              <h2 style={{ marginTop: 0 }}>{t.status === 'Rejected' ? 'Rejected by HOD' : 'Awaiting HOD Approval'}</h2>
              {t.approval_note ? (
                <div className="muted small">{t.approval_note}</div>
              ) : t.status === 'Pending Approval' ? (
                <div className="muted small">Your department head has been notified and will review this ticket.</div>
              ) : (
                <div className="muted small">No reason was provided.</div>
              )}

              {/* HOD / Admin approve / reject buttons */}
              {(user.role === 'admin' || (user.role === 'hod' && t.raised_by?.id !== user.id)) && t.status === 'Pending Approval' && (
                <div style={{ marginTop: 14 }}>
                  {!rejectOpen ? (
                    <div className="row" style={{ gap: 8 }}>
                      <button className="ok" disabled={busy} onClick={() => hodAct('approve')}>
                        ✓ Approve
                      </button>
                      <button
                        className="secondary"
                        disabled={busy}
                        style={{ color: 'var(--accent, #c0392b)', borderColor: 'var(--accent, #c0392b)' }}
                        onClick={() => setRejectOpen(true)}
                      >
                        ✗ Reject
                      </button>
                    </div>
                  ) : (
                    <div>
                      <b style={{ fontSize: '.88rem' }}>Rejection reason (optional)</b>
                      <textarea
                        value={rejectNote}
                        onChange={(e) => setRejectNote(e.target.value)}
                        placeholder="Explain why this ticket was rejected (the raiser will see this)…"
                        rows={2}
                        maxLength={500}
                        style={{ width: '100%', marginTop: 6, boxSizing: 'border-box' }}
                      />
                      <div className="row" style={{ gap: 8, marginTop: 8 }}>
                        <button
                          disabled={busy}
                          style={{ background: 'var(--accent, #c0392b)', color: '#fff', border: 'none', borderRadius: 6, padding: '6px 16px', fontWeight: 600, cursor: 'pointer' }}
                          onClick={() => hodAct('reject')}
                        >
                          Confirm Reject
                        </button>
                        <button type="button" className="secondary" disabled={busy} onClick={() => setRejectOpen(false)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <Attachments
            ticket={t}
            user={user}
            canAdd={isAssignee || user.role === 'admin'}
            canView={isRequester || isAssignee || user.role === 'admin'}
            onChanged={async (ok) => {
              await reload();
              setMsg({ error: '', ok });
            }}
          />

          <div className="card">
            <h2>{isAssignee ? 'Remarks & comments' : 'Comments'} ({t.comments.length})</h2>
            {t.comments.length === 0 && <div className="muted small">No comments yet.</div>}
            {t.comments.map((c) => (
              <div className="comment" key={c.id}>
                <b>{c.author_name}</b> <span className="muted small">{fmtDateTime(c.created_at)}</span>
                <p>{c.text}</p>
              </div>
            ))}
            {isReadOnlyForHod ? (
              <div className="muted small" style={{ marginTop: 12 }}>
                HOD access is read-only for tickets you did not raise yourself.
              </div>
            ) : (
              <form id="comment-form" onSubmit={addComment} style={{ marginTop: 12 }}>
                <textarea
                  style={{ minHeight: 70 }}
                  placeholder={isAssignee ? 'Add a remark on the current status (e.g. "Diagnosed the issue, part on order")…' : 'Write a comment…'}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  maxLength={4000}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <button disabled={busy || (!comment.trim() && commentFiles.length === 0)}>
                    {isAssignee ? 'Add remark' : 'Add comment'}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => commentFileRef.current?.click()}
                    title="Attach file"
                  >
                    📎 Attach file
                  </button>
                  <input
                    ref={commentFileRef}
                    type="file"
                    multiple
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    style={{ display: 'none' }}
                    onChange={(e) => setCommentFiles(Array.from(e.target.files || []).slice(0, 10))}
                  />
                </div>
                {commentFiles.length > 0 && (
                  <ul className="muted small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                    {commentFiles.map((f, i) => (
                      <li key={i}>
                        {f.name}
                        <button
                          type="button"
                          className="secondary sm"
                          style={{ marginLeft: 6 }}
                          onClick={() => {
                            const next = commentFiles.filter((_, j) => j !== i);
                            setCommentFiles(next);
                            if (next.length === 0 && commentFileRef.current) commentFileRef.current.value = '';
                          }}
                        >
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </form>
            )}
          </div>
        </div>

        <div>
          {showRelated && (
            <div className="card sol-card">
              <h2>{isStaff ? '🧠 Solved before' : '💡 Suggested solutions'}</h2>
              <p className="muted small" style={{ marginTop: 0 }}>
                {isStaff
                  ? 'Similar tickets that were already solved, and how - reuse what worked. Only solved tickets appear here.'
                  : "We've solved something like this before. Try these while support picks up your ticket."}
              </p>
              <SolutionCards
                matches={matches}
                tone={isStaff ? 'info' : 'success'}
                renderAction={
                  isStaff && !isReadOnlyForHod
                    ? (m) => (
                        <>
                          <button type="button" className="secondary sm" onClick={() => replyWithSolution(m)}>Use as reply</button>
                          {canClose && <button type="button" className="ok sm" onClick={() => closeWith(m)}>Close with this solution</button>}
                        </>
                      )
                    : undefined
                }
              />
            </div>
          )}

          {(statusOptions.length > 0 || isAssignee || user.role === 'admin' || canReassign) && (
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
              {(isAssignee || user.role === 'admin') && (
                <div className="field">
                  <label>Priority</label>
                  <div className="row">
                    <Select value={priorityPick || t.priority} onChange={(e) => setPriorityPick(e.target.value)} style={{ flex: 1 }}>
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </Select>
                    <button disabled={busy || (priorityPick || t.priority) === t.priority} onClick={() => changePriority(priorityPick || t.priority)}>
                      Save
                    </button>
                  </div>
                </div>
              )}
              {user.role === 'admin' && (
                <div className="field">
                  <label>Target date</label>
                  <div className="row">
                    <input type="date" value={targetDatePick} onChange={(e) => setTargetDatePick(e.target.value)} style={{ flex: 1 }} required />
                    <button disabled={busy || !targetDatePick || targetDatePick === (t.target_date || '')} onClick={() => changeTargetDate(targetDatePick)}>
                      Save
                    </button>
                  </div>
                  <div className="muted small" style={{ marginTop: 4 }}>Overdue tracking (like Jira) counts the days past this date while the ticket is still open. Only an admin can change it.</div>
                </div>
              )}
              {canReassign && (
                <div className="field">
                  <label>Reassign to</label>
                  <div className="row">
                    <Select value={reassignTo} onChange={(e) => setReassignTo(e.target.value)} style={{ flex: 1 }}>
                      <option value="">Select support member…</option>
                      {reassignOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id === user.id ? 'Myself' : m.name} ({m.sub_types.join(', ')}) · {m.open_tickets} open
                          {m.availability === 'on_leave' ? ' · ON LEAVE' : ''}
                        </option>
                      ))}
                    </Select>
                    <button disabled={busy || !reassignTo} onClick={doReassign}>
                      Reassign
                    </button>
                  </div>
                  {user.role !== 'admin' && (
                    <div className="muted small" style={{ marginTop: 4 }}>
                      {ticketData.assigned_to ? 'Hand this ticket off to a teammate.' : 'Pick up this ticket for yourself, or assign it to a teammate.'}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {t.status === 'Closed' && (isRequester || user.role === 'admin') && (() => {
            const window = settings?.reopen_window_days || 0;
            const closedAt = t.closed_at ? parseDate(t.closed_at) : null;
            const deadline = window > 0 && closedAt ? new Date(closedAt.getTime() + window * 86400000) : null;
            const withinWindow = user.role === 'admin' || !deadline || new Date() <= deadline;
            return (
              <div className="card" style={{ borderLeft: `4px solid ${withinWindow ? 'var(--primary,#3a609c)' : 'var(--border)'}` }}>
                <h2 style={{ margin: '0 0 6px' }}>Reopen this ticket</h2>
                {withinWindow ? (
                  <>
                    <p className="muted small" style={{ margin: '0 0 12px' }}>
                      If the issue is not resolved, you can reopen this ticket. The assigned support member will be notified.
                      {deadline && (
                        <> Reopen available until <b>{fmtDateTime(deadline.toISOString())}</b>.</>
                      )}
                    </p>
                    <button className="secondary" disabled={busy} onClick={doReopen}>
                      Reopen ticket
                    </button>
                  </>
                ) : (
                  <p className="muted small" style={{ margin: 0 }}>
                    The {window}-day reopen window has passed (closed on {fmtDateTime(t.closed_at)}).
                    Contact support if you still need help.
                  </p>
                )}
              </div>
            );
          })()}

          <RemotePanel ticket={t} user={user} />

          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 4 }}>
              <h2 style={{ margin: 0 }}>Timeline</h2>
              {(() => {
                const created = parseDate(t.created_at);
                if (t.status === 'Closed' && t.closed_at) {
                  const dur = fmtDuration(parseDate(t.closed_at) - created);
                  return (
                    <span style={{ fontSize: '.82rem', fontWeight: 700, padding: '3px 10px', borderRadius: 20, background: 'rgba(22,163,74,.1)', color: '#1a6b40', border: '1px solid rgba(22,163,74,.25)', whiteSpace: 'nowrap' }}>
                      ✓ Closed in {dur}
                    </span>
                  );
                }
                const dur = fmtDuration(Date.now() - created);
                return (
                  <span style={{ fontSize: '.82rem', fontWeight: 600, padding: '3px 10px', borderRadius: 20, background: 'rgba(58,96,156,.08)', color: 'var(--primary,#3a609c)', border: '1px solid rgba(58,96,156,.18)', whiteSpace: 'nowrap' }}>
                    Open for {dur}
                  </span>
                );
              })()}
            </div>
            {t.target_date && (
              <div className="muted small" style={{ marginBottom: 10 }}>
                Target date: <b>{fmtDay(t.target_date)}</b> <OverdueBadge ticket={t} />
              </div>
            )}
            <ul className="timeline">
              {timeline.map((e, i) => (
                <li key={i} className={e.kind}>
                  {e.text}
                  <div className="muted small">{fmtDateTime(e.at)}</div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
