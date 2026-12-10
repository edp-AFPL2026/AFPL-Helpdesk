import { useFetch } from './ui.jsx';
import { api } from '../api.js';

const SEVERITY = {
  warning:  { icon: '⚠️',  label: 'Warning',  border: '#f59e0b', text: '#92400e', chip: '#fef9c3', chipBorder: '#fde047', chipText: '#713f12' },
  critical: { icon: '🚨',  label: 'Critical', border: '#f43f5e', text: '#881337', chip: '#ffe4e6', chipBorder: '#fda4af', chipText: '#9f1239' },
  info:     { icon: 'ℹ️',  label: 'Info',     border: '#3b82f6', text: '#1e3a8a', chip: '#dbeafe', chipBorder: '#93c5fd', chipText: '#1d4ed8' },
  success:  { icon: '✅',  label: 'Resolved', border: '#22c55e', text: '#14532d', chip: '#dcfce7', chipBorder: '#86efac', chipText: '#15803d' },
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
            background: 'var(--surface, #fff)',
            border: `1px solid ${sv.chipBorder}`,
            borderLeft: `4px solid ${sv.border}`,
            borderRadius: 12,
            padding: '14px 16px',
            display: 'flex', gap: 12, alignItems: 'flex-start',
            boxShadow: '0 1px 3px rgba(15,23,42,0.06), 0 1px 2px rgba(15,23,42,0.04)',
          }}>
            <span style={{
              fontSize: 19, lineHeight: 1, flexShrink: 0, width: 36, height: 36, borderRadius: '50%',
              background: sv.chip, display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: `1px solid ${sv.chipBorder}`,
            }}>{sv.icon}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 700, fontSize: 15, color: 'var(--text, #1e293b)' }}>{n.title}</span>
                <span style={{
                  fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em',
                  background: sv.chip, color: sv.chipText, border: `1px solid ${sv.chipBorder}`,
                  borderRadius: 5, padding: '2px 7px',
                }}>{sv.label}</span>
              </div>
              <div style={{ color: 'var(--muted-dark, #475569)', fontSize: 14, lineHeight: 1.55 }}>{n.message}</div>
              {(n.eta || n.end_date) && (
                <div style={{ marginTop: 9, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {n.eta && (
                    <span style={{ fontSize: 12.5, background: sv.chip, border: `1px solid ${sv.chipBorder}`, borderRadius: 20, padding: '3px 11px', color: sv.chipText, fontWeight: 600 }}>
                      ⏱ Estimated resolution: {n.eta}
                    </span>
                  )}
                  {n.end_date && (
                    <span style={{ fontSize: 12.5, background: 'var(--surface2, #f1f5f9)', border: '1px solid var(--border)', borderRadius: 20, padding: '3px 11px', color: 'var(--muted-dark, #475569)', fontWeight: 500 }}>
                      🗓 Until: {fmtDT(n.end_date)}
                    </span>
                  )}
                </div>
              )}
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border)', fontSize: 12.5, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 5, height: 5, borderRadius: '50%', background: sv.border, display: 'inline-block' }} />
                Posted by {n.created_by_name || 'IT Support'}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
