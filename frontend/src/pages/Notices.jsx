import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useIsPhone } from '../components/FilterBar.jsx';
import { ErrorBox, Success, fmtDateTime, useFetch } from '../components/ui.jsx';

/* ── severity config ───────────────────────────────────────────── */
const SEVERITY = [
  { value: 'warning',  label: 'Warning',  icon: '⚠️',  bg: '#fff7ed', border: '#f59e0b', text: '#92400e', chip: '#fef9c3', chipBorder: '#fde047', chipText: '#713f12' },
  { value: 'critical', label: 'Critical', icon: '🚨',  bg: '#fff1f2', border: '#f43f5e', text: '#881337', chip: '#ffe4e6', chipBorder: '#fda4af', chipText: '#9f1239' },
  { value: 'info',     label: 'Info',     icon: 'ℹ️',  bg: '#eff6ff', border: '#3b82f6', text: '#1e3a8a', chip: '#dbeafe', chipBorder: '#93c5fd', chipText: '#1d4ed8' },
  { value: 'success',  label: 'Resolved', icon: '✅',  bg: '#f0fdf4', border: '#22c55e', text: '#14532d', chip: '#dcfce7', chipBorder: '#86efac', chipText: '#15803d' },
];
const sev = (v) => SEVERITY.find((s) => s.value === v) || SEVERITY[0];

const ETA_PRESETS = [
  { label: '30 min',         value: '30 minutes' },
  { label: '1 hour',         value: '1 hour' },
  { label: '2–3 hours',      value: '2–3 hours' },
  { label: 'End of day',     value: 'By end of day' },
  { label: 'Under investigation', value: 'Under investigation — updates to follow' },
];

/* ── helpers ───────────────────────────────────────────────────── */
function localDateStr(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function localTimeStr(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function combineToISO(date, time) {
  if (!date) return null;
  const t = time || '00:00';
  return new Date(`${date}T${t}:00`).toISOString();
}
function fmtDT(date, time) {
  if (!date) return null;
  return new Date(`${date}T${time || '00:00'}:00`).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}
function fmtDate(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

/* ════════════════════════════════════════════════════════════════ */
export default function Notices() {
  const [msg, setMsg] = useState({ ok: '', error: '' });
  const notify = (ok, error = '') => setMsg({ ok, error });
  const { data, reload } = useFetch(() => api('/api/notices'), []);
  const notices = data || [];
  const active = notices.filter((n) => n.is_active);
  const resolved = notices.filter((n) => !n.is_active);

  const resolve = async (id) => {
    try { await api(`/api/notices/${id}/resolve`, { method: 'PATCH' }); notify('Notice marked as resolved.'); reload(); }
    catch (e) { notify('', e.message); }
  };
  const del = async (id) => {
    if (!window.confirm('Delete this notice permanently?')) return;
    try { await api(`/api/notices/${id}`, { method: 'DELETE' }); notify('Notice deleted.'); reload(); }
    catch (e) { notify('', e.message); }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>System Notices</h1>
          <span className="muted">Broadcast alerts visible on every user's dashboard</span>
        </div>
      </div>

      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />

      <PostForm onDone={(m) => { notify(m); reload(); }} />

      {active.length > 0 && (
        <div className="card" style={{ marginTop: 20 }}>
          <div className="card-head"><h2>🔴 Active Notices ({active.length})</h2></div>
          <NoticeTable rows={active} onResolve={resolve} onDelete={del} />
        </div>
      )}

      {resolved.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>✅ Resolved</h2><span className="muted small">Last 10</span></div>
          <NoticeTable rows={resolved.slice(0, 10)} onDelete={del} />
        </div>
      )}

      {notices.length === 0 && (
        <div className="card" style={{ marginTop: 20 }}>
          <div className="empty">No notices yet. Use the form above to post a system-wide alert.</div>
        </div>
      )}
    </div>
  );
}

/* ── notice table ──────────────────────────────────────────────── */
function NoticeTable({ rows, onResolve, onDelete }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Notice</th>
            <th>Severity</th>
            <th>ETA</th>
            <th>Active window</th>
            <th>Posted</th>
            <th>{onResolve ? 'Actions' : 'Status'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((n) => {
            const s = sev(n.severity || 'warning');
            return (
              <tr key={n.id}>
                <td style={{ minWidth: 220, maxWidth: 360 }}>
                  <div style={{ fontWeight: 700 }}>{n.title}</div>
                  <div className="muted small" style={{ whiteSpace: 'pre-wrap' }}>{n.message}</div>
                </td>
                <td>
                  <span style={{ fontSize: 11, fontWeight: 600, background: s.chipBorder, color: s.text, borderRadius: 4, padding: '1px 7px', textTransform: 'uppercase', letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>
                    {s.icon} {s.label}
                  </span>
                </td>
                <td className="small">{n.eta || '—'}</td>
                <td className="muted small" style={{ whiteSpace: 'nowrap' }}>
                  {fmtDate(n.start_date) || 'Now'} → {fmtDate(n.end_date) || 'Manual resolve'}
                </td>
                <td className="muted small" style={{ whiteSpace: 'nowrap' }}>
                  {n.created_by_name || 'IT Support'}
                  <div>{fmtDateTime(n.created_at)}</div>
                </td>
                <td>
                  {onResolve ? (
                    <div className="row" style={{ gap: 6 }}>
                      <button className="secondary sm" onClick={() => onResolve(n.id)}>Mark Resolved</button>
                      <button className="secondary sm danger" onClick={() => onDelete(n.id)}>Delete</button>
                    </div>
                  ) : (
                    <>
                      <div className="muted small" style={{ whiteSpace: 'nowrap' }}>
                        {n.resolved_at ? `Resolved ${fmtDateTime(n.resolved_at)} by ${n.resolved_by_name || '—'}` : '—'}
                      </div>
                      <button className="secondary sm danger" style={{ marginTop: 4 }} onClick={() => onDelete(n.id)}>Delete</button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ── post form ─────────────────────────────────────────────────── */
function PostForm({ onDone }) {
  const phone = useIsPhone();
  const now = new Date();
  const empty = {
    title: '', message: '', eta: '', severity: 'warning',
    startDate: localDateStr(now), startTime: localTimeStr(now),
    endDate: '', endTime: '18:00',
  };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { user } = useAuth();
  const viewerName = user?.name || 'there';
  const viewerInitials = (user?.name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const setV = (k, v) => setF((p) => ({ ...p, [k]: v }));

  const activeSev = sev(f.severity);
  const startISO = combineToISO(f.startDate, f.startTime);
  const endISO = f.endDate ? combineToISO(f.endDate, f.endTime) : null;

  const submit = async (e) => {
    e.preventDefault();
    if (endISO && startISO && new Date(endISO) <= new Date(startISO)) {
      setError('End date/time must be after start date/time.'); return;
    }
    setBusy(true); setError('');
    try {
      await api('/api/notices', {
        method: 'POST',
        json: { title: f.title, message: f.message, eta: f.eta || null, start_date: startISO, end_date: endISO },
      });
      setF(empty);
      onDone('Notice posted — now visible on all user dashboards.');
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit}>
      {/* ── header card ── */}
      <div className="card">
        <div className="card-head" style={{ marginBottom: 0 }}>
          <div>
            <h2 style={{ margin: 0 }}>📢 Post New Notice</h2>
            <div className="muted small" style={{ marginTop: 2 }}>Visible on every user's dashboard immediately</div>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : '1fr 360px', gap: 16, marginTop: 16, alignItems: 'start' }}>

        {/* ── LEFT: form fields ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>

          {/* Severity */}
          <div className="card" style={{ padding: '16px 20px' }}>
            <div style={{ fontWeight: 600, marginBottom: 10, fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>Alert Type</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {SEVERITY.map((s) => (
                <label key={s.value} style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '8px 16px',
                  border: `2px solid ${f.severity === s.value ? s.border : 'var(--border)'}`,
                  borderRadius: 10, cursor: 'pointer', flex: '1 0 auto',
                  background: f.severity === s.value ? s.bg : 'var(--surface)',
                  transition: 'all 0.15s',
                }}>
                  <input type="radio" name="severity" value={s.value} checked={f.severity === s.value}
                    onChange={() => setV('severity', s.value)} style={{ display: 'none' }} />
                  <span style={{ fontSize: 18 }}>{s.icon}</span>
                  <span style={{ fontWeight: 600, fontSize: 14, color: f.severity === s.value ? s.text : 'inherit' }}>{s.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Title + Message */}
          <div className="card" style={{ padding: '16px 20px' }}>
            <div style={{ fontWeight: 600, marginBottom: 10, fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>Notice Content</div>
            <ErrorBox error={error} />
            <div className="field">
              <label>Title *</label>
              <input value={f.title} onChange={set('title')} required minLength={3} maxLength={200}
                placeholder="e.g. SAP System Unavailable" style={{ fontSize: 15, fontWeight: 600 }} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Message *</label>
              <textarea value={f.message} onChange={set('message')} required minLength={5} maxLength={2000}
                rows={4} placeholder="Describe the issue and what users should do in the meantime..."
                style={{ width: '100%', resize: 'vertical' }} />
            </div>
          </div>

          {/* ETA */}
          <div className="card" style={{ padding: '16px 20px' }}>
            <div style={{ fontWeight: 600, marginBottom: 10, fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>Estimated Resolution</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              {ETA_PRESETS.map((p) => (
                <button key={p.value} type="button"
                  onClick={() => setV('eta', f.eta === p.value ? '' : p.value)}
                  style={{
                    padding: '6px 14px', borderRadius: 20, border: `1.5px solid ${f.eta === p.value ? activeSev.border : 'var(--border)'}`,
                    background: f.eta === p.value ? activeSev.bg : 'var(--surface)',
                    color: f.eta === p.value ? activeSev.text : 'inherit',
                    fontWeight: f.eta === p.value ? 600 : 400, cursor: 'pointer', fontSize: 13,
                    transition: 'all 0.15s',
                  }}>
                  {p.label}
                </button>
              ))}
            </div>
            <input value={f.eta} onChange={set('eta')} maxLength={200}
              placeholder="Or type a custom estimate, e.g. 'by 3:00 PM today'" />
          </div>

          {/* Date & Time */}
          <div className="card" style={{ padding: '16px 20px' }}>
            <div style={{ fontWeight: 600, marginBottom: 10, fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>Active Window</div>
            <div style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : '1fr 1fr', gap: phone ? 16 : 20 }}>

              {/* Start */}
              <div>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#22c55e', display: 'inline-block' }} />
                  Start Date &amp; Time *
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: 11 }}>Date</label>
                    <input type="date" value={f.startDate} onChange={set('startDate')} required />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: 11 }}>Time</label>
                    <input type="time" value={f.startTime} onChange={set('startTime')} required />
                  </div>
                </div>
                {f.startDate && (
                  <div style={{ marginTop: 6, fontSize: 12, color: '#16a34a', fontWeight: 500 }}>
                    ▶ {fmtDT(f.startDate, f.startTime)}
                  </div>
                )}
              </div>

              {/* End */}
              <div>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#ef4444', display: 'inline-block' }} />
                  End Date &amp; Time
                  <span className="muted small" style={{ fontWeight: 400 }}>(optional)</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: 11 }}>Date</label>
                    <input type="date" value={f.endDate} onChange={set('endDate')} min={f.startDate} />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: 11 }}>Time</label>
                    <input type="time" value={f.endTime} onChange={set('endTime')} />
                  </div>
                </div>
                <div style={{ marginTop: 6, fontSize: 12, color: f.endDate ? '#dc2626' : 'var(--muted)', fontWeight: 500 }}>
                  {f.endDate ? `■ ${fmtDT(f.endDate, f.endTime)}` : 'No end — show until manually resolved'}
                </div>
              </div>
            </div>
          </div>

          <button disabled={busy} style={{ alignSelf: 'flex-start', fontSize: 15, padding: '10px 28px' }}>
            {busy ? 'Posting…' : '📢 Post Notice to All Users'}
          </button>
        </div>

        {/* ── RIGHT: live preview ── */}
        <div style={{ position: 'sticky', top: 16 }}>
          <div style={{ fontWeight: 600, fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)', marginBottom: 10, padding: '0 4px' }}>
            Live Preview
          </div>

          {/* Dashboard preview frame */}
          <div style={{
            border: '1px solid var(--border)', borderRadius: 16, overflow: 'hidden',
            background: 'var(--bg)', boxShadow: '0 8px 24px rgba(15,23,42,0.08), 0 1px 3px rgba(15,23,42,0.06)',
          }}>
            {/* fake browser/app chrome */}
            <div style={{ height: 34, background: 'var(--surface2, #f1f5f9)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', padding: '0 12px', gap: 6 }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#fca5a5' }} />
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#fde68a' }} />
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#86efac' }} />
              <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>Dashboard</span>
            </div>

            {/* fake hero bar */}
            <div style={{ padding: '12px 16px', background: 'linear-gradient(135deg, #1e3a5f 0%, #2e5d9e 100%)', display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{
                width: 32, height: 32, borderRadius: '50%', background: 'rgba(255,255,255,0.18)', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, color: '#fff',
              }}>{viewerInitials}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>Welcome back, {viewerName}</div>
                <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.65)', marginTop: 1 }}>Here's what's happening today</div>
              </div>
              <div style={{
                width: 28, height: 28, borderRadius: 8, background: 'rgba(255,255,255,0.14)', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13,
              }}>🔔</div>
            </div>

            {/* notice preview */}
            <div style={{ padding: 14, background: 'var(--surface2, #f8fafc)' }}>
              <div style={{
                background: 'var(--surface, #fff)',
                border: `1px solid ${activeSev.chipBorder}`,
                borderLeft: `4px solid ${activeSev.border}`,
                borderRadius: 12, padding: '14px 16px',
                display: 'flex', gap: 12, alignItems: 'flex-start',
                boxShadow: '0 1px 2px rgba(15,23,42,0.04)',
              }}>
                <span style={{
                  fontSize: 17, flexShrink: 0, width: 32, height: 32, borderRadius: '50%',
                  background: activeSev.chip, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  border: `1px solid ${activeSev.chipBorder}`,
                }}>{activeSev.icon}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                    <span style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--text, #1e293b)' }}>
                      {f.title || 'Notice Title'}
                    </span>
                    <span style={{
                      fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em',
                      background: activeSev.chip, color: activeSev.text, border: `1px solid ${activeSev.chipBorder}`,
                      borderRadius: 5, padding: '2px 7px', flexShrink: 0,
                    }}>{activeSev.label}</span>
                  </div>
                  <div style={{ color: 'var(--muted-dark, #475569)', fontSize: 13, lineHeight: 1.5 }}>
                    {f.message || 'Your message will appear here...'}
                  </div>
                  {(f.eta || f.endDate) && (
                    <div style={{ marginTop: 9, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {f.eta && (
                        <span style={{ fontSize: 11.5, background: activeSev.chip, border: `1px solid ${activeSev.chipBorder}`, borderRadius: 20, padding: '3px 10px', color: activeSev.text, fontWeight: 600 }}>
                          ⏱ {f.eta}
                        </span>
                      )}
                      {f.endDate && (
                        <span style={{ fontSize: 11.5, background: 'var(--surface2, #f1f5f9)', border: '1px solid var(--border)', borderRadius: 20, padding: '3px 10px', color: 'var(--muted-dark, #475569)', fontWeight: 500 }}>
                          🗓 Until {fmtDT(f.endDate, f.endTime)}
                        </span>
                      )}
                    </div>
                  )}
                  <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border)', fontSize: 11.5, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 5, height: 5, borderRadius: '50%', background: activeSev.border, display: 'inline-block' }} />
                    Posted by {viewerName}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="muted small" style={{ marginTop: 10, padding: '0 4px', textAlign: 'center' }}>
            This is how it appears on the user's dashboard
          </div>
        </div>
      </div>
    </form>
  );
}
