import { useState } from 'react';
import { api } from '../api.js';
import { fmtDay } from './ui.jsx';

/** "Have we solved this before?" - a short list of already-solved tickets with how each was fixed.
 * Shared by the raise-a-ticket form (a hint before submitting), a requester's open ticket (the same list,
 * sent to them automatically) and the support view of a ticket (what worked last time). The strongest
 * match opens by default; the rest stay one click away so the card never turns into a wall of text.
 *
 * `renderAction(match)` lets each page add its own button (e.g. "Use as reply"). */
function AttachmentOpenButton({ ticketId, attachment: a }) {
  const [busy, setBusy] = useState(false);
  const isPdf = a.content_type === 'application/pdf';
  const open = async () => {
    setBusy(true);
    try {
      const blob = await api(`/api/tickets/${ticketId}/attachments/${a.id}`, { blob: true });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={open}
      disabled={busy}
      style={{
        display: 'flex', alignItems: 'center', gap: 6,
        padding: '6px 14px', borderRadius: 7, cursor: busy ? 'wait' : 'pointer',
        background: 'var(--primary, #2563eb)', color: '#fff',
        border: 'none', fontWeight: 600, fontSize: 13,
        boxShadow: '0 1px 4px rgba(37,99,235,.25)',
      }}
    >
      {busy ? '…' : (isPdf ? '📄' : '🖼️')} {busy ? 'Opening…' : `Open — ${a.filename}`}
    </button>
  );
}

export default function SolutionCards({ matches, renderAction, tone = 'info' }) {
  const [open, setOpen] = useState(() => new Set([matches[0]?.ticket_id]));
  const toggle = (id) => setOpen((s) => {
    const next = new Set(s);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  return (
    <ul className={`sol-list sol-${tone}`}>
      {matches.map((m, i) => {
        const isOpen = open.has(m.ticket_id);
        const pct = Math.round(m.score * 100);
        return (
          <li key={m.ticket_id} className={`sol-item${isOpen ? ' open' : ''}`}>
            <button type="button" className="sol-head" aria-expanded={isOpen} onClick={() => toggle(m.ticket_id)}>
              <span className="sol-rank">{i + 1}</span>
              <span className="sol-title">
                <b>{m.title}</b>
                <span className="muted small">
                  {m.code} · {m.category}
                  {m.closed_at ? ` · solved ${fmtDay(m.closed_at.slice(0, 10))}` : ''}
                  {m.resolution_days != null ? ` · took ${m.resolution_days === 0 ? 'under a day' : `${m.resolution_days}d`}` : ''}
                </span>
              </span>
              <span className="sol-match" title="How closely this matches">{pct}% match</span>
              <span className="sol-chev" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
            </button>
            {isOpen && (
              <div className="sol-body">
                <div className="sol-text">{m.solution}</div>
                {m.matched_terms.length > 0 && (
                  <div className="chips" style={{ marginTop: 8 }}>
                    <span className="muted small">Matched on</span>
                    {m.matched_terms.map((w) => <span key={w} className="chip">{w}</span>)}
                  </div>
                )}
                <div className="muted small" style={{ marginTop: 6 }}>
                  {m.source === 'resolution' ? 'Written by' : 'From the discussion, by'} {m.resolved_by_name || 'support'}
                </div>
                {m.attachments && m.attachments.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div className="muted small" style={{ marginBottom: 6, fontWeight: 600 }}>📎 Reference files</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {m.attachments.map((a) => (
                        <AttachmentOpenButton key={a.id} ticketId={m.ticket_id} attachment={a} />
                      ))}
                    </div>
                  </div>
                )}
                {renderAction && <div className="row" style={{ marginTop: 10 }}>{renderAction(m)}</div>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
