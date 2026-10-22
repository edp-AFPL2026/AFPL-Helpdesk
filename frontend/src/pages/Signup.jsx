import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBox } from '../components/ui.jsx';
import AuthLayout, { PasswordInput } from '../components/AuthLayout.jsx';

export default function Signup() {
  const [f, setF] = useState({ name: '', email: '', department: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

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
              <label htmlFor="email">Email</label>
              <input id="email" type="email" autoComplete="username" value={f.email} onChange={set('email')} required placeholder="name@aakarfoundry.com" />
            </div>
            <div className="field">
              <label htmlFor="dept">Department</label>
              <input id="dept" value={f.department} onChange={set('department')} required minLength={2} placeholder="e.g. Production, Accounts" />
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
