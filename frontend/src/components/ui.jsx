import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import Select from './Select.jsx';

export const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
export const STATUSES = ['Open', 'In Progress', 'Pending Approval', 'Rejected', 'Closed'];
export const catLabel = (c) => c;

/* The API returns UTC. SQLite omits the "Z", so add it when no timezone is present. */
export function parseDate(s) {
  if (!s) return null;
  return /([zZ]|[+-]\d\d:?\d\d)$/.test(s) ? new Date(s) : new Date(`${s}Z`);
}
export const fmtDateTime = (s) =>
  s ? parseDate(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '-';
/** Format a number with Indian comma grouping (1,00,000). Returns '' for empty/null. */
export const fmtCurrency = (v) => {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return isNaN(n) ? String(v) : n.toLocaleString('en-IN');
};

/**
 * Currency input — formats live as you type (1,00,000) using Indian grouping.
 * Accepts and emits plain numeric strings, cursor position is corrected after each keystroke.
 */
export function CurrencyInput({ value, onChange, placeholder, className, style, required, disabled }) {
  const ref = useRef(null);

  const toFormatted = (raw) => {
    if (raw === '' || raw == null) return '';
    const str = String(raw).replace(/,/g, '');
    const dotIdx = str.indexOf('.');
    const intStr = dotIdx !== -1 ? str.slice(0, dotIdx) : str;
    const decStr = dotIdx !== -1 ? str.slice(dotIdx) : '';
    if (intStr === '' || isNaN(Number(intStr))) return str;
    return Number(intStr).toLocaleString('en-IN') + decStr;
  };

  const formatted = toFormatted(String(value ?? '').replace(/,/g, ''));

  const handleChange = (e) => {
    const input = e.target;
    const cursorPos = input.selectionStart;
    const oldVal = input.value;
    const commasBefore = (oldVal.slice(0, cursorPos).match(/,/g) || []).length;
    const raw = oldVal.replace(/[^0-9.]/g, '');
    onChange({ target: { value: raw } });
    // Fix cursor after React re-renders the formatted value
    requestAnimationFrame(() => {
      if (!ref.current) return;
      const newFmt = toFormatted(raw);
      const rawCursor = cursorPos - commasBefore;
      let newCursor = newFmt.length;
      let counted = 0;
      for (let i = 0; i < newFmt.length; i++) {
        if (counted === rawCursor) { newCursor = i; break; }
        if (newFmt[i] !== ',') counted++;
      }
      ref.current.setSelectionRange(newCursor, newCursor);
    });
  };

  return (
    <input
      ref={ref}
      type="text"
      inputMode="decimal"
      value={formatted}
      placeholder={placeholder}
      className={className}
      style={style}
      required={required}
      disabled={disabled}
      onChange={handleChange}
    />
  );
}

export const fmtDay = (s) => {
  if (!s) return '-';
  // Date-only strings (YYYY-MM-DD) must NOT be parsed as UTC or the day shifts by timezone offset.
  // Datetime strings (contain T or Z) must use parseDate to handle timezone correctly.
  const d = /[TZ ]/i.test(s) ? parseDate(s) : new Date(`${s}T00:00:00`);
  return d ? d.toLocaleDateString([], { dateStyle: 'medium' }) : '-';
};
export const hhmm = (t) => (t || '').slice(0, 5);

export const fmtAge = (s) => {
  if (!s) return null;
  const from = /[TZ ]/i.test(s) ? parseDate(s) : new Date(`${s}T00:00:00`);
  if (!from || isNaN(from)) return null;
  const now = new Date();
  let yrs = now.getFullYear() - from.getFullYear();
  let mos = now.getMonth() - from.getMonth();
  let days = now.getDate() - from.getDate();
  if (days < 0) { mos--; days += new Date(now.getFullYear(), now.getMonth(), 0).getDate(); }
  if (mos < 0) { yrs--; mos += 12; }
  if (yrs < 0) return null;
  const parts = [];
  if (yrs > 0) parts.push(`${yrs} yr${yrs !== 1 ? 's' : ''}`);
  if (mos > 0) parts.push(`${mos} mo${mos !== 1 ? 's' : ''}`);
  if (days > 0 || parts.length === 0) parts.push(`${days} day${days !== 1 ? 's' : ''}`);
  return parts.join(' ');
};

const slug = (s) => String(s).toLowerCase().replace(/\s+/g, '-');

export const StatusBadge = ({ status }) => <span className={`badge st-${slug(status)}`}>{status}</span>;
export const PriorityBadge = ({ priority }) => <span className={`badge pr-${slug(priority)}`}>{priority}</span>;
export const Badge = ({ kind, children }) => <span className={`badge ${kind}`}>{children}</span>;

/** Jira-style: how many days a ticket's target (due) date has slipped by. 0 when not overdue, not closed yet. */
export function overdueDays(t) {
  if (!t.target_date || t.status === 'Closed') return 0;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${t.target_date}T00:00:00`);
  return Math.round((today - target) / 86400000);
}
export const OverdueBadge = ({ ticket }) => {
  const days = overdueDays(ticket);
  if (days <= 0) return null;
  return (
    <span className="badge bk-cancelled" title={`Target date was ${fmtDay(ticket.target_date)}`}>
      {days} day{days === 1 ? '' : 's'} overdue
    </span>
  );
};

export const Loading = () => <div className="muted pad">Loading…</div>;
export const ErrorBox = ({ error, id }) => (error ? <div className="alert error" role="alert" id={id}>{error}</div> : null);

/** Styled auto-generated code badge shown in page headers on create forms. */
export function AutoCodeBadge({ label, code }) {
  if (!code) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
      <span className="muted small">{label}</span>
      <span style={{
        background: 'var(--primary,#3a609c)', color: '#fff',
        fontWeight: 700, fontSize: '1.05rem', letterSpacing: 1,
        padding: '3px 14px', borderRadius: 8, fontFamily: 'monospace',
        boxShadow: '0 1px 4px rgba(58,96,156,.25)',
      }}>{code}</span>
    </div>
  );
}
export const Success = ({ message }) => (message ? <div className="alert success">{message}</div> : null);

/** Breadcrumb trail for form/detail pages - e.g. <Breadcrumb trail={[['IT Assets', '/admin/assets'], ['Add Asset']]} />. */
export function Breadcrumb({ trail }) {
  return (
    <div className="muted small" style={{ marginBottom: 6 }}>
      {trail.map(([label, to], i) => (
        <span key={i}>
          {i > 0 && ' / '}
          {to ? <Link to={to}>{label}</Link> : label}
        </span>
      ))}
    </div>
  );
}

/**
 * A toast that survives a redirect: a page calls navigate(path, { state: { toast: 'Saved' } }) after an
 * action, and the page it lands on renders <Toast /> once to show it, then clears the nav state so a
 * refresh or going back doesn't bring it back.
 */
export function Toast() {
  const location = useLocation();
  const navigate = useNavigate();
  const [text, setText] = useState(location.state?.toast || '');

  // Shows the toast and clears it from nav state (so a refresh/back doesn't bring it back). This itself
  // is a navigation, which changes location.key and would re-run this same effect - so the auto-hide
  // timer below must NOT live in this effect, or that re-run's cleanup cancels it before it ever fires.
  useEffect(() => {
    const t = location.state?.toast;
    if (!t) return;
    setText(t);
    navigate(location.pathname + location.search, { replace: true, state: { ...location.state, toast: undefined } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  // Keyed off `text`, not location.key, so clearing the nav state above never cancels this timer.
  useEffect(() => {
    if (!text) return undefined;
    const timer = setTimeout(() => setText(''), 3500);
    return () => clearTimeout(timer);
  }, [text]);

  if (!text) return null;
  return (
    <div className="alert success" style={{ position: 'fixed', top: 16, right: 16, zIndex: 1000, boxShadow: '0 8px 24px rgba(0,0,0,.15)' }}>
      {text}
    </div>
  );
}

/** Small data-fetching hook: { data, error, loading, reload }
 *  Race-condition safe — if deps change while a request is in-flight, the stale
 *  response is silently dropped and only the latest result updates state. */
export function useFetch(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reqId = useRef(0);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const id = ++reqId.current;          // stamp this request
    setLoading(true);
    try {
      const result = await fn();
      if (id !== reqId.current) return;  // a newer request already fired — discard
      setData(result);
      setError('');
    } catch (e) {
      if (id !== reqId.current) return;
      setError(e.message);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, deps);

  useEffect(() => {
    reload();
  }, [reload]);

  return { data, error, loading, reload };
}

/** Delays updating a value until it stops changing for `delay` ms.
 *  Use for search inputs to avoid firing an API on every keystroke. */
export function useDebounce(value, delay = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

/** Category names managed by the admin. includeDisabled: also the disabled ones (for filters on old tickets). */
export function useCategories(includeDisabled = false) {
  const { data, error, loading } = useFetch(
    () => api('/api/categories' + (includeDisabled ? '?include_inactive=true' : '')),
    [includeDisabled]
  );
  return { names: (data || []).map((c) => c.name), items: data || [], error, loading };
}

/** Department names the admin has enabled (public: the sign-up form uses it too). */
export function useDepartments() {
  const { data, error, loading } = useFetch(() => api('/api/departments'), []);
  return { names: (data || []).map((d) => d.name), error, loading };
}

/** Department drop-down. `current` is kept in the list even if it was disabled later, so editing does not lose it. */
export function DepartmentSelect({ value, onChange, current, id, required = true }) {
  const { names, loading } = useDepartments();
  const list = current && !names.some((n) => n.toLowerCase() === current.toLowerCase()) ? [current, ...names] : names;
  return (
    <Select id={id} value={value} onChange={onChange} required={required} disabled={loading && names.length === 0}>
      <option value="">{loading ? 'Loading…' : 'Select your department'}</option>
      {list.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </Select>
  );
}

// The choices for the "Rows per page" box every table's pagination now offers.
export const PAGE_SIZE_CHOICES = [10, 25, 50, 75, 100];

/**
 * `onLimitChange`, when passed, adds a "Rows per page" box (25/50/75/100) next to the existing
 * Previous/Next controls. That box (and the "Showing…" text) stays visible even once the chosen page size
 * covers every row - only Previous/Next hide then - so picking a bigger page size never makes the control
 * disappear with no way to pick a smaller one again. Omit `onLimitChange` and this renders exactly as it
 * always has, for any caller not yet updated: hidden entirely once everything fits on one page.
 */
export function Pagination({ total, limit, offset, onChange, onLimitChange }) {
  if (total === 0) return null;
  if (total <= limit && !onLimitChange) return null;
  const needsPaging = total > limit;
  return (
    <div className="pagination">
      <span className="muted small">
        Showing {offset + 1}–{Math.min(total, offset + limit)} of {total}
      </span>
      {onLimitChange && (
        <label className="row small muted pagination-limit" style={{ gap: 6, fontWeight: 'normal' }}>
          Rows per page
          <Select
            value={limit}
            onChange={(e) => onLimitChange(Number(e.target.value))}
            style={{ width: 84, minWidth: 84 }}
          >
            {PAGE_SIZE_CHOICES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </label>
      )}
      {needsPaging && (
        <>
          <button className="secondary sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>
            Previous
          </button>
          <button className="secondary sm" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>
            Next
          </button>
        </>
      )}
    </div>
  );
}

/** Admin switches (see Settings). hall_management ON = hall bookings wait for approval; OFF = confirmed instantly. */
export function useSettings() {
  const { data, reload } = useFetch(() => api('/api/settings'), []);
  useEffect(() => {
    window.addEventListener('settings-changed', reload);
    return () => window.removeEventListener('settings-changed', reload);
  }, [reload]);
  return { settings: data, hallManagement: data ? data.hall_management : false, loaded: !!data, reload, logoUrl: data?.logo_url ?? null };
}

/** Triggers a browser download for an already-fetched blob (e.g. a template file or an export). */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Generic "upload a filled-in template" modal, shared by the Asset/Vendor/AMC/employee bulk-import
 * features. `endpoint` is the bulk-import POST route; `itemLabel` names what each row creates (e.g.
 * "asset", "vendor", "AMC contract") for the result message.
 */
export function ImportModal({ title, description, endpoint, itemLabel, onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // {created, failed:[...]}
  const fileRef = useRef(null);

  const run = async (e) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const r = await api(endpoint, { method: 'POST', form });
      setResult(r);
      if (r.failed.length === 0) {
        onDone(`${r.created} ${itemLabel}${r.created === 1 ? '' : 's'} created.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={run}>
        <h2>{title}</h2>
        <div className="muted small" style={{ marginBottom: 12 }}>
          {description}
        </div>
        <ErrorBox error={error} />
        <div className="field">
          <label>File</label>
          <input ref={fileRef} type="file" accept=".xlsx,.csv" onChange={(e) => setFile(e.target.files[0] || null)} />
        </div>
        {result && (
          <div style={{ marginBottom: 12 }}>
            <div className="alert success">
              {result.created} {itemLabel}
              {result.created === 1 ? '' : 's'} created.
            </div>
            {result.failed.length > 0 && (
              <div className="alert error">
                {result.failed.length} row(s) could not be imported:
                <ul style={{ marginTop: 6, marginBottom: 0 }}>
                  {result.failed.map((f, i) => (
                    <li key={i}>
                      Row {f.row} ({f.name}): {f.error}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="secondary" onClick={onClose}>
            {result ? 'Close' : 'Cancel'}
          </button>
          {!result || result.failed.length > 0 ? (
            <button disabled={busy || !file}>{busy ? 'Importing…' : 'Import'}</button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

// Copies text. The modern clipboard API only exists on https pages; the portal is often opened over plain http inside the
// company network, so the classic copy command (works on http during a click) is tried first, then the modern one.
export async function copyText(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (ok) return true;
  } catch {
    /* try the modern way */
  }
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* blocked */
  }
  return false;
}
