import { useEffect, useState } from 'react';
import { api, tokenStore } from '../api.js';
import { useAuth } from '../auth.jsx';
import { DepartmentSelect, ErrorBox, Success, useSettings } from '../components/ui.jsx';


const TOOLS = { rustdesk: 'RustDesk' };
const ROLE_LABEL = { admin: 'Administrator', support: 'IT Support', hod: 'Head of Department', user: 'User' };
const PERM_LABEL = {
  hall_manager: 'Hall Manager', asset_manager: 'Asset Manager', is_support: 'Support (HOD)',
  can_create_assets: 'Create Assets', can_create_amc: 'Create AMC',
  can_create_license: 'Create License', can_create_vendor: 'Create Vendor',
};

export default function Profile() {
  const { settings } = useSettings();
  const { user, setUser } = useAuth();
  const isAdmin = user.role === 'admin';
  const [f, setF] = useState({
    name: user.name,
    email: user.email,
    department: user.department,
    remote_id: user.remote_id || '',
    remote_password: '',
    clear_remote_password: false,
    current_password: '',
    new_password: '',
    confirm_password: '',
  });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    setOk('');
    setBusy(true);
    const payload = { name: f.name, remote_id: f.remote_id };
    if (isAdmin) Object.assign(payload, { email: f.email, department: f.department });
    if (f.clear_remote_password) payload.remote_password = '';
    else if (f.remote_password) payload.remote_password = f.remote_password;
    if (f.new_password) {
      if (f.new_password !== f.confirm_password) {
        setError('New passwords do not match.');
        setBusy(false);
        return;
      }
      payload.current_password = f.current_password;
      payload.new_password = f.new_password;
    }
    try {
      const res = await api('/api/auth/me', { method: 'PATCH', json: payload });
      if (res.access_token) tokenStore.set(res.access_token); // password changed: the old login was cancelled
      setUser(res.user);
      setF({ ...f, name: res.user.name, email: res.user.email, department: res.user.department, current_password: '', new_password: '', confirm_password: '', remote_password: '', clear_remote_password: false });
      setOk(res.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 580, margin: '0 auto' }}>
      <div className="page-head">
        <div>
          <h1>My Profile</h1>
          <span className="muted">
            {ROLE_LABEL[user.role] || user.role}
            {user.sub_types && user.sub_types.length > 0 && ` · ${user.sub_types.map((t) => PERM_LABEL[t] || t).join(', ')}`}
          </span>
        </div>
      </div>

      <form className="card" onSubmit={save}>
        <ErrorBox error={error} />
        <Success message={ok} />
        <div className="field">
          <label>Name</label>
          <input value={f.name} onChange={set('name')} required minLength={2} />
        </div>
        <div className="field">
          <label>Username (you sign in with this)</label>
          <input value={user.username || ''} disabled />
        </div>
        <div className="field">
          <label>Email</label>
          <input type="email" value={f.email} onChange={set('email')} required disabled={!isAdmin} />
        </div>
        <div className="field">
          <label>Department</label>
          {isAdmin ? (
            <DepartmentSelect value={f.department} onChange={set('department')} current={user.department} />
          ) : (
            <input value={user.department} disabled />
          )}
        </div>
        {!isAdmin && (
          <div className="muted small" style={{ marginBottom: 14 }}>
            To change your email or department, please contact the admin.
          </div>
        )}
        {(!settings || settings.remote_tool !== 'quickassist') && (
          <>
        <h3 style={{ marginTop: 20 }}>Remote assistance</h3>
        <div className="muted small" style={{ marginBottom: 4, marginTop: -4 }}>
          The ID and password save immediately when you click Save changes (stored encrypted).
        </div>
        <div className="muted small" style={{ marginBottom: 10 }}>
          Save your {TOOLS[settings && settings.remote_tool] || 'remote tool'} ID and password once. When you agree to a remote session they are filled in
          for you, and only the support member you agreed to can see them, only during that session.
        </div>
        <div className="grid2">
          <div className="field">
            <label>{TOOLS[settings && settings.remote_tool] || 'Remote tool'} ID</label>
            <input value={f.remote_id} onChange={set('remote_id')} placeholder="e.g. 123 456 789" />
          </div>
          <div className="field">
            <label>{TOOLS[settings && settings.remote_tool] || 'Remote tool'} password</label>
            <input
              type="password"
              autoComplete="new-password"
              value={f.remote_password}
              onChange={(e) => setF({ ...f, remote_password: e.target.value, clear_remote_password: false })}
              maxLength={64}
              placeholder={user.has_remote_password ? 'Saved. Type a new one to replace it' : 'The permanent password you set in the tool'}
            />
            {user.has_remote_password && (
              <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6, fontWeight: 400 }}>
                <input
                  type="checkbox"
                  style={{ width: 'auto' }}
                  checked={f.clear_remote_password}
                  onChange={(e) => setF({ ...f, clear_remote_password: e.target.checked, remote_password: '' })}
                />
                Remove my saved password
              </label>
            )}
          </div>
        </div>
          </>
        )}
        <h3 style={{ marginTop: 20 }}>Change password</h3>
        <div className="field">
          <label>Current password</label>
          <input type="password" autoComplete="current-password" value={f.current_password} onChange={set('current_password')} />
        </div>
        <div className="field">
          <label>New password (min 8 characters)</label>
          <input type="password" autoComplete="new-password" value={f.new_password} onChange={set('new_password')} minLength={8} maxLength={72} />
        </div>
        <div className="field">
          <label>Confirm new password</label>
          <input type="password" autoComplete="new-password" value={f.confirm_password} onChange={set('confirm_password')} maxLength={72} />
        </div>
        <button disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
      </form>
    </div>
  );
}
