import { useState } from 'react';
import { api } from '../api.js';
import Icon from '../components/icons.jsx';
import { DepartmentSelect, ErrorBox, Loading, Success, useFetch } from '../components/ui.jsx';

export default function AdminCategories() {
  const { data, error, loading, reload } = useFetch(() => api('/api/categories?include_inactive=true'), []);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [newDept, setNewDept] = useState('');
  const [newDays, setNewDays] = useState('');
  const [q, setQ] = useState('');
  // per-item editing state
  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editDept, setEditDept] = useState('');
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
        json: { name: name.trim(), department: newDept, default_resolution_days: newDays ? Number(newDays) : null },
      }),
      `"${name.trim()}" added to ${newDept}. Now give it to a support member under Users → Support team.`
    );
    if (ok) { setName(''); setNewDept(''); setNewDays(''); }
  };

  const saveEdit = async (item) => {
    const sameName = editName.trim() === item.name;
    const sameDept = editDept === item.department;
    const sameDays = (editDays === '' ? null : Number(editDays)) === (item.default_resolution_days ?? null);
    if (sameName && sameDept && sameDays) return setEditId(null);
    const patch = {};
    if (!sameName) patch.name = editName.trim();
    if (!sameDept) patch.department = editDept;
    if (!sameDays) patch.default_resolution_days = editDays ? Number(editDays) : null;
    const ok = await run(
      () => api(`/api/categories/${item.id}`, { method: 'PATCH', json: patch }),
      sameName ? 'Category updated.' : `Renamed to "${editName.trim()}". Existing tickets and support members follow the new name.`
    );
    if (ok) setEditId(null);
  };

  const list = (data || []).filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
  const enabled = (data || []).filter((i) => i.is_active).length;

  const groups = {};
  for (const i of list) {
    const dept = i.department || 'IT';
    (groups[dept] = groups[dept] || []).push(i);
  }
  const deptNames = Object.keys(groups).sort((a, b) => (a === 'IT' ? -1 : b === 'IT' ? 1 : a.localeCompare(b)));

  const DEPT_COLORS = [
    ['#3a609c', '#5b82c4'], ['#15803d', '#22c55e'], ['#b45309', '#f59e0b'],
    ['#a21caf', '#d946ef'], ['#0e7490', '#06b6d4'], ['#be123c', '#f43f5e'],
  ];
  const deptColor = (dept) => {
    let h = 0;
    for (let i = 0; i < dept.length; i++) h = (h * 31 + dept.charCodeAt(i)) >>> 0;
    return DEPT_COLORS[h % DEPT_COLORS.length];
  };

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
            <div className="field" style={{ margin: 0, flex: '0 0 170px' }}>
              <DepartmentSelect value={newDept} onChange={(e) => setNewDept(e.target.value)} />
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
            <button disabled={busy || !name.trim() || !newDept}>Add</button>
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
          deptNames.map((dept) => {
            const [dark, light] = deptColor(dept);
            return (
          <div key={dept} className="ml-dept-group" style={{ marginBottom: 22 }}>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '9px 14px', margin: '0 0 10px', borderRadius: 10,
              background: `linear-gradient(135deg, ${dark}, ${light})`,
              boxShadow: `0 2px 8px ${dark}33`,
            }}>
              <span style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: 26, height: 26, borderRadius: 8, background: 'rgba(255,255,255,.22)', flex: '0 0 auto',
                color: '#fff',
              }}>
                <Icon name="building" size={15} />
              </span>
              <span style={{ color: '#fff', fontWeight: 700, fontSize: '.95rem', letterSpacing: '.01em' }}>
                {dept}
              </span>
              <span style={{
                marginLeft: 'auto', color: '#fff', fontSize: '.72rem', fontWeight: 600,
                background: 'rgba(255,255,255,.22)', padding: '3px 10px', borderRadius: 999,
              }}>
                {groups[dept].length} categor{groups[dept].length === 1 ? 'y' : 'ies'}
              </span>
            </div>
          <ul className="ml-list">
            {groups[dept].map((i) => (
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
                      <div style={{ flex: '0 0 170px' }}>
                        <DepartmentSelect value={editDept} onChange={(e) => setEditDept(e.target.value)} current={i.department} />
                      </div>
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
                    <button className="secondary sm" onClick={() => { setEditId(i.id); setEditName(i.name); setEditDept(i.department); setEditDays(i.default_resolution_days ?? ''); }}>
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
          </div>
            );
          })
        )}
      </div>
      <div className="muted small" style={{ marginTop: 10 }}>
        Nothing is deleted. Switch one off to hide it from the pick-lists; existing records keep it.
        The <b>days</b> field sets how many days after submission the target date is auto-calculated.
      </div>
    </div>
  );
}
