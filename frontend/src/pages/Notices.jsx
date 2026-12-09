import { useState } from 'react';
import { api } from '../api.js';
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
          {active.map((n) => <NoticeRow key={n.id} n={n} onResolve={() => resolve(n.id)} onDelete={() => del(n.id)} />)}
        </div>
      )}

      {resolved.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>✅ Resolved</h2><span className="muted small">Last 10</span></div>
          {resolved.slice(0, 10).map((n) => <NoticeRow key={n.id} n={n} onDelete={() => del(n.id)} />)}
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

/* ── notice row ────────────────────────────────────────────────── */
function NoticeRow({ n, onResolve, onDelete }) {
  const s = sev(n.severity || 'warning');
  return (
    <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', gap: 14, alignItems: 'flex-start' }}>
      <span style={{ fontSize: 20, flexShrink: 0 }}>{s.icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 3 }}>
          <span style={{ fontWeight: 700 }}>{n.title}</span>
          <span style={{ fontSize: 11, fontWeight: 600, background: s.chipBorder, color: s.text, borderRadius: 4, padding: '1px 7px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{s.label}</span>
        </div>
        <div className="muted small" style={{ marginBottom: 6, whiteSpace: 'pre-wrap' }}>{n.message}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
          {n.eta && (
            <span style={{ fontSize: 12, background: s.chip, border: `1px solid ${s.chipBorder}`, borderRadius: 5, padding: '2px 8px', color: s.text, fontWeight: 500 }}>
              ⏱ {n.eta}
            </span>
          )}
          {(n.start_date || n.end_date) && (
            <span style={{ fontSize: 12, background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 5, padding: '2px 8px', color: 'var(--muted)', fontWeight: 500 }}>
              🗓 {fmtDate(n.start_date) || 'Now'} → {fmtDate(n.end_date) || 'Manual resolve'}
            </span>
          )}
        </div>
        <div className="muted small">
          Posted by {n.created_by_name || 'IT Support'} · {fmtDateTime(n.created_at)}
          {n.resolved_at && ` · Resolved ${fmtDateTime(n.resolved_at)} by ${n.resolved_by_name || '—'}`}
        </div>
      </div>
      <div className="row" style={{ flexShrink: 0, gap: 6 }}>
        {n.is_active && onResolve && <button className="secondary sm" onClick={onResolve}>Mark Resolved</button>}
        <button className="secondary sm danger" onClick={onDelete}>Delete</button>
      </div>
    </div>
  );
}

/* ── post form ─────────────────────────────────────────────────── */
function PostForm({ onDone }) {
  const now = new Date();
  const empty = {
    title: '', message: '', eta: '', severity: 'warning',
    startDate: localDateStr(now), startTime: localTimeStr(now),
    endDate: '', endTime: '18:00',
  };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 16, marginTop: 16, alignItems: 'start' }}>

        {/* ── LEFT: form fields ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>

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
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>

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
          <div style={{ border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden', background: 'var(--bg)' }}>
            {/* fake hero bar */}
            <div style={{ height: 60, background: 'linear-gradient(135deg, #1e3a5f 0%, #2e5d9e 100%)', display: 'flex', alignItems: 'center', padding: '0 16px', gap: 10 }}>
              <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(255,255,255,0.2)' }} />
              <div>
                <div style={{ height: 10, width: 120, background: 'rgba(255,255,255,0.7)', borderRadius: 4 }} />
                <div style={{ height: 8, width: 80, background: 'rgba(255,255,255,0.4)', borderRadius: 4, marginTop: 5 }} />
              </div>
            </div>

            {/* notice preview */}
            <div style={{ padding: 12 }}>
              <div style={{
                background: `linear-gradient(135deg, ${activeSev.bg} 0%, ${activeSev.bg} 100%)`,
                border: `1.5px solid ${activeSev.border}`,
                borderLeft: `5px solid ${activeSev.border}`,
                borderRadius: 10, padding: '12px 14px',
                display: 'flex', gap: 10, alignItems: 'flex-start',
              }}>
                <span style={{ fontSize: 18, flexShrink: 0 }}>{activeSev.icon}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: activeSev.text, marginBottom: 3 }}>
                    {f.title || 'Notice Title'}
                  </div>
                  <div style={{ color: activeSev.text, fontSize: 12, opacity: 0.85, lineHeight: 1.4 }}>
                    {f.message || 'Your message will appear here...'}
                  </div>
                  {(f.eta || f.endDate) && (
                    <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {f.eta && (
                        <span style={{ fontSize: 11, background: activeSev.chip, border: `1px solid ${activeSev.chipBorder}`, borderRadius: 5, padding: '2px 8px', color: activeSev.text, fontWeight: 600 }}>
                          ⏱ {f.eta}
                        </span>
                      )}
                      {f.endDate && (
                        <span style={{ fontSize: 11, background: 'rgba(255,255,255,0.6)', border: `1px solid ${activeSev.border}`, borderRadius: 5, padding: '2px 8px', color: activeSev.text, fontWeight: 500 }}>
                          🗓 Until {fmtDT(f.endDate, f.endTime)}
                        </span>
                      )}
                    </div>
                  )}
                  <div style={{ marginTop: 6, fontSize: 11, color: activeSev.text, opacity: 0.6 }}>
                    Posted by IT Support
                  </div>
                </div>
              </div>

              {/* fake content skeleton */}
              <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                {[1,2,3].map((i) => (
                  <div key={i} style={{ flex: 1, height: 48, background: 'var(--surface2)', borderRadius: 8 }} />
                ))}
              </div>
            </div>
          </div>

          <div className="muted small" style={{ marginTop: 8, padding: '0 4px', textAlign: 'center' }}>
            This is how it appears on the user's dashboard
          </div>
        </div>
      </div>
    </form>
  );
}
