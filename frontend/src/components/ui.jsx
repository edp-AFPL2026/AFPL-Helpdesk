import { useCallback, useEffect, useState } from 'react';

export const CATEGORIES = ['Software', 'Network', 'Hardware', 'Access', 'Travel Booking'];
export const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
export const STATUSES = ['Open', 'In Progress', 'Closed'];
export const catLabel = (c) => (c === 'Access' ? 'Access / Accounts' : c);

/* The API returns UTC. SQLite omits the "Z", so add it when no timezone is present. */
export function parseDate(s) {
  if (!s) return null;
  return /([zZ]|[+-]\d\d:?\d\d)$/.test(s) ? new Date(s) : new Date(`${s}Z`);
}
export const fmtDateTime = (s) =>
  s ? parseDate(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '-';
export const fmtDay = (s) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString([], { dateStyle: 'medium' }) : '-');
export const hhmm = (t) => (t || '').slice(0, 5);

const slug = (s) => String(s).toLowerCase().replace(/\s+/g, '-');

export const StatusBadge = ({ status }) => <span className={`badge st-${slug(status)}`}>{status}</span>;
export const PriorityBadge = ({ priority }) => <span className={`badge pr-${slug(priority)}`}>{priority}</span>;
export const Badge = ({ kind, children }) => <span className={`badge ${kind}`}>{children}</span>;

export const Loading = () => <div className="muted pad">Loading…</div>;
export const ErrorBox = ({ error }) => (error ? <div className="alert error">{error}</div> : null);
export const Success = ({ message }) => (message ? <div className="alert success">{message}</div> : null);

/** Small data-fetching hook: { data, error, loading, reload } */
export function useFetch(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fn());
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, deps);

  useEffect(() => {
    reload();
  }, [reload]);

  return { data, error, loading, reload };
}

export function Pagination({ total, limit, offset, onChange }) {
  if (total <= limit) return null;
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.ceil(total / limit);
  return (
    <div className="pagination">
      <span className="muted small">
        Page {page} of {pages} ({total} total)
      </span>
      <button className="secondary sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>
        Previous
      </button>
      <button className="secondary sm" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>
        Next
      </button>
    </div>
  );
}
