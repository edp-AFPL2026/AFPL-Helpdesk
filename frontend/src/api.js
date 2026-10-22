const BASE = import.meta.env.VITE_API_URL || '';
const TOKEN_KEY = 'af_token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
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

/**
 * api('/api/tickets', { method:'POST', form: FormData })   multipart
 * api('/api/x', { method:'POST', json:{...} })              JSON
 * api('/api/auth/login', { method:'POST', urlencoded:{} })  form-urlencoded
 * api('/api/tickets/1/pdf', { blob:true })                  binary
 */
export async function api(path, { method = 'GET', json, form, urlencoded, blob = false } = {}) {
  const headers = {};
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;

  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  } else if (urlencoded) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(urlencoded).toString();
  }

  const res = await fetch(BASE + path, { method, headers, body });

  if (res.status === 401 && token && !path.startsWith('/api/auth/login')) {
    tokenStore.clear();
    window.location.assign('/login');
    throw new ApiError('Session expired. Please sign in again.', 401);
  }
  if (!res.ok) {
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* not JSON */
    }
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
