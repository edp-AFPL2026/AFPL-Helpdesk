import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { homePathFor, useAuth } from '../auth.jsx';
import Icon from '../components/icons.jsx';
import AuthLayout, { PasswordInput } from '../components/AuthLayout.jsx';

const REMEMBER = 'login-username';

const readSaved = () => {
  try { return localStorage.getItem(REMEMBER) || ''; } catch { return ''; }
};

// Parse "Try again in X minutes" from a lockout error message
const parseLockoutMinutes = (msg) => {
  const m = (msg || '').match(/in (\d+) minute/);
  return m ? parseInt(m[1], 10) : 0;
};

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState(readSaved);
  // 1.9: opt-in only — checkbox starts unchecked regardless of stored state
  const [remember, setRemember] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({ username: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [caps, setCaps] = useState(false);
  // 1.12: lockout countdown
  const [lockedUntil, setLockedUntil] = useState(0);
  const [countdown, setCountdown] = useState(0);
  const countdownRef = useRef(null);

  useEffect(() => {
    document.title = 'Sign in · Aakar Foundry IT Helpdesk';
  }, []);

  // 1.12: tick the countdown every second
  useEffect(() => {
    if (!lockedUntil) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
      setCountdown(left);
      if (left === 0) { setLockedUntil(0); setCountdown(0); }
    };
    tick();
    countdownRef.current = setInterval(tick, 1000);
    return () => clearInterval(countdownRef.current);
  }, [lockedUntil]);

  if (user) return <Navigate to={homePathFor(user.role)} replace />;

  const fmtCountdown = (s) => {
    const m = Math.floor(s / 60), sec = s % 60;
    return m > 0 ? `${m}m ${sec.toString().padStart(2, '0')}s` : `${s}s`;
  };

  const submit = async (e) => {
    e.preventDefault();
    // Client-side guard: report on the specific field, don't hit the server
    const fe = { username: '', password: '' };
    if (!username.trim()) fe.username = 'Username is required.';
    if (!password) fe.password = 'Password is required.';
    if (fe.username || fe.password) { setFieldErrors(fe); return; }
    if (countdown > 0) return;
    setFieldErrors({ username: '', password: '' });
    setBusy(true);
    setError('');
    try {
      const u = await login(username.trim(), password);
      try {
        if (remember) localStorage.setItem(REMEMBER, username.trim());
        else localStorage.removeItem(REMEMBER);
      } catch { /* storage blocked */ }
      navigate(homePathFor(u.role));
    } catch (err) {
      // 1.11: clear password on any failure
      setPassword('');
      if (err.status === 429) {
        // 1.12: start countdown from the minutes in the error message
        const mins = parseLockoutMinutes(err.message);
        if (mins > 0) setLockedUntil(Date.now() + mins * 60 * 1000);
      }
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const watchCaps = (e) => setCaps(Boolean(e.getModifierState && e.getModifierState('CapsLock')));

  const hasError = Boolean(error);
  const isLocked = countdown > 0;
  const disableSubmit = busy || isLocked || !username.trim() || !password;

  return (
    <AuthLayout>
      {/* 1.5: method="post" so credentials never reach the URL if JS fails */}
      <form className="lg-form" method="post" onSubmit={submit} noValidate>
        <p className="lg-sub">Use the username and password issued by the IT department.</p>

        {/* Always-present live region — empty until there's a server error or lockout message.
            Scanners detect it in the initial DOM; screen readers announce it when text is set. */}
        <div
          id="login-error"
          role="alert"
          aria-live="assertive"
          aria-atomic="true"
          className={error ? 'alert error' : ''}
          style={error ? { minHeight: 44, marginBottom: 4 } : {}}
        >
          {error || null}
        </div>

        <label htmlFor="username">Username</label>
        <div className="lg-field">
          <Icon name="user" size={18} />
          <input
            id="username"
            name="username"
            autoComplete="username"
            value={username}
            onChange={(e) => { setUsername(e.target.value); if (fieldErrors.username) setFieldErrors((p) => ({ ...p, username: '' })); }}
            onBlur={(e) => setUsername(e.target.value.trim())}
            maxLength={64}
            required
            autoFocus={!username}
            autoCapitalize="none"
            spellCheck={false}
            placeholder="e.g. your.username"
            aria-invalid={Boolean(hasError || fieldErrors.username) || undefined}
            aria-describedby="login-error username-error"
          />
        </div>
        <span className="muted small" style={{ display: 'block', marginTop: 2, marginBottom: 0 }}>
          Case-sensitive — type exactly as given.
        </span>
        {/* Always-present — empty until username is submitted blank */}
        <span id="username-error" className="lg-field-error" aria-live="polite" aria-atomic="true">
          {fieldErrors.username}
        </span>

        <label htmlFor="password">Password</label>
        <div className="lg-field lg-pw">
          <Icon name="lock" size={18} />
          <PasswordInput
            id="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => { setPassword(e.target.value); if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: '' })); }}
            onKeyUp={watchCaps}
            onKeyDown={watchCaps}
            required
            autoFocus={Boolean(username)}
            placeholder="Your password"
            maxLength={128}
            aria-invalid={Boolean(hasError || fieldErrors.password) || undefined}
            aria-describedby="login-error password-error"
          />
        </div>
        {/* Always-present — empty until password is submitted blank */}
        <span id="password-error" className="lg-field-error" aria-live="polite" aria-atomic="true">
          {fieldErrors.password}
        </span>

        {/* 1.14: caps-lock warning — already existed, keeping it */}
        {caps && (
          <div className="lg-caps" role="status">
            <Icon name="alert" size={15} /> Caps Lock is on
          </div>
        )}

        {/* 1.12: lockout countdown banner */}
        {isLocked && (
          <div className="lg-caps" role="status" aria-live="polite">
            <Icon name="lock" size={15} /> Account locked — try again in <b>{fmtCountdown(countdown)}</b>
          </div>
        )}

        {/* 1.9: opt-in — unchecked by default */}
        <label className="lg-check">
          <input id="remember-username" type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>Remember my username on this device</span>
        </label>

        <button className="lg-submit" type="submit" disabled={disableSubmit}>
          {busy ? (
            <><span className="lg-spin" aria-hidden="true" /> Signing in…</>
          ) : isLocked ? (
            <><Icon name="lock" size={18} /> Locked ({fmtCountdown(countdown)})</>
          ) : (
            <>Sign in <Icon name="arrow" size={18} /></>
          )}
        </button>

        <div className="lg-help">
          <Icon name="info" size={16} />
          <span>
            No account or forgot your password? Contact the <b>IT admin</b> at the IT desk or raise a request at extension&nbsp;<b>201</b>.
          </span>
        </div>
      </form>
    </AuthLayout>
  );
}
