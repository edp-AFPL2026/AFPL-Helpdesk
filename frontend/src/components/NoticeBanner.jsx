import { useFetch } from './ui.jsx';
import { api } from '../api.js';

const SEVERITY = {
  warning:  { icon: '⚠️',  bg: 'linear-gradient(135deg,#fff7ed,#fef3c7)', border: '#f59e0b', text: '#92400e', chip: '#fef9c3', chipBorder: '#fde047', chipText: '#713f12' },
  critical: { icon: '🚨',  bg: 'linear-gradient(135deg,#fff1f2,#ffe4e6)', border: '#f43f5e', text: '#881337', chip: '#ffe4e6', chipBorder: '#fda4af', chipText: '#9f1239' },
  info:     { icon: 'ℹ️',  bg: 'linear-gradient(135deg,#eff6ff,#dbeafe)', border: '#3b82f6', text: '#1e3a8a', chip: '#dbeafe', chipBorder: '#93c5fd', chipText: '#1d4ed8' },
  success:  { icon: '✅',  bg: 'linear-gradient(135deg,#f0fdf4,#dcfce7)', border: '#22c55e', text: '#14532d', chip: '#dcfce7', chipBorder: '#86efac', chipText: '#15803d' },
};
const s = (v) => SEVERITY[v] || SEVERITY.warning;

function fmtDT(iso) {
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export default function NoticeBanner() {
  const { data } = useFetch(() => api('/api/notices/active'), []);
  const notices = data || [];
  if (notices.length === 0) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
      {notices.map((n) => {
        const sv = s(n.severity || 'warning');
        return (
          <div key={n.id} style={{
            background: sv.bg,
            border: `1.5px solid ${sv.border}`,
            borderLeft: `5px solid ${sv.border}`,
            borderRadius: 10,
            padding: '14px 18px',
            display: 'flex', gap: 14, alignItems: 'flex-start',
          }}>
            <span style={{ fontSize: 22, lineHeight: 1, flexShrink: 0 }}>{sv.icon}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 15, color: sv.text, marginBottom: 4 }}>{n.title}</div>
              <div style={{ color: sv.text, fontSize: 14, lineHeight: 1.5, opacity: 0.9 }}>{n.message}</div>
              <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {n.eta && (
                  <span style={{ fontSize: 13, background: sv.chip, border: `1px solid ${sv.chipBorder}`, borderRadius: 6, padding: '2px 10px', color: sv.chipText, fontWeight: 600 }}>
                    ⏱ Estimated resolution: {n.eta}
                  </span>
                )}
                {n.end_date && (
                  <span style={{ fontSize: 13, background: 'rgba(255,255,255,0.6)', border: `1px solid ${sv.border}`, borderRadius: 6, padding: '2px 10px', color: sv.text, fontWeight: 500 }}>
                    🗓 Until: {fmtDT(n.end_date)}
                  </span>
                )}
              </div>
              <div style={{ marginTop: 6, fontSize: 12, color: sv.text, opacity: 0.6 }}>
                Posted by {n.created_by_name || 'IT Support'}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
