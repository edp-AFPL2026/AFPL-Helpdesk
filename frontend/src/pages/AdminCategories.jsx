import { useState } from 'react';
import { api } from '../api.js';
import Icon from '../components/icons.jsx';
import { DepartmentSelect, ErrorBox, Loading, Success, useFetch } from '../components/ui.jsx';

function ConfirmDialog({ title, message, bullets, confirmLabel = 'Confirm', danger = false, onConfirm, onCancel }) {
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal" style={{ maxWidth: 420 }}>
        <h2 style={{ marginBottom: 10, fontSize: '1.1rem' }}>{title}</h2>
        {message && <p style={{ color: 'var(--muted)', fontSize: '.9rem', marginBottom: bullets ? 10 : 18 }}>{message}</p>}
        {bullets && (
          <ul style={{ margin: '0 0 18px', paddingLeft: 20, fontSize: '.88rem', color: 'var(--muted)', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {bullets.map((b, i) => <li key={i}>{b}</li>)}
          </ul>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
          <button type="button" className={danger ? 'danger' : ''} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

export default function AdminCategories() {
  const { data, error, loading, reload } = useFetch(() => api('/api/categories?include_inactive=true'), []);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [newDept, setNewDept] = useState('');
  const [newDays, setNewDays] = useState('');
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState(null); // { title, message, bullets, confirmLabel, danger, onConfirm }
  // per-item editing state
  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editDept, setEditDept] = useState('');
  const [editDays, setEditDays] = useState('');

  const ask = (opts) => new Promise((resolve) => {
    setConfirm({ ...opts, onConfirm: () => { setConfirm(null); resolve(true); }, onCancel: () => { setConfirm(null); resolve(false); } });
  });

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
    <>
    {confirm && <ConfirmDialog {...confirm} />}
    <div className="ml-page" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 64px)' }}>
      <div className="page-head" style={{ flexShrink: 0 }}>
        <div>
          <h1>Categories</h1>
          <span className="muted">A category is what a ticket is about, and also the kind of support a person handles</span>
        </div>
      </div>

      <div className="card ml-box" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div className="ml-bar" style={{ flexShrink: 0 }}>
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

        <div style={{ flex: 1, overflowY: 'auto', overscrollBehavior: 'contain', padding: '14px 14px 20px' }}>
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
          <ul className="ml-list" style={{ padding: 0 }}>
            {groups[dept].map((i) => (
              <li key={i.id} className={i.is_active ? '' : 'off'}>
                <div className="ml-name">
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
                    className="secondary sm"
                    title={i.requires_approval ? 'HOD approval required – click to disable' : 'No approval required – click to require HOD approval'}
                    style={{
                      color: i.requires_approval ? 'var(--primary, #3a609c)' : undefined,
                      borderColor: i.requires_approval ? 'var(--primary, #3a609c)' : undefined,
                      background: i.requires_approval ? 'rgba(58,96,156,.1)' : undefined,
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
                    className="secondary sm"
                    disabled={busy}
                    title={i.is_active ? 'Enabled — click to disable' : 'Disabled — click to enable'}
                    style={{
                      color: i.is_active ? 'var(--ok, #16a34a)' : 'var(--muted)',
                      borderColor: i.is_active ? 'var(--ok, #16a34a)' : 'var(--border)',
                    }}
                    onClick={async () => {
                      if (i.is_active) {
                        const yes = await ask({
                          title: `Disable "${i.name}"?`,
                          message: 'People can no longer pick it for new tickets. Existing tickets are not affected.',
                          confirmLabel: 'Disable',
                          danger: false,
                        });
                        if (!yes) return;
                      }
                      run(
                        () => api(`/api/categories/${i.id}`, { method: 'PATCH', json: { is_active: !i.is_active } }),
                        i.is_active ? `"${i.name}" is disabled.` : `"${i.name}" is enabled again.`
                      );
                    }}
                  >
                    {i.is_active ? '● Enabled' : '○ Disabled'}
                  </button>
                  <button
                    type="button"
                    className="danger sm"
                    disabled={busy}
                    title="Permanently delete this category"
                    onClick={async () => {
                      const yes = await ask({
                        title: `Delete "${i.name}"?`,
                        message: 'This action cannot be undone.',
                        bullets: [
                          'All support-team assignments for this category will be removed.',
                          'Existing closed tickets keep the category name as a label.',
                          'Open tickets must be closed or reassigned first.',
                        ],
                        confirmLabel: 'Yes, Delete',
                        danger: true,
                      });
                      if (!yes) return;
                      run(
                        () => api(`/api/categories/${i.id}`, { method: 'DELETE' }),
                        `"${i.name}" has been permanently deleted.`
                      );
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
          </div>
            );
          })
        )}
        <div className="muted small" style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
          Nothing is deleted. Switch one off to hide it from the pick-lists; existing records keep it.
          The <b>days</b> field sets how many days after submission the target date is auto-calculated.
        </div>
        </div>{/* end scroll area */}
      </div>
    </div>
    </>
  );
}
