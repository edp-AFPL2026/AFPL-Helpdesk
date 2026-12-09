import { createContext, useContext, useEffect, useState } from 'react';
import { api, tokenStore } from './api';
import { clearStack } from './navStack.js';

const AuthContext = createContext(null);

// On HTTP (intranet), sessionStorage bridges the access token across page refreshes
// since HttpOnly cookies through an IIS ARR proxy can be unreliable over plain HTTP.
// On HTTPS the HttpOnly refresh cookie works correctly and sessionStorage is skipped.
const USE_SESSION_CACHE = window.location.protocol === 'http:';

function doRefresh(setUser, setServerDown, setLoading) {
  fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
    .then((res) => {
      if (res.status === 401) return Promise.reject({ auth: true });
      if (!res.ok) return Promise.reject({ down: true });
      return res.json();
    })
    .then((data) => {
      tokenStore.set(data.access_token);
      if (USE_SESSION_CACHE) sessionStorage.setItem('_at', data.access_token);
      return api('/api/auth/me');
    })
    .then(setUser)
    .catch((err) => {
      tokenStore.clear();
      if (USE_SESSION_CACHE) sessionStorage.removeItem('_at');
      if (!err?.auth) setServerDown(true);
    })
    .finally(() => setLoading(false));
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [serverDown, setServerDown] = useState(false);

  useEffect(() => {
    // On HTTP: sessionStorage bridges the token across page refreshes (cleared when browser closes).
    // On HTTPS: skip sessionStorage — the HttpOnly cookie works correctly and is more secure.
    const cached = USE_SESSION_CACHE ? sessionStorage.getItem('_at') : null;
    if (cached) {
      tokenStore.set(cached);
      api('/api/auth/me')
        .then(setUser)
        .catch(() => {
          tokenStore.clear();
          sessionStorage.removeItem('_at');
          doRefresh(setUser, setServerDown, setLoading);
        })
        .finally(() => setLoading(false));
      return;
    }
    doRefresh(setUser, setServerDown, setLoading);
  }, []);

  if (!loading && serverDown) {
    return (
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        justifyContent: 'center', height: '100vh', gap: 16,
        fontFamily: 'sans-serif', background: '#f4f7fc',
      }}>
        <div style={{ fontSize: 48 }}>⚠️</div>
        <h2 style={{ margin: 0, color: '#c0392b' }}>Server is Down</h2>
        <p style={{ margin: 0, color: '#555' }}>
          The helpdesk server is not reachable. Please contact your IT administrator.
        </p>
        <button
          onClick={() => { setServerDown(false); setLoading(true); doRefresh(setUser, setServerDown, setLoading); }}
          style={{
            padding: '8px 24px', background: '#2563eb', color: '#fff',
            border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 14,
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  const login = async (username, password) => {
    const res = await api('/api/auth/login', { method: 'POST', urlencoded: { username, password } });
    tokenStore.set(res.access_token);
    if (USE_SESSION_CACHE) sessionStorage.setItem('_at', res.access_token);
    setUser(res.user);
    return res.user;
  };

  const logout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // Even if the request fails, clear local state so the UI reflects logout.
    }
    tokenStore.clear();
    if (USE_SESSION_CACHE) sessionStorage.removeItem('_at');
    clearStack();
    setUser(null);
  };

  const refreshUser = () =>
    api('/api/auth/me').then(setUser).catch(() => {});

  return <AuthContext.Provider value={{ user, setUser, loading, serverDown, login, logout, refreshUser }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

export const homePathFor = (role) =>
  role === 'admin' ? '/admin' : role === 'support' ? '/support-dashboard' : role === 'hod' ? '/department-dashboard' : '/dashboard';
