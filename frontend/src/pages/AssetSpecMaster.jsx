import { useState } from 'react';
import { api } from '../api.js';
import Icon from '../components/icons.jsx';
import { ErrorBox, Loading, Success, useFetch } from '../components/ui.jsx';

const KINDS = [
  { key: 'os',          label: 'Operating System', icon: 'monitor',  color: '#3b82f6', segregate: true },
  { key: 'processor',   label: 'Processor',         icon: 'cpu',      color: '#f97316', segregate: true },
  { key: 'ram_type',    label: 'RAM Type',           icon: 'ram',      color: '#10b981' },
  { key: 'storage',     label: 'Storage',            icon: 'drive',    color: '#8b5cf6' },
  { key: 'graphics',    label: 'Graphics',           icon: 'graphic',  color: '#ec4899' },
  { key: 'motherboard', label: 'Motherboard',        icon: 'circuit',  color: '#06b6d4' },
  { key: 'panel_type',  label: 'Panel Type',         icon: 'tv',       color: '#6366f1' },
];

function getPlatform(val) {
  const v = val.toLowerCase();
  if (v.includes('macos') || v.includes('ipados') || v.startsWith('apple ') || /apple\s+[am]\d/.test(v)) return 'mac';
  if (v.startsWith('ios ') || v === 'ios') return 'mac';
  if (v.includes('android') || v.includes('snapdragon') || v.includes('mediatek') ||
      v.includes('dimensity') || v.includes('exynos') || v.includes('kirin') ||
      v.includes('helio') || v.includes('unisoc')) return 'android';
  return 'windows';
}

const PM = {
  windows: { label: 'Windows',  color: '#3b82f6', bg: '#eff6ff' },
  mac:     { label: 'Mac',      color: '#be185d', bg: '#fdf2f8' },
  android: { label: 'Android',  color: '#16a34a', bg: '#f0fdf4' },
};

/* ── Shared row renderer ─────────────────────────────────────────── */
function SpecRow({ i, idx, busy, editId, editValue, setEditValue, setEditId, saveEdit, run, apiPath }) {
  return (
    <tr key={i.id} style={{
      borderBottom: '1px solid var(--border)',
      opacity: i.is_active ? 1 : 0.4,
      transition: 'background 0.1s',
    }}>
      <td style={{ padding: '8px 14px', color: 'var(--muted)', fontSize: 12, width: 28 }}>{idx + 1}</td>
      <td style={{ padding: '8px 14px' }}>
        {editId === i.id ? (
          <input
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            minLength={1} maxLength={120}
            autoFocus
            style={{ margin: 0, width: '100%', fontSize: 13 }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveEdit(i);
              if (e.key === 'Escape') setEditId(null);
            }}
          />
        ) : (
          <span style={{ fontWeight: 500, fontSize: 13 }}>{i.value}</span>
        )}
      </td>
      <td style={{ padding: '8px 14px', textAlign: 'center', width: 80 }}>
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          fontSize: 12, fontWeight: 500,
          color: i.is_active ? '#16a34a' : '#9ca3af',
        }}>
          <span style={{
            width: 6, height: 6, borderRadius: '50%',
            background: i.is_active ? '#22c55e' : '#d1d5db',
            flexShrink: 0,
          }} />
          {i.is_active ? 'Active' : 'Off'}
        </span>
      </td>
      <td style={{ padding: '8px 14px', textAlign: 'right', whiteSpace: 'nowrap', width: 120 }}>
        {editId === i.id ? (
          <span style={{ display: 'inline-flex', gap: 6 }}>
            <button className="ok sm" disabled={busy} onClick={() => saveEdit(i)}>Save</button>
            <button className="secondary sm" onClick={() => setEditId(null)}>Cancel</button>
          </span>
        ) : (
          <span style={{ display: 'inline-flex', gap: 6 }}>
            <button className="secondary sm" onClick={() => { setEditId(i.id); setEditValue(i.value); }}>Edit</button>
            <button
              type="button"
              className={`sm ${i.is_active ? 'secondary' : 'ok'}`}
              disabled={busy}
              onClick={() => run(
                () => api(apiPath(i.id), { method: 'PATCH', json: { is_active: !i.is_active } }),
                i.is_active ? `"${i.value}" disabled.` : `"${i.value}" enabled.`,
              )}
            >
              {i.is_active ? 'Disable' : 'Enable'}
            </button>
          </span>
        )}
      </td>
    </tr>
  );
}

const TH = ({ children, align = 'left' }) => (
  <th style={{
    padding: '7px 14px', textAlign: align, fontSize: 11, fontWeight: 700,
    color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em',
    borderBottom: '1px solid var(--border)', background: 'var(--bg)',
  }}>
    {children}
  </th>
);

/* ── KindCard ────────────────────────────────────────────────────── */
function KindCard({ kind, label, color, segregate }) {
  const { data, error, loading, reload } = useFetch(
    () => api(`/api/asset-specs?kind=${kind}&include_inactive=true`), [kind],
  );
  const [msg, setMsg]         = useState({ error: '', ok: '' });
  const [busy, setBusy]       = useState(false);
  const [value, setValue]     = useState('');
  const [q, setQ]             = useState('');
  const [tab, setTab]         = useState('all');
  const [editId, setEditId]   = useState(null);
  const [editValue, setEditValue] = useState('');

  const run = async (fn, ok) => {
    setMsg({ error: '', ok: '' });
    setBusy(true);
    try { await fn(); setMsg({ error: '', ok }); reload(); return true; }
    catch (e) { setMsg({ error: e.message, ok: '' }); return false; }
    finally { setBusy(false); }
  };

  const add = async (e) => {
    e.preventDefault();
    const trimmed = value.trim();
    const ok = await run(
      () => api('/api/asset-specs', { method: 'POST', json: { kind, value: trimmed } }),
      `"${trimmed}" added.`,
    );
    if (ok) { setValue(''); if (segregate) setTab(getPlatform(trimmed)); }
  };

  const saveEdit = async (item) => {
    if (editValue.trim() === item.value) return setEditId(null);
    const ok = await run(
      () => api(`/api/asset-specs/${item.id}`, { method: 'PATCH', json: { value: editValue.trim() } }),
      'Renamed.',
    );
    if (ok) setEditId(null);
  };

  const all     = data || [];
  const enabled = all.filter((i) => i.is_active).length;
  const total   = all.length;

  const counts = {
    all:     total,
    windows: all.filter((i) => getPlatform(i.value) === 'windows').length,
    mac:     all.filter((i) => getPlatform(i.value) === 'mac').length,
    android: all.filter((i) => getPlatform(i.value) === 'android').length,
  };

  const baseList = !segregate || tab === 'all'
    ? all
    : all.filter((i) => getPlatform(i.value) === tab);
  const list = baseList.filter((i) => i.value.toLowerCase().includes(q.trim().toLowerCase()));

  const detectedPlatform = segregate && value.trim() ? getPlatform(value) : null;
  const dp = detectedPlatform ? PM[detectedPlatform] : null;

  const PILL_TABS = [
    { key: 'all', label: 'All' },
    { key: 'windows', ...PM.windows },
    { key: 'mac',     ...PM.mac },
    { key: 'android', ...PM.android },
  ];

  return (
    <div style={{
      background: 'var(--card)',
      border: '1px solid var(--border)',
      borderRadius: 10,
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
    }}>
      {/* ── Header ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '12px 16px',
        borderBottom: `3px solid ${color}`,
        background: 'var(--card)',
      }}>
        <span style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 28, height: 28, borderRadius: 8,
          background: `${color}18`,
        }}>
          <Icon name="tag" size={14} style={{ color }} />
        </span>
        <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text)' }}>{label}</span>
        <span style={{
          marginLeft: 'auto',
          fontSize: 11, fontWeight: 600, color: 'var(--muted)',
        }}>
          {enabled} / {total} active
        </span>
      </div>

      {/* ── Add form ── */}
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)' }}>
        <form onSubmit={add} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required minLength={1} maxLength={120}
            placeholder={
              segregate && tab !== 'all'
                ? `Add ${PM[tab]?.label || ''} value…`
                : `Add ${label.toLowerCase()}…`
            }
            style={{ flex: 1, margin: 0, fontSize: 13 }}
          />
          {dp && (
            <span style={{
              fontSize: 11, fontWeight: 600, color: dp.color,
              background: dp.bg, padding: '3px 8px', borderRadius: 20,
              whiteSpace: 'nowrap', flexShrink: 0,
            }}>
              → {dp.label}
            </span>
          )}
          <button className="sm" disabled={busy || !value.trim()} style={{ flexShrink: 0 }}>
            + Add
          </button>
        </form>
      </div>

      {/* ── Platform tabs ── */}
      {segregate && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 3,
          padding: '6px 10px',
          borderBottom: '1px solid var(--border)',
          background: 'var(--bg)',
          overflowX: 'auto',
        }}>
          {PILL_TABS.map((t) => {
            const isActive = tab === t.key;
            const cnt = counts[t.key];
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                style={{
                  padding: '4px 12px',
                  borderRadius: 20,
                  border: isActive ? `1.5px solid ${t.color || color}` : '1.5px solid var(--border)',
                  background: isActive ? (t.bg || `${color}18`) : 'transparent',
                  color: isActive ? (t.color || color) : 'var(--text)',
                  fontWeight: isActive ? 700 : 600,
                  fontSize: 12, cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  whiteSpace: 'nowrap', flexShrink: 0,
                  transition: 'all 0.15s',
                }}
              >
                {t.label}
                <span style={{
                  fontSize: 10, fontWeight: 700, lineHeight: 1,
                  color: isActive ? (t.color || color) : 'var(--muted)',
                  background: isActive ? 'rgba(0,0,0,0.07)' : 'rgba(0,0,0,0.06)',
                  borderRadius: 20, padding: '1px 5px',
                }}>
                  {cnt}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* ── Search (full-width row) ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '6px 12px',
        borderBottom: '1px solid var(--border)',
        background: 'var(--bg)',
      }}>
        <Icon name="search" size={13} style={{ color: 'var(--muted)', flexShrink: 0 }} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={`Search ${label.toLowerCase()}…`}
          style={{
            flex: 1, border: 'none', outline: 'none',
            background: 'transparent', fontSize: 13,
            color: 'var(--text)', minWidth: 0,
          }}
        />
        {q && (
          <button
            type="button"
            onClick={() => setQ('')}
            style={{
              border: 'none', background: 'none', cursor: 'pointer',
              color: 'var(--muted)', fontSize: 16, lineHeight: 1, padding: '0 2px',
            }}
            title="Clear search"
          >
            ×
          </button>
        )}
      </div>

      <ErrorBox error={error || msg.error} />
      <Success message={msg.ok} />

      {/* ── Table ── */}
      <div style={{ flex: 1, overflowY: 'auto', overflowX: 'auto', maxHeight: 320 }}>
        {loading && !data ? (
          <Loading />
        ) : list.length === 0 ? (
          <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--muted)', fontSize: 13 }}>
            {q
              ? `No match for "${q}"`
              : tab !== 'all'
                ? `No ${PM[tab]?.label} values yet — add one above`
                : 'No values yet — add one above'}
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <TH>#</TH>
                <TH>Value</TH>
                <TH align="center">Status</TH>
                <TH align="right">Actions</TH>
              </tr>
            </thead>
            <tbody>
              {list.map((i, idx) => (
                <SpecRow
                  key={i.id}
                  i={i} idx={idx} busy={busy}
                  editId={editId} editValue={editValue}
                  setEditValue={setEditValue} setEditId={setEditId}
                  saveEdit={saveEdit} run={run}
                  apiPath={(id) => `/api/asset-specs/${id}`}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/* ── IT Brand Card ───────────────────────────────────────────────── */
function ITBrandCard() {
  const { data, error, loading, reload } = useFetch(
    () => api('/api/asset-brands?asset_category=it&include_inactive=true'), [],
  );
  const [msg, setMsg]         = useState({ error: '', ok: '' });
  const [busy, setBusy]       = useState(false);
  const [value, setValue]     = useState('');
  const [q, setQ]             = useState('');
  const [editId, setEditId]   = useState(null);
  const [editValue, setEditValue] = useState('');

  const run = async (fn, ok) => {
    setMsg({ error: '', ok: '' });
    setBusy(true);
    try { await fn(); setMsg({ error: '', ok }); reload(); return true; }
    catch (e) { setMsg({ error: e.message, ok: '' }); return false; }
    finally { setBusy(false); }
  };

  const add = async (e) => {
    e.preventDefault();
    const ok = await run(
      () => api('/api/asset-brands', { method: 'POST', json: { asset_category: 'it', value: value.trim() } }),
      `"${value.trim()}" added.`,
    );
    if (ok) setValue('');
  };

  const saveEdit = async (item) => {
    if (editValue.trim() === item.value) return setEditId(null);
    const ok = await run(
      () => api(`/api/asset-brands/${item.id}`, { method: 'PATCH', json: { value: editValue.trim() } }),
      'Renamed.',
    );
    if (ok) setEditId(null);
  };

  const color  = '#f59e0b';
  const all    = data || [];
  const list   = all.filter((i) => i.value.toLowerCase().includes(q.trim().toLowerCase()));
  const enabled = all.filter((i) => i.is_active).length;

  return (
    <div style={{
      background: 'var(--card)', border: '1px solid var(--border)',
      borderRadius: 10, overflow: 'hidden', display: 'flex', flexDirection: 'column',
      boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
    }}>
      {/* Header */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '12px 16px', borderBottom: `3px solid ${color}`,
        background: 'var(--card)',
      }}>
        <span style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 28, height: 28, borderRadius: 8, background: `${color}18`,
        }}>
          <Icon name="tag" size={14} style={{ color }} />
        </span>
        <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text)' }}>Brand</span>
        <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 600, color: 'var(--muted)' }}>
          {enabled} / {all.length} active
        </span>
      </div>

      {/* Add */}
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)' }}>
        <form onSubmit={add} style={{ display: 'flex', gap: 6 }}>
          <input value={value} onChange={(e) => setValue(e.target.value)}
            required minLength={1} maxLength={120}
            placeholder="Add brand… e.g. Dell, Apple, HP"
            style={{ flex: 1, margin: 0, fontSize: 13 }} />
          <button className="sm" disabled={busy || !value.trim()}>+ Add</button>
        </form>
      </div>

      {/* Search */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '6px 12px',
        borderBottom: '1px solid var(--border)', background: 'var(--bg)',
      }}>
        <Icon name="search" size={13} style={{ color: 'var(--muted)', flexShrink: 0 }} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search brands…"
          style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: 13, minWidth: 0 }} />
        {q && (
          <button type="button" onClick={() => setQ('')}
            style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: 16, lineHeight: 1, padding: '0 2px' }}
            title="Clear">×</button>
        )}
      </div>

      <ErrorBox error={error || msg.error} />
      <Success message={msg.ok} />

      <div style={{ flex: 1, overflowY: 'auto', overflowX: 'auto', maxHeight: 320 }}>
        {loading && !data ? <Loading /> : list.length === 0 ? (
          <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--muted)', fontSize: 13 }}>
            {q ? `No match for "${q}"` : 'No brands yet — add one above'}
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <TH>#</TH>
                <TH>Brand</TH>
                <TH align="center">Status</TH>
                <TH align="right">Actions</TH>
              </tr>
            </thead>
            <tbody>
              {list.map((i, idx) => (
                <SpecRow
                  key={i.id}
                  i={i} idx={idx} busy={busy}
                  editId={editId} editValue={editValue}
                  setEditValue={setEditValue} setEditId={setEditId}
                  saveEdit={saveEdit} run={run}
                  apiPath={(id) => `/api/asset-brands/${id}`}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/* ── Page ────────────────────────────────────────────────────────── */
export default function AssetSpecMaster() {
  return (
    <div className="ml-page">
      <div className="page-head">
        <div>
          <h1>IT Assets — Spec &amp; Brand Master</h1>
          <span className="muted">
            Manage pick-lists for IT asset fields. OS and Processor are
            split into <b>Windows</b>, <b>Mac</b> and <b>Android</b> tabs —
            values auto-classify by name when added.
          </span>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))', gap: 18 }}>
        {KINDS.map((k) => (
          <KindCard key={k.key} kind={k.key} label={k.label} color={k.color} segregate={!!k.segregate} />
        ))}
        <ITBrandCard />
      </div>

      <p className="muted small" style={{ marginTop: 14 }}>
        Disabled values are hidden from dropdowns but kept for existing assets.
      </p>
    </div>
  );
}
