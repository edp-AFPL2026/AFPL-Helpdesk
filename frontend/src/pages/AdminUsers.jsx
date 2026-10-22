import { useEffect, useState } from 'react';
import { api, qs } from '../api.js';
import { Badge, ErrorBox, Loading, Success, fmtDateTime, useFetch } from '../components/ui.jsx';

const SUB_TYPES = ['Software', 'Network', 'Hardware', 'Access', 'Travel Booking'];
const subLabel = (s) => (s === 'Access' ? 'Access / Accounts' : s);

export default function AdminUsers() {
  const [tab, setTab] = useState('pending');
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const notify = (ok, error = '') => setMsg({ ok, error });
  const [waiting, setWaiting] = useState(0); // profile changes waiting for approval
  useEffect(() => {
    api('/api/admin/profile-requests').then((r) => setWaiting(r.length)).catch(() => {});
  }, [tab, msg.ok]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <span className="muted">Approve sign-ups and manage the support team</span>
        </div>
      </div>
      <div className="tabs">
        {[
          ['pending', 'Pending approvals'],
          ['changes', 'Profile changes'],
          ['support', 'Support team'],
          ['all', 'All users'],
        ].map(([k, label]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => { setTab(k); setMsg({ error: '', ok: '' }); }}>
            {label}
            {k === 'changes' && waiting > 0 && <span className="count-pill">{waiting}</span>}
          </button>
        ))}
      </div>
      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />
      {tab === 'pending' && <UserList key="p" initialStatus="pending" lockStatus notify={notify} />}
      {tab === 'changes' && <ProfileChanges notify={notify} />}
      {tab === 'support' && <SupportTeam notify={notify} />}
      {tab === 'all' && <UserList key="a" notify={notify} />}
    </div>
  );
}

/* ------------------------------------------------------------ user list + approvals */
function UserList({ initialStatus = '', lockStatus = false, notify }) {
  const [status, setStatus] = useState(initialStatus);
  const [role, setRole] = useState('');
  const [q, setQ] = useState('');
  const [roleFor, setRoleFor] = useState(null); // person whose role is being changed
  const [editFor, setEditFor] = useState(null); // person whose details are being edited
  const { data, error, loading, reload } = useFetch(
    () => api('/api/admin/users' + qs({ status, role, q, limit: 300 })),
    [status, role, q]
  );

  const act = async (u, action, okText) => {
    try {
      await api(`/api/admin/users/${u.id}/${action}`, { method: 'PATCH' });
      notify(okText.replace('{name}', u.name));
      reload();
    } catch (e) {
      notify('', e.message);
    }
  };

  return (
    <div className="card">
      <div className="inline-filters">
        <div style={{ maxWidth: 260 }}>
          <label>Search</label>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email, department" />
        </div>
        {!lockStatus && (
          <div>
            <label>Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="deactivated">Deactivated</option>
            </select>
          </div>
        )}
        {!lockStatus && (
          <div>
            <label>Role</label>
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">All</option>
              <option value="user">User</option>
              <option value="support">Support</option>
              <option value="admin">Admin</option>
            </select>
          </div>
        )}
      </div>
      <ErrorBox error={error} />
      {editFor && (
        <EditModal
          person={editFor}
          onClose={() => setEditFor(null)}
          onDone={(m) => {
            setEditFor(null);
            notify(m);
            reload();
          }}
        />
      )}
      {roleFor && (
        <RoleModal
          person={roleFor}
          onClose={() => setRoleFor(null)}
          onDone={(m) => {
            setRoleFor(null);
            notify(m);
            reload();
          }}
        />
      )}
      {loading && !data ? (
        <Loading />
      ) : data && data.length === 0 ? (
        <div className="empty">{lockStatus ? 'No pending sign-ups. 🎉' : 'No users found.'}</div>
      ) : (
        data && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Department</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Registered</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <b>{u.name}</b>
                    </td>
                    <td>{u.email}</td>
                    <td>{u.department}</td>
                    <td>
                      {u.role}
                      {u.role === 'support' && u.sub_types.length > 0 && <div className="muted small">{u.sub_types.map(subLabel).join(', ')}</div>}
                    </td>
                    <td>
                      <Badge kind={u.account_status === 'approved' ? 'bk-approved' : u.account_status === 'pending' ? 'bk-pending' : 'bk-cancelled'}>
                        {u.account_status}
                      </Badge>
                    </td>
                    <td className="small">{fmtDateTime(u.created_at)}</td>
                    <td>
                      {u.role !== 'admin' && (
                        <div className="row">
                          {u.account_status !== 'approved' && (
                            <button className="ok sm" onClick={() => act(u, 'approve', '{name} approved. An email was sent.')}>
                              Approve
                            </button>
                          )}
                          {u.account_status === 'pending' && (
                            <button className="danger sm" onClick={() => act(u, 'reject', '{name} rejected. An email was sent.')}>
                              Reject
                            </button>
                          )}
                          <button className="secondary sm" onClick={() => setEditFor(u)}>
                            Edit
                          </button>
                          {u.account_status === 'approved' && (
                            <button className="secondary sm" onClick={() => setRoleFor(u)}>
                              Change role
                            </button>
                          )}
                          {u.account_status === 'approved' && (
                            <button
                              className="secondary sm"
                              onClick={() => window.confirm(`Deactivate ${u.name}? They will no longer be able to sign in.`) && act(u, 'deactivate', '{name} deactivated.')}
                            >
                              Deactivate
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

/* ------------------------------------------------------------ edit details (admin, applies at once) */
function EditModal({ person, onClose, onDone }) {
  const [f, setF] = useState({ name: person.name, email: person.email, department: person.department });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/admin/users/${person.id}`, { method: 'PATCH', json: f });
      onDone(`${f.name}'s details were updated.${f.email.toLowerCase() !== person.email ? ' They now sign in with the new email.' : ''}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save}>
        <h2>Edit details</h2>
        <div className="muted small" style={{ marginBottom: 12 }}>Changes made here apply immediately.</div>
        <ErrorBox error={error} />
        <div className="field">
          <label>Name</label>
          <input value={f.name} onChange={set('name')} required minLength={2} />
        </div>
        <div className="field">
          <label>Email (used to sign in)</label>
          <input type="email" value={f.email} onChange={set('email')} required />
        </div>
        <div className="field">
          <label>Department</label>
          <input value={f.department} onChange={set('department')} required minLength={2} />
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ profile changes waiting for approval */
function ProfileChanges({ notify }) {
  const { data, error, loading, reload } = useFetch(() => api('/api/admin/profile-requests'), []);

  const decide = async (r, action) => {
    const remarks = window.prompt(`Optional note for ${r.user_name} (${action}):`, '');
    if (remarks === null) return;
    try {
      await api(`/api/admin/profile-requests/${r.id}/${action}`, { method: 'PATCH', json: { remarks: remarks || null } });
      notify(`${r.user_name}'s change was ${action === 'approve' ? 'approved' : 'rejected'}. They were notified by email.`);
      reload();
    } catch (e) {
      notify('', e.message);
    }
  };

  return (
    <div className="card">
      <ErrorBox error={error} />
      {loading && !data ? (
        <Loading />
      ) : data && data.length === 0 ? (
        <div className="empty">No profile changes are waiting for approval.</div>
      ) : (
        data && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Requested change</th>
                  <th>Asked on</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b>{r.user_name}</b>
                      <div className="muted small">{r.user_email}</div>
                    </td>
                    <td>
                      {[['Name', 'name', 'old_name'], ['Email', 'email', 'old_email'], ['Department', 'department', 'old_department']]
                        .filter(([, k]) => r[k])
                        .map(([label, k, old]) => (
                          <div key={k}>
                            {label}: <span className="muted">{r[old]}</span> → <b>{r[k]}</b>
                          </div>
                        ))}
                    </td>
                    <td className="small">{fmtDateTime(r.created_at)}</td>
                    <td>
                      <div className="row">
                        <button className="ok sm" onClick={() => decide(r, 'approve')}>
                          Approve
                        </button>
                        <button className="danger sm" onClick={() => decide(r, 'reject')}>
                          Reject
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

/* ------------------------------------------------------------ change role */
function RoleModal({ person, onClose, onDone }) {
  const [role, setRole] = useState(person.role === 'support' ? 'support' : 'user');
  const [subs, setSubs] = useState(person.sub_types || []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    if (role === 'support' && subs.length === 0) return setError('Choose at least one category for the support member');
    if (role === person.role && role === 'user') return onClose();
    setBusy(true);
    setError('');
    try {
      const r = await api(`/api/admin/users/${person.id}/role`, {
        method: 'PATCH',
        json: { role, sub_types: role === 'support' ? subs : [] },
      });
      let m = `${person.name} is now a ${role === 'support' ? `support member (${subs.map(subLabel).join(', ')})` : 'user'}.`;
      if (r.reassigned) m += ` ${r.reassigned} open ticket(s) were handed to other support members.`;
      if (r.unassigned) m += ` ${r.unassigned} open ticket(s) have no assignee because nobody else was available. Assign them from All Tickets.`;
      onDone(m);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save}>
        <h2>Change role: {person.name}</h2>
        <div className="muted small" style={{ marginBottom: 12 }}>
          {person.email} · {person.department}
        </div>
        <ErrorBox error={error} />
        <div className="field">
          <label>Role</label>
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="user">User (raises tickets)</option>
            <option value="support">Support (resolves tickets)</option>
          </select>
        </div>
        {role === 'support' && (
          <div className="field">
            <label>Which category will they handle? *</label>
            <SubTypeChecks value={subs} onChange={setSubs} />
            <div className="muted small" style={{ marginTop: 6 }}>
              New tickets of these categories can be auto-assigned to them.
            </div>
          </div>
        )}
        {role === 'user' && person.role === 'support' && (
          <div className="alert info">Their open tickets will be handed to other available support members of the same category.</div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy}>{busy ? 'Saving…' : 'Save role'}</button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ support team */
function SubTypeChecks({ value, onChange }) {
  const toggle = (s) => onChange(value.includes(s) ? value.filter((x) => x !== s) : [...value, s]);
  return (
    <div className="checks">
      {SUB_TYPES.map((s) => (
        <label key={s}>
          <input type="checkbox" checked={value.includes(s)} onChange={() => toggle(s)} /> {subLabel(s)}
        </label>
      ))}
    </div>
  );
}

function SupportTeam({ notify }) {
  const { data, error, loading, reload } = useFetch(() => api('/api/admin/support'), []);
  const [f, setF] = useState({ name: '', email: '', department: 'IT', password: '', sub_types: [] });
  const [editId, setEditId] = useState(null);
  const [edit, setEdit] = useState({ sub_types: [], availability: 'available' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const create = async (e) => {
    e.preventDefault();
    if (f.sub_types.length === 0) return notify('', 'Select at least one sub-type');
    try {
      await api('/api/admin/support', { method: 'POST', json: f });
      notify(`Support account created for ${f.name}`);
      setF({ name: '', email: '', department: 'IT', password: '', sub_types: [] });
      reload();
    } catch (err) {
      notify('', err.message);
    }
  };

  const startEdit = (m) => {
    setEditId(m.id);
    setEdit({ sub_types: m.sub_types, availability: m.availability });
  };

  const saveEdit = async (m) => {
    if (edit.sub_types.length === 0) return notify('', 'A support member needs at least one sub-type');
    try {
      await api(`/api/admin/support/${m.id}`, { method: 'PATCH', json: edit });
      notify(`${m.name} updated`);
      setEditId(null);
      reload();
    } catch (err) {
      notify('', err.message);
    }
  };

  const quickAvailability = async (m) => {
    const next = m.availability === 'available' ? 'on_leave' : 'available';
    try {
      await api(`/api/admin/support/${m.id}`, { method: 'PATCH', json: { availability: next } });
      notify(`${m.name} is now ${next === 'on_leave' ? 'On Leave' : 'Available'}`);
      reload();
    } catch (err) {
      notify('', err.message);
    }
  };

  return (
    <div>
      <form className="card" onSubmit={create}>
        <h2>Add support member</h2>
        <div className="grid3">
          <div className="field">
            <label>Name *</label>
            <input value={f.name} onChange={set('name')} required minLength={2} />
          </div>
          <div className="field">
            <label>Email *</label>
            <input type="email" value={f.email} onChange={set('email')} required />
          </div>
          <div className="field">
            <label>Temporary password *</label>
            <input type="text" value={f.password} onChange={set('password')} required minLength={8} maxLength={72} />
          </div>
        </div>
        <div className="field">
          <label>Sub-type(s) *</label>
          <SubTypeChecks value={f.sub_types} onChange={(v) => setF({ ...f, sub_types: v })} />
        </div>
        <button>Create support account</button>
        <span className="muted small" style={{ marginLeft: 10 }}>
          Support accounts are active immediately. Share the temporary password securely.
        </span>
      </form>

      <div className="card">
        <h2>Support team</h2>
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : data && data.length === 0 ? (
          <div className="empty">No support members yet.</div>
        ) : (
          data && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Sub-types</th>
                    <th>Availability</th>
                    <th>Open tickets</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.map((m) =>
                    editId === m.id ? (
                      <tr key={m.id}>
                        <td>
                          <b>{m.name}</b>
                          <div className="muted small">{m.email}</div>
                        </td>
                        <td>
                          <SubTypeChecks value={edit.sub_types} onChange={(v) => setEdit({ ...edit, sub_types: v })} />
                        </td>
                        <td>
                          <select value={edit.availability} onChange={(e) => setEdit({ ...edit, availability: e.target.value })}>
                            <option value="available">Available</option>
                            <option value="on_leave">On leave</option>
                          </select>
                        </td>
                        <td>{m.open_tickets}</td>
                        <td>
                          <div className="row">
                            <button className="sm" onClick={() => saveEdit(m)}>
                              Save
                            </button>
                            <button className="secondary sm" onClick={() => setEditId(null)}>
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      <tr key={m.id}>
                        <td>
                          <b>{m.name}</b>
                          <div className="muted small">{m.email}</div>
                        </td>
                        <td>
                          <div className="chips">
                            {m.sub_types.map((s) => (
                              <span key={s} className="chip">
                                {subLabel(s)}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <Badge kind={`av-${m.availability}`}>{m.availability === 'on_leave' ? 'On leave' : 'Available'}</Badge>
                        </td>
                        <td>{m.open_tickets}</td>
                        <td>
                          <div className="row">
                            <button className="secondary sm" onClick={() => quickAvailability(m)}>
                              {m.availability === 'available' ? 'Mark on leave' : 'Mark available'}
                            </button>
                            <button className="secondary sm" onClick={() => startEdit(m)}>
                              Edit
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </div>
  );
}
