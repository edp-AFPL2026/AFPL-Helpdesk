const BASE = import.meta.env.VITE_API_URL || '';

// ── Access token: memory only (never localStorage / sessionStorage) ──────────
// Keeping it in memory means XSS cannot read it; the page losing it on a hard
// refresh is fine — the HttpOnly refresh cookie silently restores the session.
let _accessToken = null;

export const tokenStore = {
  get: () => _accessToken,
  set: (t) => { _accessToken = t; },
  clear: () => { _accessToken = null; },
};

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function errorMessage(data, status) {
  const d = data && data.detail;
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) {
    return d.map((e) => `${(e.loc || []).slice(1).join('.') || 'field'}: ${e.msg}`).join('; ');
  }
  return `Request failed (${status})`;
}

// ── Refresh lock — only ONE /refresh call runs at a time ─────────────────────
// All concurrent 401s join the same Promise so we never rotate the token twice.
let _refreshPromise = null;

async function _doRefresh() {
  if (_refreshPromise) return _refreshPromise;   // already in-flight — join it

  _refreshPromise = fetch(`${BASE}/api/auth/refresh`, {
    method: 'POST',
    credentials: 'include',                       // sends the HttpOnly cookie
  })
    .then(async (res) => {
      if (!res.ok) throw new ApiError('Session expired', 401);
      const data = await res.json();
      tokenStore.set(data.access_token);
      return data.access_token;
    })
    .catch((err) => {
      tokenStore.clear();
      // Only navigate once — subsequent concurrent callers also catch here but
      // window.location.assign is a no-op if the browser is already navigating.
      window.location.assign('/login');
      throw err;
    })
    .finally(() => {
      _refreshPromise = null;                     // reset for the next expiry cycle
    });

  return _refreshPromise;
}

/**
 * api('/api/tickets', { method:'POST', form: FormData })   multipart
 * api('/api/x', { method:'POST', json:{...} })              JSON
 * api('/api/auth/login', { method:'POST', urlencoded:{} })  form-urlencoded
 * api('/api/tickets/1/pdf', { blob:true })                  binary
 */
export async function api(path, { method = 'GET', json, form, urlencoded, blob = false } = {}) {
  const makeHeaders = (token) => {
    const h = {};
    if (token) h.Authorization = `Bearer ${token}`;
    if (json !== undefined) h['Content-Type'] = 'application/json';
    if (urlencoded) h['Content-Type'] = 'application/x-www-form-urlencoded';
    return h;
  };

  let body;
  if (json !== undefined) body = JSON.stringify(json);
  else if (form) body = form;
  else if (urlencoded) body = new URLSearchParams(urlencoded).toString();

  const doFetch = (token) =>
    fetch(BASE + path, { method, headers: makeHeaders(token), body, credentials: 'include' });

  let res = await doFetch(tokenStore.get());

  // ── Silent refresh on 401 (not for login itself) ──────────────────────────
  if (res.status === 401 && !path.includes('/api/auth/login') && !path.includes('/api/auth/refresh')) {
    let newToken;
    try {
      newToken = await _doRefresh();              // waits if another tab already started
    } catch {
      throw new ApiError('Session expired. Please sign in again.', 401);
    }
    res = await doFetch(newToken);               // retry with fresh token
  }

  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    throw new ApiError(errorMessage(data, res.status), res.status);
  }
  if (blob) return res.blob();
  if (res.status === 204) return null;
  return res.json();
}

/** Build a query string, skipping empty values. */
export function qs(obj) {
  const p = new URLSearchParams();
  Object.entries(obj).forEach(([k, v]) => {
    if (v !== '' && v !== null && v !== undefined && v !== false) p.append(k, v);
  });
  const s = p.toString();
  return s ? `?${s}` : '';
}
