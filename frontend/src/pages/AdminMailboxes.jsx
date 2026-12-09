import { useState } from 'react';
import { api } from '../api.js';
import Select from '../components/Select.jsx';
import { ErrorBox, Success, useFetch, parseDate } from '../components/ui.jsx';

const PROVIDERS = {
  'imap.gmail.com': 'Gmail / Google Workspace',
  'outlook.office365.com': 'Microsoft 365 / Outlook',
  'imap.zoho.com': 'Zoho Mail',
  'imap.mail.yahoo.com': 'Yahoo Mail',
  'imap.aol.com': 'AOL Mail',
};

function status(m) {
  if (m.last_error) return ['bad', m.enabled ? 'Problem' : 'Paused'];
  if (!m.enabled) return ['warn', 'Paused'];
  return ['good', 'Active'];
}

function MailboxForm({ initial, hosts, cats, onClose, onSaved }) {
  const edit = Boolean(initial);
  const [f, setF] = useState({
    label: initial?.label || '', address: initial?.address || '', password: '', host: initial?.host || 'imap.gmail.com',
    default_category: initial?.default_category || '', verify_sender: initial ? initial.verify_sender : true,
  });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [testing, setTesting] = useState(false);
  const [armed, setArmed] = useState(false); // stops the browser filling in a saved portal password
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const testLogin = async () => {
    setError('');
    setNote('');
    if (!f.address || !f.password) { setError('Enter the email address and the app password first.'); return; }
    setTesting(true);
    try {
      await api('/api/admin/mailboxes/test-login', { method: 'POST', json: { address: f.address, password: f.password, host: f.host } });
      setNote('Sign-in works. You can add the mailbox now.');
    } catch (err) {
      setError(err.message);
    } finally {
      setTesting(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (edit) {
        const body = { label: f.label, verify_sender: f.verify_sender };
        if (f.password) body.password = f.password;
        if (f.default_category) body.default_category = f.default_category;
        else body.clear_default_category = true;
        await api(`/api/admin/mailboxes/${initial.id}`, { method: 'PATCH', json: body });
      } else {
        await api('/api/admin/mailboxes', { method: 'POST', json: { ...f, default_category: f.default_category || null } });
      }
      onSaved(edit ? 'Mailbox updated.' : 'Mailbox added. The sign-in worked.');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form className="modal" onSubmit={submit} autoComplete="off">
        <h2 style={{ marginTop: 0 }}>{edit ? 'Edit mailbox' : 'Add a mailbox'}</h2>
        <ErrorBox error={error} />
        <Success message={note} />
        <div className="grid2">
          <div>
            <label>Name *</label>
            <input required minLength={2} maxLength={60} value={f.label} onChange={set('label')} placeholder="e.g. IT Helpdesk" />
          </div>
          <div>
            <label>Mail provider *</label>
            {hosts.length > 1 ? (
              <Select value={f.host} onChange={set('host')} disabled={edit}>
                {hosts.map((h) => <option key={h} value={h}>{PROVIDERS[h] || h}</option>)}
              </Select>
            ) : (
              <input value={PROVIDERS[hosts[0]] || hosts[0] || 'Gmail / Google Workspace'} disabled readOnly />
            )}
          </div>
        </div>
        <label>Email address *</label>
        <input required type="email" disabled={edit} value={f.address} onChange={set('address')} placeholder="helpdesk@yourcompany.com" autoComplete="off" />
        <label>App password {edit ? '(leave empty to keep the saved one)' : '*'}</label>
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <input required={!edit} type={show ? 'text' : 'password'} name="mb-app-secret" value={f.password} onChange={(e) => { setNote(''); set('password')(e); }}
            autoComplete="new-password" readOnly={!armed} onFocus={() => setArmed(true)} data-lpignore="true" data-1p-ignore="true"
            placeholder={edit ? 'Saved (encrypted)' : '16-character app password'} />
          <button type="button" className="secondary sm" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
        </div>
        <div className="muted small" style={{ marginTop: 4 }}>
          Not the normal password. Google Account → Security → 2-Step Verification → App passwords. It is stored encrypted and never shown again.
        </div>
        <label style={{ marginTop: 10 }}>Default category (used when the email does not make it clear)</label>
        <Select value={f.default_category} onChange={set('default_category')}>
          <option value="">Let the portal decide</option>
          {cats.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
        </Select>
        <label className="row" style={{ marginTop: 12, gap: 8, fontWeight: 'normal', alignItems: 'flex-start', flexWrap: 'nowrap' }}>
          <input type="checkbox" checked={f.verify_sender} onChange={(e) => setF({ ...f, verify_sender: e.target.checked })} style={{ width: 'auto', marginTop: 3 }} />
          <span className="small">
            <b>Check the sender is genuine (recommended)</b>
            <br />
            <span className="muted">A ticket is only made automatically when the mail server confirms the sender address is not forged (SPF / DKIM / DMARC). Others wait for review.</span>
          </span>
        </label>
        <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
          {!edit && <button type="button" className="secondary" disabled={busy || testing} onClick={testLogin}>{testing ? 'Testing…' : 'Test sign-in'}</button>}
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancel</button>
          <button disabled={busy}>{busy ? 'Checking sign-in…' : edit ? 'Save' : 'Test & add'}</button>
        </div>
      </form>
    </div>
  );
}

export default function AdminMailboxes() {
  const list = useFetch(() => api('/api/admin/mailboxes'));
  const cats = useFetch(() => api('/api/categories'));
  const [msg, setMsg] = useState({ ok: '', error: '' });
  const [form, setForm] = useState(null); // null | 'new' | mailbox
  const [busyId, setBusyId] = useState(null);
  const [del, setDel] = useState(null);
  const items = list.data?.items || [];
  const full = items.filter((m) => m.source === 'portal').length >= (list.data?.limit || 10);

  const run = async (m, fn, ok) => {
    setBusyId(m.id ?? 'env');
    setMsg({ ok: '', error: '' });
    try {
      await fn();
      setMsg({ ok, error: '' });
      list.reload();
    } catch (e) {
      setMsg({ ok: '', error: e.message });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Mailboxes</h1>
          <span className="muted">Helpdesk mailboxes the portal reads. Emails from staff become tickets; unclear ones wait in Email inbox.</span>
        </div>
        <button disabled={full} onClick={() => setForm('new')}>+ Add mailbox</button>
      </div>
      <ErrorBox error={msg.error || list.error} />
      <Success message={msg.ok} />

      {list.data && !items.length && (
        <div className="card muted" style={{ textAlign: 'center', padding: 28 }}>
          No mailbox yet. Click <b>Add mailbox</b>, then switch on <b>Settings → Create tickets from emails</b>.
        </div>
      )}

      {items.length > 0 && (
        <div className="grid-table">
          <table>
            <thead>
              <tr><th>Name</th><th>Address</th><th>Status</th><th>Last check</th><th>Default category</th><th>Sender check</th><th style={{ textAlign: 'right' }}>Actions</th></tr>
            </thead>
            <tbody>
              {items.map((m) => {
                const [tone, label] = status(m);
                const env = m.source === 'env';
                const busy = busyId === (m.id ?? 'env');
                return (
                  <tr key={m.id ?? 'env'}>
                    <td><b>{m.label}</b>{env && <div className="muted small">read-only, set in the server .env</div>}</td>
                    <td>{m.address}<div className="muted small">{PROVIDERS[m.host] || m.host}</div></td>
                    <td className="wrap">
                      <span className={`pill ${tone}`}>{label}</span>
                      {m.last_error && <div className="small" style={{ color: '#b42318', marginTop: 4 }}>{m.last_error}</div>}
                    </td>
                    <td>{m.last_poll ? <>{parseDate(m.last_poll).toLocaleTimeString()}<div className="muted small">{m.last_count} mail{m.last_count === 1 ? '' : 's'}</div></> : <span className="muted">-</span>}</td>
                    <td>{m.default_category || <span className="muted">automatic</span>}</td>
                    <td>{m.verify_sender ? <span className="pill good">On</span> : <span className="pill warn">Off</span>}</td>
                    <td style={{ textAlign: 'right' }}>
                      {!env && (
                        <span className="row" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                          <button className="secondary sm" disabled={busy} onClick={() => run(m, () => api(`/api/admin/mailboxes/${m.id}/test`, { method: 'POST' }), `${m.address}: sign-in works.`)}>Test</button>
                          <button className="secondary sm" disabled={busy} onClick={() => run(m, () => api(`/api/admin/mailboxes/${m.id}`, { method: 'PATCH', json: { enabled: !m.enabled } }), m.enabled ? 'Mailbox paused.' : 'Mailbox resumed.')}>{m.enabled ? 'Pause' : 'Resume'}</button>
                          <button className="secondary sm" disabled={busy} onClick={() => setForm(m)}>Edit</button>
                          <button className="danger sm" disabled={busy} onClick={() => setDel(m)}>Remove</button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>How it stays safe</h3>
        <ul className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>App passwords are encrypted in the database and are never shown again, not even to admins.</li>
          <li>A mailbox is only saved after the portal has signed in successfully. Only the allowed mail servers can be used.</li>
          <li>If a password is refused 3 times the mailbox pauses itself, so Google does not lock the account.</li>
          <li>Forged "From" addresses are caught by the sender check. Every add, change and removal is in the Audit log.</li>
        </ul>
      </div>

      {form && (
        <MailboxForm
          initial={form === 'new' ? null : form}
          hosts={list.data?.hosts || ['imap.gmail.com']}
          cats={Array.isArray(cats.data) ? cats.data : []}
          onClose={() => setForm(null)}
          onSaved={(ok) => { setForm(null); setMsg({ ok, error: '' }); list.reload(); }}
        />
      )}

      {del && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setDel(null)}>
          <div className="modal confirm" role="dialog" aria-modal="true">
            <h2 style={{ marginTop: 0 }}>Remove this mailbox?</h2>
            <p className="muted"><b>{del.label}</b> ({del.address}) will no longer be read and its saved password is deleted. Tickets already created stay.</p>
            <div className="actions">
              <button className="secondary" onClick={() => setDel(null)}>Cancel</button>
              <button className="danger" onClick={() => { const m = del; setDel(null); run(m, () => api(`/api/admin/mailboxes/${m.id}`, { method: 'DELETE' }), 'Mailbox removed.'); }}>Remove</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
