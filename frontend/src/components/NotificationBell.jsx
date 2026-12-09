import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import Icon from './icons.jsx';
import { parseDate } from './ui.jsx';

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - parseDate(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return parseDate(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
};

const SEV = {
  warning:  { icon: '⚠️', bg: '#fff7ed', border: '#f59e0b', text: '#92400e' },
  critical: { icon: '🚨', bg: '#fff1f2', border: '#f43f5e', text: '#881337' },
  info:     { icon: 'ℹ️', bg: '#eff6ff', border: '#3b82f6', text: '#1e3a8a' },
  success:  { icon: '✅', bg: '#f0fdf4', border: '#22c55e', text: '#14532d' },
};
const s = (v) => SEV[v] || SEV.warning;

export default function NotificationBell() {
  const [data, setData]       = useState({ unread: 0, items: [] });
  const [notices, setNotices] = useState([]);
  const [fresh, setFresh]     = useState(new Set());
  const [open, setOpen]       = useState(false);
  const box = useRef(null);
  const navigate = useNavigate();

  const load = useCallback(() => {
    api('/api/notifications').then(setData).catch(() => {});
    api('/api/notices/active').then(setNotices).catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 30000);
    window.addEventListener('focus', load);
    return () => { clearInterval(t); window.removeEventListener('focus', load); };
  }, [load]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    const esc  = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const toggle = async () => {
    if (open) return setOpen(false);
    setOpen(true);
    try {
      const latest = await api('/api/notifications');
      setFresh(new Set(latest.items.filter((i) => !i.read).map((i) => i.id)));
      setData(latest);
      if (latest.unread > 0) setData(await api('/api/notifications/seen', { method: 'POST' }));
    } catch {}
  };

  const go = (n) => { setOpen(false); if (n.link) navigate(n.link); };
  const dismiss = async (e, n) => {
    e.stopPropagation();
    setData((d) => ({ ...d, items: d.items.filter((i) => i.id !== n.id) }));
    api(`/api/notifications/${n.id}`, { method: 'DELETE' }).catch(() => load());
  };

  const totalBadge = data.unread + notices.length;

  return (
    <div className="bell" ref={box}>
      <button type="button" className="bell-btn" onClick={toggle}
        aria-label={`Notifications${totalBadge ? `, ${totalBadge} new` : ''}`} aria-expanded={open}>
        <Icon name="bell" size={20} />
        {totalBadge > 0 && (
          <span className="bell-badge" style={notices.length > 0 ? { background: '#f59e0b' } : {}}>
            {totalBadge > 9 ? '9+' : totalBadge}
          </span>
        )}
      </button>

      {open && (
        <div className="bell-panel" role="dialog" aria-label="Notifications">
          <div className="bell-head">
            <b>Notifications</b>
            <span className="muted small">
              {notices.length > 0 ? `${notices.length} alert${notices.length > 1 ? 's' : ''}` : fresh.size > 0 ? `${fresh.size} new` : 'All caught up'}
            </span>
          </div>

          {/* ── system notices pinned at top ── */}
          {notices.length > 0 && (
            <div style={{ borderBottom: '1px solid var(--border)' }}>
              <div style={{ padding: '6px 14px 4px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#f59e0b' }}>
                📢 System Alerts
              </div>
              {notices.map((n) => {
                const sv = s(n.severity || 'warning');
                return (
                  <div key={`notice-${n.id}`} style={{
                    padding: '10px 14px',
                    background: sv.bg,
                    borderLeft: `4px solid ${sv.border}`,
                    borderBottom: '1px solid var(--border)',
                  }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <span style={{ fontSize: 16, flexShrink: 0 }}>{sv.icon}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 13, color: sv.text }}>{n.title}</div>
                        <div style={{ fontSize: 12, color: sv.text, opacity: 0.8, marginTop: 2, lineHeight: 1.4 }}>
                          {n.message.length > 90 ? n.message.slice(0, 90) + '…' : n.message}
                        </div>
                        {n.eta && (
                          <div style={{ fontSize: 11, marginTop: 4, color: sv.text, fontWeight: 600 }}>
                            ⏱ {n.eta}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ── regular notifications ── */}
          <div className="bell-list">
            {data.items.length === 0 && notices.length === 0 && (
              <div className="bell-empty">No notifications.</div>
            )}
            {data.items.length === 0 && notices.length > 0 && (
              <div className="bell-empty" style={{ fontSize: 12 }}>No other notifications.</div>
            )}
            {data.items.map((n) => (
              <div key={n.id} className={`bell-item ${fresh.has(n.id) ? 'new' : ''} ${n.link ? 'click' : ''}`} onClick={() => go(n)}>
                <div className="bell-text">
                  <b>{n.title}</b>
                  {n.message && <span>{n.message}</span>}
                  <small>{ago(n.created_at)}</small>
                </div>
                <button type="button" className="bell-x" onClick={(e) => dismiss(e, n)} aria-label="Remove">✕</button>
              </div>
            ))}
          </div>

          <div className="bell-foot">Notifications you have seen are removed automatically the next day.</div>
        </div>
      )}
    </div>
  );
}
