import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import { DepartmentSelect, ErrorBox } from '../components/ui.jsx';
import AuthLayout, { PasswordInput } from '../components/AuthLayout.jsx';

export default function Signup() {
  const [f, setF] = useState({ name: '', username: '', email: '', department: '', password: '', confirm: '' });
  const [typedName, setTypedName] = useState(false); // once the person types a username, stop suggesting
  const [check, setCheck] = useState(null); // { available, valid, suggestion }
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // suggest a username from the name, and check the chosen one is free (after a short pause in typing)
  useEffect(() => {
    if (!f.name.trim() && !f.username.trim()) return undefined;
    const t = setTimeout(() => {
      api('/api/auth/username-check' + qs({ name: f.name, username: typedName ? f.username : '' }))
        .then((r) => {
          setCheck(r);
          if (!typedName) setF((old) => ({ ...old, username: r.suggestion }));
        })
        .catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [f.name, f.username, typedName]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (f.password !== f.confirm) return setError('Passwords do not match');
    setBusy(true);
    try {
      const { confirm, ...payload } = f; // eslint-disable-line no-unused-vars
      const res = await api('/api/auth/signup', { method: 'POST', json: payload });
      setDone(res.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={submit}>
        <h1>Create your account</h1>
        <p className="sub">An admin approves it before you can sign in.</p>
        <ErrorBox error={error} />
        {done ? (
          <>
            <div className="alert success">{done} You will get an email once it is approved.</div>
            <Link to="/login" className="btn" style={{ display: 'block', textAlign: 'center' }}>
              Back to sign in
            </Link>
          </>
        ) : (
          <>
            <div className="field">
              <label htmlFor="name">Full name</label>
              <input id="name" autoComplete="name" value={f.name} onChange={set('name')} required minLength={2} autoFocus />
            </div>
            <div className="field">
              <label htmlFor="username">Username (you will sign in with this)</label>
              <input
                id="username"
                autoComplete="username"
                value={f.username}
                onChange={(e) => {
                  setTypedName(true);
                  setF({ ...f, username: e.target.value });
                }}
                required
                minLength={3}
                maxLength={40}
                placeholder="e.g. ravi.patil"
              />
              {typedName && check && f.username.trim() && (
                <div className="small" style={{ marginTop: 4, color: check.available ? '#1e8e5a' : '#c4271f' }}>
                  {check.available ? '✓ This username is free' : check.valid === false ? check.rules : `Already taken. Try ${check.suggestion}`}
                </div>
              )}
            </div>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" type="email" autoComplete="email" value={f.email} onChange={set('email')} required placeholder="name@aakarfoundry.com" />
              <div className="muted small" style={{ marginTop: 4 }}>Shared emails are fine: several people can use the same one.</div>
            </div>
            <div className="field">
              <label htmlFor="dept">Department</label>
              <DepartmentSelect id="dept" value={f.department} onChange={set('department')} />
            </div>
            <div className="field">
              <label htmlFor="pw">Password (at least 8 characters)</label>
              <PasswordInput id="pw" autoComplete="new-password" value={f.password} onChange={set('password')} required minLength={8} maxLength={72} />
            </div>
            <div className="field">
              <label htmlFor="pw2">Confirm password</label>
              <PasswordInput id="pw2" autoComplete="new-password" value={f.confirm} onChange={set('confirm')} required />
            </div>
            <button disabled={busy}>{busy ? 'Submitting…' : 'Create account'}</button>
            <div className="auth-alt">
              Already registered? <Link to="/login">Sign in</Link>
            </div>
          </>
        )}
      </form>
    </AuthLayout>
  );
}
