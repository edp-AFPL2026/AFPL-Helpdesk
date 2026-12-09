import { useState } from 'react';
import { ErrorBox, Loading, Success } from './ui.jsx';
import Icon from './icons.jsx';

/**
 * Admin page for a simple managed list (departments, categories): add, rename, enable / disable.
 * Shows a summary strip, a search box and one card per item.
 *   meta(item)  -> [[label, value], ...]   small facts on each card
 *   note(item)  -> string | null           a warning line on the card
 */
export default function MasterList({
  title, subtitle, icon, noun, placeholder, hint, items, loading, error, msg, busy,
  onAdd, onRename, onToggle, onApprovalToggle = null, meta = () => [], note = () => null, maxLength = 120, extraStat = null,
}) {
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState('');

  const plural = noun.endsWith('y') ? `${noun.slice(0, -1)}ies` : `${noun}s`;
  const list = (items || []).filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
  const enabled = (items || []).filter((i) => i.is_active).length;

  const add = async (e) => {
    e.preventDefault();
    if (await onAdd(name.trim())) setName('');
  };
  const save = async (i) => {
    if (editName.trim() === i.name) return setEditId(null);
    if (await onRename(i, editName.trim())) setEditId(null);
  };

  return (
    <div className="ml-page">
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <span className="muted">{subtitle}</span>
        </div>
      </div>

      <div className="card ml-box">
        <div className="ml-bar">
          <form className="ml-add" onSubmit={add}>
            <input id="ml-new" aria-label={`New ${noun} name`} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={maxLength} placeholder={`New ${noun} name`} />
            <button disabled={busy || !name.trim()}>Add</button>
          </form>
          <div className="ml-search">
            <Icon name="search" size={16} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" aria-label={`Search ${plural}`} />
          </div>
          <span className="ml-count">
            {enabled} enabled{(items || []).length - enabled > 0 ? ` · ${(items || []).length - enabled} disabled` : ''}
          </span>
        </div>

        <ErrorBox error={error || msg.error} />
        <Success message={msg.ok} />

        {loading && !items ? (
          <Loading />
        ) : list.length === 0 ? (
          <div className="empty">{q ? `No ${noun} matches "${q}".` : `No ${plural} yet.`}</div>
        ) : (
          <ul className="ml-list">
            {list.map((i) => (
              <li key={i.id} className={i.is_active ? '' : 'off'}>
                <div className="ml-name">
                  {editId === i.id ? (
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      minLength={2}
                      maxLength={maxLength}
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') save(i);
                        if (e.key === 'Escape') setEditId(null);
                      }}
                    />
                  ) : (
                    <b title={i.name}>{i.name}</b>
                  )}
                  {note(i) && <span className="ml-warn" title={note(i)}>⚠ {note(i)}</span>}
                </div>
                <div className="ml-actions">
                  {editId === i.id ? (
                    <>
                      <button className="ok sm" disabled={busy} onClick={() => save(i)}>Save</button>
                      <button className="secondary sm" onClick={() => setEditId(null)}>Cancel</button>
                    </>
                  ) : (
                    <button className="secondary sm" onClick={() => { setEditId(i.id); setEditName(i.name); }}>Rename</button>
                  )}
                  {onApprovalToggle && (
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
                      onClick={() => onApprovalToggle(i)}
                    >
                      {i.requires_approval ? 'Approval ON' : 'Approval OFF'}
                    </button>
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={i.is_active}
                    aria-label={`${i.is_active ? 'Disable' : 'Enable'} ${i.name}`}
                    title={i.is_active ? 'Enabled – click to disable' : 'Disabled – click to enable'}
                    className={`ml-sw ${i.is_active ? 'on' : ''}`}
                    disabled={busy}
                    onClick={() => onToggle(i)}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="muted small" style={{ marginTop: 10 }}>
        Nothing is deleted. Switch one off to hide it from the pick-lists; existing records keep it.
      </div>
    </div>
  );
}
