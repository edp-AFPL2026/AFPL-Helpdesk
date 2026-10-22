import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorBox, Success } from '../components/ui.jsx';

const FIELDS = [
  ['name', 'Name', 'old_name'],
  ['email', 'Email', 'old_email'],
  ['department', 'Department', 'old_department'],
];

export default function Profile() {
  const { user, setUser } = useAuth();
  const isAdmin = user.role === 'admin';
  const [f, setF] = useState({
    name: user.name,
    email: user.email,
    department: user.department,
    remote_id: user.remote_id || '',
    current_password: '',
    new_password: '',
  });
  const [req, setReq] = useState(null); // waiting (or last rejected) change request
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // Always start from the latest saved details (an approval may have happened since the last sign-in)
  useEffect(() => {
    api('/api/auth/me').then((u) => {
      setUser(u);
      setF((old) => ({ ...old, name: u.name, email: u.email, department: u.department, remote_id: u.remote_id || '' }));
    }).catch(() => {});
    api('/api/auth/me/change-request').then(setReq).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    setOk('');
    setBusy(true);
    const payload = { name: f.name, email: f.email, department: f.department, remote_id: f.remote_id };
    if (f.new_password) {
      payload.current_password = f.current_password;
      payload.new_password = f.new_password;
    }
    try {
      const res = await api('/api/auth/me', { method: 'PATCH', json: payload });
      setUser(res.user);
      setReq(res.request);
      setF({ ...f, name: res.user.name, email: res.user.email, department: res.user.department, current_password: '', new_password: '' });
      setOk(res.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    try {
      await api('/api/auth/me/change-request', { method: 'DELETE' });
      setReq(null);
      setOk('Request withdrawn.');
    } catch (err) {
      setError(err.message);
    }
  };

  const changes = req ? FIELDS.filter(([k]) => req[k]) : [];

  return (
    <div style={{ maxWidth: 580 }}>
      <div className="page-head">
        <div>
          <h1>My Profile</h1>
          <span className="muted">
            role: {user.role}
            {user.sub_types.length > 0 && ` · ${user.sub_types.join(', ')}`}
          </span>
        </div>
      </div>

      {req && req.status === 'pending' && (
        <div className="alert info">
          <b>Waiting for admin approval.</b> Your details stay as they are until then.
          <ul style={{ margin: '6px 0' }}>
            {changes.map(([k, label, old]) => (
              <li key={k}>
                {label}: {req[old]} → <b>{req[k]}</b>
              </li>
            ))}
          </ul>
          <button type="button" className="secondary sm" onClick={withdraw}>
            Withdraw request
          </button>
        </div>
      )}
      {req && req.status === 'rejected' && (
        <div className="alert error">
          The admin did not approve your last change{req.admin_remarks ? `: ${req.admin_remarks}` : '.'}
        </div>
      )}

      <form className="card" onSubmit={save}>
        <ErrorBox error={error} />
        <Success message={ok} />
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
        {!isAdmin && (
          <div className="muted small" style={{ marginBottom: 14 }}>
            Changes to your name, email or department are sent to the admin for approval.
          </div>
        )}
        <div className="field">
          <label>Remote tool ID (RustDesk / AnyDesk)</label>
          <input value={f.remote_id} onChange={set('remote_id')} placeholder="Saved to pre-fill remote assistance consent" />
        </div>
        <h3 style={{ marginTop: 20 }}>Change password</h3>
        <div className="field">
          <label>Current password</label>
          <input type="password" autoComplete="current-password" value={f.current_password} onChange={set('current_password')} />
        </div>
        <div className="field">
          <label>New password (min 8 characters)</label>
          <input type="password" autoComplete="new-password" value={f.new_password} onChange={set('new_password')} minLength={8} maxLength={72} />
        </div>
        <button disabled={busy}>{busy ? 'Saving…' : isAdmin ? 'Save changes' : 'Save / send for approval'}</button>
        <div className="muted small" style={{ marginTop: 8 }}>The remote tool ID and password save straight away.</div>
      </form>
    </div>
  );
}
