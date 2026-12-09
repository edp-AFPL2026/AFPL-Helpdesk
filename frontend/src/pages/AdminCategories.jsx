import { useState } from 'react';
import { api } from '../api.js';
import Icon from '../components/icons.jsx';
import { ErrorBox, Loading, Success, useFetch } from '../components/ui.jsx';

export default function AdminCategories() {
  const { data, error, loading, reload } = useFetch(() => api('/api/categories?include_inactive=true'), []);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [newDays, setNewDays] = useState('');
  const [q, setQ] = useState('');
  // per-item editing state
  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editDays, setEditDays] = useState('');

  const run = async (fn, ok) => {
    setMsg({ error: '', ok: '' });
    setBusy(true);
    try {
      await fn();
      setMsg({ error: '', ok });
      reload();
      return true;
    } catch (e) {
      setMsg({ error: e.message, ok: '' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e) => {
    e.preventDefault();
    const ok = await run(
      () => api('/api/categories', {
        method: 'POST',
        json: { name: name.trim(), default_resolution_days: newDays ? Number(newDays) : null },
      }),
      `"${name.trim()}" added. Now give it to a support member under Users → Support team.`
    );
    if (ok) { setName(''); setNewDays(''); }
  };

  const saveEdit = async (item) => {
    const sameName = editName.trim() === item.name;
    const sameDays = (editDays === '' ? null : Number(editDays)) === (item.default_resolution_days ?? null);
    if (sameName && sameDays) return setEditId(null);
    const patch = {};
    if (!sameName) patch.name = editName.trim();
    if (!sameDays) patch.default_resolution_days = editDays ? Number(editDays) : null;
    const ok = await run(
      () => api(`/api/categories/${item.id}`, { method: 'PATCH', json: patch }),
      sameName ? 'Resolution days updated.' : `Renamed to "${editName.trim()}". Existing tickets and support members follow the new name.`
    );
    if (ok) setEditId(null);
  };

  const list = (data || []).filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
  const enabled = (data || []).filter((i) => i.is_active).length;

  return (
    <div className="ml-page">
      <div className="page-head">
        <div>
          <h1>Categories</h1>
          <span className="muted">A category is what a ticket is about, and also the kind of support a person handles</span>
        </div>
      </div>

      <div className="card ml-box">
        <div className="ml-bar">
          <form className="ml-add" onSubmit={add} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field" style={{ margin: 0, flex: '1 1 160px' }}>
              <input
                aria-label="New category name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required minLength={2} maxLength={40}
                placeholder="New category name"
              />
            </div>
            <div className="field" style={{ margin: 0, flex: '0 0 130px' }}>
              <input
                type="number"
                min={1} max={365}
                value={newDays}
                onChange={(e) => setNewDays(e.target.value)}
                placeholder="Days to resolve"
                title="Default resolution days (optional)"
              />
            </div>
            <button disabled={busy || !name.trim()}>Add</button>
          </form>
          <div className="ml-search">
            <Icon name="search" size={16} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" aria-label="Search categories" />
          </div>
          <span className="ml-count">
            {enabled} enabled{(data || []).length - enabled > 0 ? ` · ${(data || []).length - enabled} disabled` : ''}
          </span>
        </div>

        <ErrorBox error={error || msg.error} />
        <Success message={msg.ok} />

        {loading && !data ? (
          <Loading />
        ) : list.length === 0 ? (
          <div className="empty">{q ? `No category matches "${q}".` : 'No categories yet.'}</div>
        ) : (
          <ul className="ml-list">
            {list.map((i) => (
              <li key={i.id} className={i.is_active ? '' : 'off'}>
                <div className="ml-name" style={{ flex: 1, minWidth: 0 }}>
                  {editId === i.id ? (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        minLength={2} maxLength={40}
                        autoFocus
                        style={{ flex: '1 1 140px' }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveEdit(i);
                          if (e.key === 'Escape') setEditId(null);
                        }}
                      />
                      <input
                        type="number"
                        min={1} max={365}
                        value={editDays}
                        onChange={(e) => setEditDays(e.target.value)}
                        placeholder="Days"
                        style={{ width: 80 }}
                        title="Default resolution days"
                      />
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <b title={i.name}>{i.name}</b>
                      {i.default_resolution_days && (
                        <span className="chip" style={{ fontSize: '.72rem', background: 'rgba(58,96,156,.09)', color: 'var(--primary,#3a609c)' }}>
                          {i.default_resolution_days}d
                        </span>
                      )}
                    </div>
                  )}
                  {!editId === i.id && i.is_active && i.support_count === 0 && (
                    <span className="ml-warn" title="No support member handles this yet">⚠ No support member handles this yet</span>
                  )}
                </div>
                <div className="ml-actions">
                  {editId === i.id ? (
                    <>
                      <button className="ok sm" disabled={busy} onClick={() => saveEdit(i)}>Save</button>
                      <button className="secondary sm" onClick={() => setEditId(null)}>Cancel</button>
                    </>
                  ) : (
                    <button className="secondary sm" onClick={() => { setEditId(i.id); setEditName(i.name); setEditDays(i.default_resolution_days ?? ''); }}>
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    title={i.requires_approval ? 'HOD approval required – click to disable' : 'No approval required – click to require HOD approval'}
                    style={{
                      fontSize: '.72rem', padding: '2px 8px', borderRadius: 10, fontWeight: 600,
                      border: i.requires_approval ? '1.5px solid var(--primary, #3a609c)' : '1.5px solid var(--border)',
                      background: i.requires_approval ? 'rgba(58,96,156,.1)' : 'transparent',
                      color: i.requires_approval ? 'var(--primary, #3a609c)' : 'var(--text, #6b7280)',
                      cursor: 'pointer',
                    }}
                    disabled={busy}
                    onClick={() => run(
                      () => api(`/api/categories/${i.id}`, { method: 'PATCH', json: { requires_approval: !i.requires_approval } }),
                      i.requires_approval
                        ? `"${i.name}" no longer requires HOD approval.`
                        : `"${i.name}" now requires HOD approval.`
                    )}
                  >
                    {i.requires_approval ? 'Approval ON' : 'Approval OFF'}
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={i.is_active}
                    aria-label={`${i.is_active ? 'Disable' : 'Enable'} ${i.name}`}
                    title={i.is_active ? 'Enabled – click to disable' : 'Disabled – click to enable'}
                    className={`ml-sw ${i.is_active ? 'on' : ''}`}
                    disabled={busy}
                    onClick={() => {
                      if (i.is_active && !window.confirm(`Disable the category "${i.name}"?\n\nPeople can no longer pick it for new tickets. Existing tickets keep it.`)) return;
                      run(
                        () => api(`/api/categories/${i.id}`, { method: 'PATCH', json: { is_active: !i.is_active } }),
                        i.is_active ? `"${i.name}" is disabled.` : `"${i.name}" is enabled again.`
                      );
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="muted small" style={{ marginTop: 10 }}>
        Nothing is deleted. Switch one off to hide it from the pick-lists; existing records keep it.
        The <b>days</b> field sets how many days after submission the target date is auto-calculated.
      </div>
    </div>
  );
}
