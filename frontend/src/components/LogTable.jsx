import { useState } from 'react';
import { api } from '../api.js';
import { ErrorBox, Success, useFetch } from './ui.jsx';
import Select from './Select.jsx';

/**
 * The shared shape behind every log page (Audit log, Service log, and any future one): a searchable,
 * filterable table with bulk-select, pagination, and a "Clean up" menu (delete selected / older than N days /
 * everything, the last one guarded by typing a confirmation word). Audit log and Service log are both built
 * from this - only the endpoint, columns and filter options differ.
 *
 * Props:
 *  - endpoint: GET list endpoint, returns { total, items, [filterOptionsKey]: [...] }
 *  - deleteEndpoint: POST endpoint taking { ids } | { older_than_days } | { everything }
 *  - noun: ['entry', 'entries'] for messages
 *  - searchPlaceholder: string
 *  - filters: array of { param, allLabel, optionsKey, options? } - each becomes a <Select>; if `options` is
 *    given it's used directly (static), otherwise read from list.data[optionsKey] (dynamic, like actions/sources)
 *  - columns: array of { key, label, className?, render(row) }
 *  - deleteNote: extra line of context shown in the confirm dialog (e.g. "The deletion itself is recorded…")
 */
export default function LogTable({ endpoint, deleteEndpoint, noun = ['entry', 'entries'], searchPlaceholder, filters = [], columns, deleteNote }) {
  const [q, setQ] = useState('');
  const [filterVals, setFilterVals] = useState({});
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(15);
  const [sel, setSel] = useState([]);
  const [days, setDays] = useState(90);
  const [msg, setMsg] = useState({ ok: '', error: '' });
  const [busy, setBusy] = useState(false);

  const parts = [`limit=${size}`, `offset=${page * size}`];
  if (q) parts.push(`q=${encodeURIComponent(q)}`);
  for (const f of filters) if (filterVals[f.param]) parts.push(`${f.param}=${encodeURIComponent(filterVals[f.param])}`);
  const qs = parts.join('&');
  const list = useFetch(() => api(`${endpoint}?${qs}`), [endpoint, q, JSON.stringify(filterVals), page, size]);
  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / size));
  const allOn = items.length > 0 && items.every((r) => sel.includes(r.id));
  const resetPage = () => {
    setPage(0);
    setSel([]);
  };

  // one confirmation dialog for every delete: { title, kind, body, word? }
  const [ask, setAsk] = useState(null);
  const [typed, setTyped] = useState('');
  const [menu, setMenu] = useState(false);
  const open = (cfg) => {
    setTyped('');
    setMenu(false);
    setAsk(cfg);
  };

  const confirmDelete = async () => {
    const cfg = ask;
    setBusy(true);
    setMsg({ ok: '', error: '' });
    try {
      const r = await api(deleteEndpoint, { method: 'POST', json: cfg.body });
      setMsg({ ok: `${r.removed} log ${noun[r.removed === 1 ? 0 : 1]} deleted.`, error: '' });
      resetPage();
      setAsk(null);
      list.reload();
    } catch (e) {
      setMsg({ ok: '', error: e.message });
      setAsk(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <ErrorBox error={msg.error || list.error} />
      <Success message={msg.ok} />

      <div className="tb">
        <input
          type="search"
          className="search"
          placeholder={searchPlaceholder}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            resetPage();
          }}
        />
        {filters.map((f) => (
          <Select
            key={f.param}
            value={filterVals[f.param] || ''}
            onChange={(e) => {
              setFilterVals({ ...filterVals, [f.param]: e.target.value });
              resetPage();
            }}
          >
            <option value="">{f.allLabel}</option>
            {(f.options || list.data?.[f.optionsKey] || []).map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </Select>
        ))}
        <span className="grow" />
        <span className="muted small">
          {total} {noun[total === 1 ? 0 : 1]}
        </span>
        <div className="menu-wrap">
          <button className="secondary sm" onClick={() => setMenu(!menu)} aria-haspopup="menu" aria-expanded={menu}>
            Clean up ▾
          </button>
          {menu && (
            <div className="menu" role="menu" onMouseLeave={() => setMenu(false)}>
              <button role="menuitem" onClick={() => open({ title: 'Delete old entries', kind: 'days', body: null })}>
                Delete entries older than…
              </button>
              <hr />
              <button
                role="menuitem"
                className="dangerous"
                disabled={!total}
                onClick={() => open({ title: 'Delete the entire log', kind: 'all', body: { everything: true }, word: 'DELETE' })}
              >
                Delete the entire log…
              </button>
            </div>
          )}
        </div>
      </div>

      {sel.length > 0 && (
        <div className="bulkbar">
          <b>{sel.length} selected</b>
          <button className="linkbtn" onClick={() => setSel([])}>
            Clear
          </button>
          <span className="grow" />
          <button
            className="danger sm"
            onClick={() => open({ title: `Delete ${sel.length} selected ${noun[sel.length === 1 ? 0 : 1]}`, kind: 'sel', body: { ids: sel } })}
          >
            Delete
          </button>
        </div>
      )}

      {ask && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && setAsk(null)}>
          <div className="modal confirm" role="dialog" aria-modal="true" aria-label={ask.title}>
            <h2 style={{ marginTop: 0 }}>{ask.title}</h2>
            {ask.kind === 'days' ? (
              <p className="muted">
                Delete every entry older than{' '}
                <input type="number" min={0} max={3650} style={{ width: 80, display: 'inline-block' }} value={days} onChange={(e) => setDays(e.target.value)} /> days.
              </p>
            ) : ask.kind === 'all' ? (
              <p className="muted">This removes every entry in the log.</p>
            ) : (
              <p className="muted">The ticked entries will be removed from the log.</p>
            )}
            <p className="small">
              <b>This cannot be undone.</b> {deleteNote}
            </p>
            {ask.word && (
              <>
                <label>
                  Type <b>{ask.word}</b> to confirm
                </label>
                <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} />
              </>
            )}
            <div className="actions">
              <button className="secondary" disabled={busy} onClick={() => setAsk(null)}>
                Cancel
              </button>
              <button
                className="danger"
                disabled={busy || (ask.word && typed.trim() !== ask.word) || (ask.kind === 'days' && (days === '' || Number(days) < 0))}
                onClick={() => {
                  if (ask.kind === 'days') ask.body = { older_than_days: Number(days) };
                  confirmDelete();
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid-table">
        <table>
          <thead>
            <tr>
              <th className="chk">
                <input type="checkbox" checked={allOn} onChange={(e) => setSel(e.target.checked ? items.map((r) => r.id) : [])} aria-label="Select all on this page" />
              </th>
              <th>#</th>
              {columns.map((c) => (
                <th key={c.key}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id}>
                <td className="chk">
                  <input type="checkbox" checked={sel.includes(r.id)} onChange={(e) => setSel(e.target.checked ? [...sel, r.id] : sel.filter((x) => x !== r.id))} aria-label={`Select entry ${r.id}`} />
                </td>
                <td className="muted">{r.id}</td>
                {columns.map((c) => (
                  <td key={c.key} className={c.className}>
                    {c.render(r)}
                  </td>
                ))}
              </tr>
            ))}
            {list.data && !items.length && (
              <tr>
                <td colSpan={2 + columns.length} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                  No log entries.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="tb" style={{ marginTop: 12 }}>
        <span className="muted small">{total ? `Showing ${page * size + 1}–${Math.min(total, page * size + items.length)} of ${total}` : ''}</span>
        <span className="grow" />
        <label className="row small muted" style={{ gap: 6, fontWeight: 'normal' }}>
          Rows per page
          <Select
            value={size}
            onChange={(e) => {
              setSize(Number(e.target.value));
              resetPage();
            }}
            style={{ width: 84, minWidth: 84 }}
          >
            {[15, 25, 50, 75, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </label>
        <button
          className="secondary sm"
          disabled={page === 0}
          onClick={() => {
            setPage(page - 1);
            setSel([]);
            window.scrollTo({ top: 0 });
          }}
        >
          Previous
        </button>
        <span className="muted small">
          Page {page + 1} of {pages}
        </span>
        <button
          className="secondary sm"
          disabled={page + 1 >= pages}
          onClick={() => {
            setPage(page + 1);
            setSel([]);
            window.scrollTo({ top: 0 });
          }}
        >
          Next
        </button>
      </div>
    </div>
  );
}
