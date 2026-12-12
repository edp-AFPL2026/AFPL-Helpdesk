import { useState } from 'react';
import { api } from '../api.js';
import Icon from '../components/icons.jsx';
import { ErrorBox, Loading, Success, useFetch } from '../components/ui.jsx';

const CATEGORIES = [
  { key: 'non_it', label: 'Non-IT / Machine Brands', color: '#43a047' },
];

function CategoryCard({ cat, label, color }) {
  const { data, error, loading, reload } = useFetch(
    () => api(`/api/asset-brands?asset_category=${cat}&include_inactive=true`),
    [cat],
  );
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState('');
  const [q, setQ] = useState('');
  const [editId, setEditId] = useState(null);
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
      () => api('/api/asset-brands', { method: 'POST', json: { asset_category: cat, value: value.trim() } }),
      `"${value.trim()}" added.`,
    );
    if (ok) setValue('');
  };

  const saveEdit = async (item) => {
    if (editValue.trim() === item.value) return setEditId(null);
    const ok = await run(
      () => api(`/api/asset-brands/${item.id}`, { method: 'PATCH', json: { value: editValue.trim() } }),
      `Renamed.`,
    );
    if (ok) setEditId(null);
  };

  const list = (data || []).filter((i) => i.value.toLowerCase().includes(q.trim().toLowerCase()));
  const enabled = (data || []).filter((i) => i.is_active).length;
  const total   = (data || []).length;

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 0, padding: 0, overflow: 'hidden' }}>
      {/* Header */}
      <div style={{ background: color, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <Icon name="tag" size={16} style={{ color: '#fff', opacity: 0.85 }} />
        <span style={{ fontWeight: 700, color: '#fff', fontSize: 15 }}>{label}</span>
        <span style={{ marginLeft: 'auto', background: 'rgba(255,255,255,0.22)', borderRadius: 20, padding: '2px 10px', fontSize: 12, color: '#fff', fontWeight: 600 }}>
          {enabled}/{total}
        </span>
      </div>

      {/* Add form */}
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)' }}>
        <form onSubmit={add} style={{ display: 'flex', gap: 6 }}>
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required minLength={1} maxLength={120}
            placeholder={`Add brand… e.g. ${cat === 'it' ? 'Dell, Lenovo' : 'Siemens, Bosch'}`}
            style={{ flex: 1, margin: 0 }}
          />
          <button className="sm" disabled={busy || !value.trim()}>Add</button>
        </form>
      </div>

      {/* Search */}
      <div style={{ padding: '7px 14px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 6 }}>
        <Icon name="search" size={14} style={{ color: 'var(--muted)' }} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search…"
          style={{ flex: 1, margin: 0, border: 'none', outline: 'none', background: 'transparent', fontSize: 13 }}
        />
      </div>

      <ErrorBox error={error || msg.error} />
      <Success message={msg.ok} />

      {/* Table */}
      <div style={{ flex: 1, overflowY: 'auto', maxHeight: 360 }}>
        {loading && !data ? (
          <Loading />
        ) : list.length === 0 ? (
          <div className="empty" style={{ padding: '20px 14px', fontSize: 13 }}>
            {q ? `No brand matches "${q}".` : 'No brands yet — add one above.'}
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: 'var(--bg)' }}>
                <th style={{ padding: '6px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--muted)', borderBottom: '1px solid var(--border)' }}>#</th>
                <th style={{ padding: '6px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--muted)', borderBottom: '1px solid var(--border)' }}>Brand</th>
                <th style={{ padding: '6px 14px', textAlign: 'center', fontWeight: 600, color: 'var(--muted)', borderBottom: '1px solid var(--border)' }}>Status</th>
                <th style={{ padding: '6px 14px', textAlign: 'right', fontWeight: 600, color: 'var(--muted)', borderBottom: '1px solid var(--border)' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((i, idx) => (
                <tr key={i.id} style={{ opacity: i.is_active ? 1 : 0.45, borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '7px 14px', color: 'var(--muted)', width: 32 }}>{idx + 1}</td>
                  <td style={{ padding: '7px 14px' }}>
                    {editId === i.id ? (
                      <input
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        minLength={1} maxLength={120}
                        autoFocus
                        style={{ margin: 0, width: '100%' }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveEdit(i);
                          if (e.key === 'Escape') setEditId(null);
                        }}
                      />
                    ) : (
                      <span style={{ fontWeight: 500 }}>{i.value}</span>
                    )}
                  </td>
                  <td style={{ padding: '7px 14px', textAlign: 'center' }}>
                    <span style={{
                      display: 'inline-block', padding: '2px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600,
                      background: i.is_active ? '#e8f5e9' : '#fafafa',
                      color: i.is_active ? '#2e7d32' : '#888',
                      border: `1px solid ${i.is_active ? '#a5d6a7' : '#ddd'}`,
                    }}>
                      {i.is_active ? 'Active' : 'Disabled'}
                    </span>
                  </td>
                  <td style={{ padding: '7px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {editId === i.id ? (
                      <>
                        <button className="ok sm" disabled={busy} onClick={() => saveEdit(i)} style={{ marginRight: 4 }}>Save</button>
                        <button className="secondary sm" onClick={() => setEditId(null)}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <button className="secondary sm" onClick={() => { setEditId(i.id); setEditValue(i.value); }} style={{ marginRight: 4 }}>Edit</button>
                        <button
                          type="button"
                          className={`sm ${i.is_active ? 'secondary' : 'ok'}`}
                          disabled={busy}
                          onClick={() => run(
                            () => api(`/api/asset-brands/${i.id}`, { method: 'PATCH', json: { is_active: !i.is_active } }),
                            i.is_active ? `"${i.value}" disabled.` : `"${i.value}" enabled.`,
                          )}
                        >
                          {i.is_active ? 'Disable' : 'Enable'}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default function AssetBrandMaster() {
  return (
    <div className="ml-page">
      <div className="page-head">
        <div>
          <h1>Non-IT Assets — Brand Master</h1>
          <span className="muted">
            Brand pick-list for Foundry Machines and Office Equipment.
            IT asset brands are managed under the IT Assets section.
          </span>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(420px, 1fr))', gap: 20 }}>
        {CATEGORIES.map((c) => (
          <CategoryCard key={c.key} cat={c.key} label={c.label} color={c.color} />
        ))}
      </div>

      <div className="muted small" style={{ marginTop: 14 }}>
        Disabled brands are hidden from dropdowns but kept for existing assets. Use Enable to restore them.
      </div>
    </div>
  );
}
