import { useEffect, useState } from 'react';
import { api, qs } from '../api.js';
import { ErrorBox, PRIORITIES, STATUSES, catLabel, useCategories } from './ui.jsx';

/**
 * Modal for downloading a department complaints report (PDF or CSV).
 * Props:
 *   open        – boolean
 *   onClose     – () => void
 *   isAdmin     – boolean; shows department dropdown when true
 */
export default function ReportModal({ open, onClose, isAdmin = false }) {
  const { names: categories } = useCategories(true);
  const [depts, setDepts] = useState([]);

  const [f, setF] = useState({
    date_from: '',
    date_to: '',
    status: '',
    priority: '',
    category: '',
    dept: '',
    include_description: false,
    include_solution: true,
    include_comments: false,
  });
  const [fmt, setFmt] = useState('pdf');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (open && isAdmin) {
      api('/api/tickets/report/departments').then(setDepts).catch(() => {});
    }
  }, [open, isAdmin]);

  if (!open) return null;

  const set = (k) => (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setF((prev) => ({ ...prev, [k]: val }));
  };

  const download = async (chosenFmt) => {
    setBusy(true);
    setErr('');
    try {
      const params = { fmt: chosenFmt };
      Object.entries(f).forEach(([k, v]) => {
        if (v !== '' && v !== null && v !== undefined) params[k] = v;
      });
      const blob = await api('/api/tickets/report' + qs(params), { blob: true });
      const url = URL.createObjectURL(blob);
      if (chosenFmt === 'pdf') {
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 15000);
      } else {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        URL.revokeObjectURL(url);
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = 'complaints-report.xlsx';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
      onClose();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 520 }}>
        <h2 style={{ marginTop: 0, marginBottom: 4 }}>Download Complaints Report</h2>
        <p className="muted small" style={{ marginTop: 0, marginBottom: 16 }}>
          Leave date fields empty to include all tickets ever raised.
        </p>

        {/* Date range */}
        <div className="grid2" style={{ gap: 10 }}>
          <div className="field">
            <label>From date <span className="muted small">(optional)</span></label>
            <input type="date" value={f.date_from} onChange={set('date_from')} />
          </div>
          <div className="field">
            <label>To date <span className="muted small">(optional)</span></label>
            <input type="date" value={f.date_to} onChange={set('date_to')} />
          </div>
        </div>

        {/* Filters */}
        <div className="grid2" style={{ gap: 10, marginTop: 10 }}>
          <div className="field">
            <label>Status</label>
            <select value={f.status} onChange={set('status')}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Priority</label>
            <select value={f.priority} onChange={set('priority')}>
              <option value="">All priorities</option>
              {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </div>
        </div>

        <div className="field" style={{ marginTop: 10 }}>
          <label>Category</label>
          <select value={f.category} onChange={set('category')}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
          </select>
        </div>

        {/* Department — dropdown for admin, hidden for HOD (backend scopes automatically) */}
        {isAdmin && (
          <div className="field" style={{ marginTop: 10 }}>
            <label>Department <span className="muted small">(leave blank for all departments)</span></label>
            <select value={f.dept} onChange={set('dept')}>
              <option value="">All departments</option>
              {depts.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        )}

        {/* Format selector */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
          {[
            { value: 'pdf', icon: '📄', title: 'PDF Report', desc: 'Formatted document, opens in browser' },
            { value: 'xlsx', icon: '📊', title: 'Excel Spreadsheet', desc: 'Ticket, Category, Priority, Status, Raised by, Assigned to, Created, Closed, Duration — formatted with colors' },
          ].map(({ value, icon, title, desc }) => (
            <label
              key={value}
              style={{
                display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 14px',
                border: `2px solid ${fmt === value ? 'var(--primary)' : 'var(--border)'}`,
                borderRadius: 8, cursor: 'pointer',
                background: fmt === value ? 'var(--primary-tint, #eff6ff)' : 'var(--surface)',
                transition: 'border-color .15s',
              }}
            >
              <input type="radio" name="fmt" value={value} checked={fmt === value} onChange={() => setFmt(value)} style={{ display: 'none' }} />
              <span style={{ fontSize: 20 }}>{icon}</span>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{title}</span>
              <span className="muted small">{desc}</span>
            </label>
          ))}
        </div>

        {/* PDF-only options */}
        {fmt === 'pdf' && (
          <fieldset style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '10px 14px', marginTop: 12 }}>
            <legend style={{ fontWeight: 600, fontSize: 13, padding: '0 4px', color: 'var(--text)' }}>
              Include in PDF
            </legend>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
              <label className="row" style={{ gap: 8, fontWeight: 400, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={f.include_description || f.include_solution || f.include_comments}
                  disabled={f.include_solution || f.include_comments}
                  onChange={set('include_description')}
                />
                <div>
                  <span style={{ fontWeight: 500 }}>Problem Description</span>
                  <span className="muted small" style={{ marginLeft: 6 }}>
                    {f.include_solution || f.include_comments ? 'always included with Solution / Comments' : 'full text of what was reported'}
                  </span>
                </div>
              </label>
              <label className="row" style={{ gap: 8, fontWeight: 400, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={f.include_solution || f.include_comments}
                  disabled={f.include_comments}
                  onChange={set('include_solution')}
                />
                <div>
                  <span style={{ fontWeight: 500 }}>Solution / Resolution</span>
                  <span className="muted small" style={{ marginLeft: 6 }}>
                    {f.include_comments ? 'always included with Comments' : 'includes Problem Description automatically'}
                  </span>
                </div>
              </label>
              <label className="row" style={{ gap: 8, fontWeight: 400, cursor: 'pointer' }}>
                <input type="checkbox" checked={f.include_comments} onChange={set('include_comments')} />
                <div>
                  <span style={{ fontWeight: 500 }}>Comments &amp; Discussion</span>
                  <span className="muted small" style={{ marginLeft: 6 }}>includes Description + Solution</span>
                </div>
              </label>
            </div>
          </fieldset>
        )}

        <ErrorBox error={err} />

        <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button onClick={() => download(fmt)} disabled={busy}>
            {busy ? 'Generating…' : fmt === 'xlsx' ? '⬇ Download Excel' : '⬇ Download PDF'}
          </button>
        </div>
      </div>
    </div>
  );
}
