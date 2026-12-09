import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBox, PAGE_SIZE_CHOICES, Success, useFetch, parseDate } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

const TABS = [
  ['review', 'Needs review'],
  ['ticket', 'Made tickets'],
  ['comment', 'Replies'],
];

// What the AI score means, in words. Thresholds match the backend (inbound.py).
function verdict(score) {
  if (score == null) return null;
  if (score >= 0.04) return { cls: 'good', text: 'Looks like an IT problem' };
  if (score >= 0.02) return { cls: 'good', text: 'Probably an IT problem' };
  if (score > -0.02) return { cls: 'unsure', text: 'Not sure' };
  return { cls: 'bad', text: 'Not an IT problem' };
}
const SCORE_HELP =
  'AI score: how much the mail reads like an IT problem. The offline model compares it with IT-problem examples ' +
  '(including your past tickets) and with non-problem mail (sales, newsletters, auto-replies). Above 0 = closer to a problem. ' +
  'From staff, 0.02 or more makes a ticket by itself; from outsiders, 0.04 or more is shown here for approval.';

// short date like a mail app: time today, "31 Oct" this year, otherwise with the year
function shortDate(s) {
  const d = parseDate(s);
  if (!d) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}
const initial = (it) => ((it.sender_name || it.sender || '?').trim()[0] || '?').toUpperCase();
const snippet = (t) => (t || '').replace(/\s+/g, ' ').trim().slice(0, 140);

export default function AdminInbox() {
  const [tab, setTab] = useState('review');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  const [sel, setSel] = useState([]);
  const [msg, setMsg] = useState({ ok: '', error: '' });
  const [busy, setBusy] = useState(false);

  // The inbox fills the screen below the title and tabs: only the mail list and the open mail scroll, the page does not.
  const box = useRef(null);
  const [height, setHeight] = useState(null);
  useLayoutEffect(() => {
    const fit = () => {
      const el = box.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      // what sits below the inbox: the page's bottom padding, the footer and (on phones) the room kept for the bottom bar
      const px = (node, prop) => (node ? parseFloat(getComputedStyle(node)[prop]) || 0 : 0);
      const main = el.closest('main');
      const col = el.closest('.main-col');
      const foot = col && col.querySelector('.footer');
      const below = px(main, 'paddingBottom') + (foot ? foot.offsetHeight + px(foot, 'marginTop') : 0) + px(col, 'paddingBottom');
      const h = Math.max(260, Math.floor(window.innerHeight - top - below - 2));
      setHeight((old) => (old === h ? old : h));
    };
    fit();
    window.addEventListener('resize', fit);
    window.addEventListener('orientationchange', fit);
    return () => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('orientationchange', fit);
    };
  });
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  const qs = `status=${tab}&limit=${pageSize}&offset=${page * pageSize}${search ? `&q=${encodeURIComponent(search)}` : ''}`;
  const list = useFetch(() => api(`/api/admin/inbox?${qs}`), [qs]);
  const status = useFetch(() => api('/api/admin/inbox/status'));
  const cats = useFetch(() => api('/api/categories'));
  const users = useFetch(() => api('/api/admin/users?status=approved&limit=500'));

  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const counts = list.data?.counts || {};
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const st = status.data;
  const people = Array.isArray(users.data) ? users.data : users.data?.items || [];
  const open = items.find((i) => i.id === openId) || null;
  const allOn = items.length > 0 && items.every((i) => sel.includes(i.id));

  // a new tab / page / search starts with nothing selected; the first mail opens on wide screens
  useEffect(() => {
    setSel([]);
  }, [tab, page, search]);
  useEffect(() => {
    if (items.length && !items.some((i) => i.id === openId) && window.innerWidth > 900) setOpenId(items[0].id);
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps
  // the search box waits until typing stops
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(q.trim());
      setPage(0);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const after = async (ok) => {
    setMsg({ ok, error: '' });
    await list.reload();
  };
  const remove = async (ids) => {
    const n = ids.length;
    const what = tab === 'review' ? 'It is deleted for good, with its pictures.' : 'Only the mail is removed; the ticket stays.';
    if (!window.confirm(`Delete ${n === 1 ? 'this mail' : `${n} mails`}? ${what}`)) return;
    setBusy(true);
    setMsg({ ok: '', error: '' });
    try {
      const r = await api('/api/admin/inbox/delete', { method: 'POST', json: { ids } });
      setSel([]);
      if (ids.includes(openId)) setOpenId(null);
      if (items.length === n && page > 0) setPage(page - 1);
      await after(`${r.deleted} mail${r.deleted === 1 ? '' : 's'} deleted`);
    } catch (e) {
      setMsg({ ok: '', error: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Email inbox</h1>
          <span className="muted hide-phone">Emails read from the helpdesk mailbox. Clear ones become tickets by themselves; the rest wait here.</span>
        </div>
      </div>
      {st && (
        <div className="muted small" style={{ marginBottom: 12 }}>
          {st.mailboxes || st.configured ? (
            <>
              Reading <b>{st.mailboxes + (st.configured ? 1 : 0)}</b> mailbox(es) — <Link to="/admin/mailboxes">manage</Link>
            </>
          ) : (
            <b>
              No mailbox yet — <Link to="/admin/mailboxes">add one</Link>
            </b>
          )}{' '}
          · Checker: {st.engine}{st.rules ? ` · rules ${st.rules}` : ' · rules: OLD VERSION, restart the backend'}
          {st.last_poll && <> · last check {parseDate(st.last_poll).toLocaleTimeString()} ({st.last_count} mails)</>}
          {st.last_error && <span style={{ color: 'var(--danger, #b00020)' }}> · last error: {st.last_error}</span>}
        </div>
      )}
      <ErrorBox error={msg.error || list.error} />
      <Success message={msg.ok} />

      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            className={tab === k ? 'active' : ''}
            onClick={() => {
              setTab(k);
              setPage(0);
              setOpenId(null);
            }}
          >
            {label} {counts[k] ? `(${counts[k]})` : ''}
          </button>
        ))}
      </div>

      <div className="mail" ref={box} style={height ? { height } : undefined}>
        {/* ---------- list ---------- */}
        <div className="mail-list">
          <div className="mail-tools">
            <input type="checkbox" checked={allOn} onChange={(e) => setSel(e.target.checked ? items.map((i) => i.id) : [])} aria-label="Select all on this page" />
            {sel.length > 0 ? (
              <>
                <span className="small">
                  <b>{sel.length}</b> selected
                </span>
                <button className="danger sm" disabled={busy} onClick={() => remove(sel)}>
                  Delete
                </button>
                <button className="secondary sm" onClick={() => setSel([])}>
                  Clear
                </button>
              </>
            ) : (
              <input className="mail-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subject or sender…" />
            )}
            <button className="secondary sm" title="Check again" onClick={() => list.reload()}>
              ↻
            </button>
          </div>

          <div className="mail-rows">
          {list.loading && !list.data && <div className="muted pad">Loading…</div>}
          {list.data && !items.length && <div className="muted pad">{search ? 'No mail matches the search.' : 'Nothing here.'}</div>}
          {items.map((it) => {
            const v = verdict(it.score);
            return (
              <div
                key={it.id}
                className={`mail-row${it.id === openId ? ' open' : ''}${sel.includes(it.id) ? ' picked' : ''}`}
                onClick={() => setOpenId(it.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && setOpenId(it.id)}
              >
                <input
                  type="checkbox"
                  checked={sel.includes(it.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setSel(e.target.checked ? [...sel, it.id] : sel.filter((x) => x !== it.id))}
                  aria-label="Select"
                />
                <div className="mail-avatar">{initial(it)}</div>
                <div className="mail-main">
                  <div className="mail-top">
                    <span className="mail-from">{it.sender_name || it.sender}</span>
                    <span className="mail-date">{shortDate(it.received_at)}</span>
                  </div>
                  <div className="mail-subject">
                    {it.subject || '(no subject)'}
                    {it.files && it.files.length > 0 && <span title={it.files.join(', ')}> 📎{it.files.length}</span>}
                  </div>
                  <div className="mail-snippet">{snippet(it.body)}</div>
                  <div className="mail-tags">
                    {it.ticket_code && <span className="pill">{it.ticket_code}</span>}
                    {v && it.status === 'review' && <span className={`pill v-${v.cls}`}>{v.text}</span>}
                  </div>
                </div>
              </div>
            );
          })}
          </div>

          {total > 0 && (
            <div className="mail-pager">
              <span className="muted small">
                {page * pageSize + 1}–{Math.min(total, page * pageSize + items.length)} of {total}
              </span>
              <label className="row small" style={{ gap: 6, fontWeight: 'normal', color: 'var(--muted)', marginRight: 'auto', marginLeft: 16 }}>
                Rows per page
                <Select
                  value={pageSize}
                  onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }}
                  style={{ width: 84, minWidth: 84 }}
                >
                  {PAGE_SIZE_CHOICES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </label>
              <button className="secondary sm" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page">
                ‹
              </button>
              <button className="secondary sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label="Next page">
                ›
              </button>
            </div>
          )}
        </div>

        {/* ---------- reading pane ---------- */}
        <div className={`mail-read${open ? ' has' : ''}`}>
          {!open ? (
            <div className="muted pad">Choose a mail to read it.</div>
          ) : (
            <Reader
              key={open.id}
              it={open}
              cats={Array.isArray(cats.data) ? cats.data : []}
              people={people}
              busy={busy}
              onClose={() => setOpenId(null)}
              onDelete={() => remove([open.id])}
              onMade={(r) => after(`Ticket ${r.code} created`)}
              onError={(e) => setMsg({ ok: '', error: e })}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function Reader({ it, cats, people, busy, onClose, onDelete, onMade, onError }) {
  const [cat, setCat] = useState(it.suggested_category || '');
  const [who, setWho] = useState(it.matched_user_id || '');
  const [working, setWorking] = useState(false);
  const v = verdict(it.score);
  const make = async () => {
    setWorking(true);
    try {
      const r = await api(`/api/admin/inbox/${it.id}/ticket`, { method: 'POST', json: { user_id: Number(who), category: cat } });
      await onMade(r);
    } catch (e) {
      onError(e.message);
    } finally {
      setWorking(false);
    }
  };
  return (
    <div className="mail-reader">
      <div className="mail-read-head">
        <button className="secondary sm mail-back" onClick={onClose}>
          ← Back
        </button>
        <h2 style={{ margin: 0 }}>{it.subject || '(no subject)'}</h2>
        <button className="danger sm" disabled={busy || working} onClick={onDelete}>
          Delete
        </button>
      </div>
      <div className="mail-meta">
        <div className="mail-avatar big">{initial(it)}</div>
        <div>
          <div>
            <b>{it.sender_name || it.sender}</b> <span className="muted small">&lt;{it.sender}&gt;</span>
          </div>
          <div className="muted small">
            {it.mailbox ? `to ${it.mailbox} · ` : ''}
            {parseDate(it.received_at).toLocaleString()}
          </div>
        </div>
      </div>

      <div className="mail-why">
        {v && (
          <span className={`pill v-${v.cls}`} title={SCORE_HELP}>
            AI: {v.text} ({it.score.toFixed(2)}) ⓘ
          </span>
        )}
        {it.judge && (
          <span
            className={`pill ${/New IT problem/.test(it.judge) ? 'v-good' : /not sure/.test(it.judge) ? 'v-unsure' : ''}`}
            title="The judge: a second, independent opinion on what kind of mail this is (same offline model, labelled examples of six kinds of mail)."
          >
            Judge: {it.judge}
          </span>
        )}
        {it.reason && <span className="muted small">{it.reason}</span>}
      </div>

      <div className="mail-body">{it.body || '(empty)'}</div>

      {it.files && it.files.length > 0 && (
        <div className="small" style={{ marginTop: 10 }}>
          📎 {it.files.join(', ')} <span className="muted">— added to the ticket you make from it</span>
        </div>
      )}

      {it.status === 'review' ? (
        <div className="mail-actions">
          <div className="small muted" style={{ marginBottom: 6 }}>
            Make a ticket from this mail
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Select value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Ticket is for…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.email})
                </option>
              ))}
            </Select>
            <Select value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">Category…</option>
              {cats.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </Select>
            <button disabled={working || !who || !cat} onClick={make}>
              Create ticket
            </button>
          </div>
        </div>
      ) : (
        it.ticket_id && (
          <div className="mail-actions">
            <Link className="btn sm" to={`/tickets/${it.ticket_id}`}>
              Open ticket {it.ticket_code}
            </Link>
          </div>
        )
      )}
    </div>
  );
}
