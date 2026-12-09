import { useEffect, useState } from 'react';
import { Badge, Breadcrumb, ErrorBox, Loading, Success, fmtDay, useFetch } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';

const TYPE_LABEL = {
  perpetual: 'Perpetual', subscription: 'Subscription', volume: 'Volume',
  oem: 'OEM', enterprise: 'Enterprise', trial: 'Trial',
};
const SCOPE_LABEL = { per_user: 'Per-user', per_device: 'Per-device' };

function statusBadge(lic) {
  if (lic.is_expired) return ['Expired', 'bk-rejected'];
  if (lic.is_expiring_soon) return ['Expiring soon', 'bk-pending'];
  return ['Active', 'bk-approved'];
}

function ExpiryChip({ lic }) {
  if (!lic.expiry_date) return <span className="muted small">Never</span>;
  const color = lic.is_expired
    ? 'var(--danger,#c0392b)'
    : lic.is_expiring_soon
    ? 'var(--warning,#e67e22)'
    : undefined;
  return (
    <span style={{ color }}>
      {fmtDay(lic.expiry_date)}
      {lic.days_to_expiry != null && !lic.is_expired && (
        <span className="muted small"> ({lic.days_to_expiry}d)</span>
      )}
    </span>
  );
}

/* Inline confirmation bubble — shown next to a co-user when user clicks Remove */
function ConfirmRemove({ name, onConfirm, onCancel, busy }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
      background: 'var(--danger-soft,#fdf0ef)', border: '1px solid var(--danger,#c0392b)',
      borderRadius: 8, padding: '6px 10px', fontSize: 12,
    }}>
      <span style={{ color: 'var(--danger,#c0392b)', fontWeight: 600, flex: '1 1 auto' }}>
        Remove <b>{name}</b>?
      </span>
      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          style={{
            background: 'var(--danger,#c0392b)', color: '#fff', border: 'none',
            borderRadius: 5, padding: '4px 12px', cursor: 'pointer', fontSize: 12, fontWeight: 600,
          }}
        >
          {busy ? '…' : 'Yes, remove'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          style={{
            background: 'var(--surface,#fff)', border: '1px solid var(--border,#dde3ef)',
            borderRadius: 5, padding: '4px 12px', cursor: 'pointer', fontSize: 12, fontWeight: 500,
            color: 'var(--text)',
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Inline co-user manager — only for primary per_user licenses */
function CoUserPanel({ lic, onSaved, userDept, currentUserId }) {
  const [open, setOpen]           = useState(false);
  const [search, setSearch]       = useState('');
  const [selected, setSelected]   = useState(() => (lic.co_users || []).map((u) => u.id));
  const [busy, setBusy]           = useState(false);
  const [err, setErr]             = useState('');
  const [allUsers, setAllUsers]   = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [confirmId, setConfirmId] = useState(null); // id of co-user pending removal confirm

  /* Fetch user list when panel opens */
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingUsers(true);
    api('/api/licenses/users')
      .then((d) => { if (!cancelled) setAllUsers(Array.isArray(d) ? d : []); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoadingUsers(false); });
    return () => { cancelled = true; };
  }, [open]);

  /* Sync selected when lic prop updates after parent reload */
  useEffect(() => {
    setSelected((lic.co_users || []).map((u) => u.id));
  }, [lic.co_users]);

  const filtered = allUsers.filter((u) => {
    if (u.id === currentUserId) return false;
    if (userDept && (u.department || '').toLowerCase() !== (userDept || '').toLowerCase()) return false;
    const q = search.toLowerCase();
    return !q || u.name.toLowerCase().includes(q);
  });

  const toggle = (id) =>
    setSelected((s) => s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);

  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api(`/api/licenses/${lic.id}/my-co-users`, {
        method: 'PATCH', json: { also_used_by: selected },
      });
      setOpen(false);
      onSaved();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmRemove = async (removeId) => {
    setBusy(true); setErr('');
    try {
      const remaining = (lic.co_users || []).filter((u) => u.id !== removeId).map((u) => u.id);
      await api(`/api/licenses/${lic.id}/my-co-users`, {
        method: 'PATCH', json: { also_used_by: remaining },
      });
      setConfirmId(null);
      onSaved();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const currentCoUsers = lic.co_users || [];

  return (
    <div>
      {/* ── co-users display ── */}
      <div>
        <div>
          {currentCoUsers.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{
                fontSize: 12, color: 'var(--muted,#888)',
                background: 'var(--hover,rgba(0,0,0,.04))', borderRadius: 10,
                padding: '2px 10px',
              }}>
                Only you
              </span>
              <button
                type="button"
                className="secondary sm"
                style={{ whiteSpace: 'nowrap' }}
                onClick={() => { setSearch(''); setSelected([]); setConfirmId(null); setOpen((v) => !v); }}
              >
                {open ? '✕ Close' : '+ Add co-users'}
              </button>
            </div>
          ) : (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <span className="muted small">Also used by:</span>
                <button
                  type="button"
                  className="secondary sm"
                  style={{ whiteSpace: 'nowrap' }}
                  onClick={() => {
                    if (!open) {
                      setSearch('');
                      setSelected((lic.co_users || []).map((u) => u.id));
                      setConfirmId(null);
                    }
                    setOpen((v) => !v);
                  }}
                >
                  {open ? '✕ Close' : '✏ Edit'}
                </button>
              </div>
              {/* fixed height, scrollable if chips overflow */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 90, overflowY: 'auto', scrollbarWidth: 'thin' }}>
                {currentCoUsers.map((u) => (
                  <div key={u.id}>
                    {confirmId !== u.id && (
                      <div style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        background: 'var(--accent-soft,#e8f0fe)', borderRadius: 20,
                        padding: '4px 8px 4px 12px', fontSize: 13,
                      }}>
                        <span style={{ fontWeight: 500 }}>{u.name}</span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmId(u.id)}
                          title={`Remove ${u.name}`}
                          style={{
                            background: 'rgba(58,96,156,.15)', border: 'none', borderRadius: '50%',
                            width: 18, height: 18, cursor: 'pointer', display: 'flex',
                            alignItems: 'center', justifyContent: 'center',
                            color: 'var(--accent,#3a609c)', fontSize: 10, fontWeight: 700,
                            padding: 0, lineHeight: 1, flexShrink: 0,
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {/* Confirm bubble rendered outside the scrollable chip list so it's never clipped */}
              {confirmId && (() => {
                const u = currentCoUsers.find((x) => x.id === confirmId);
                return u ? (
                  <div style={{ marginTop: 8 }}>
                    <ConfirmRemove
                      name={u.name}
                      busy={busy}
                      onConfirm={() => confirmRemove(u.id)}
                      onCancel={() => setConfirmId(null)}
                    />
                  </div>
                ) : null;
              })()}
            </div>
          )}
        </div>
      </div>

      {err && !open && (
        <div style={{ color: 'var(--danger,#c0392b)', fontSize: '.8rem', marginTop: 5 }}>{err}</div>
      )}

      {/* ── picker panel ── */}
      {open && (
        <div style={{
          marginTop: 10, border: '1px solid var(--accent,#3a609c)',
          borderRadius: 10, padding: 14,
          background: 'var(--hover,rgba(58,96,156,.04))',
          boxShadow: '0 2px 8px rgba(0,0,0,.07)',
        }}>
          {/* header */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <div style={{
              width: 28, height: 28, borderRadius: '50%',
              background: 'var(--accent,#3a609c)', color: '#fff',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 14, flexShrink: 0,
            }}>👥</div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '.9rem' }}>Manage Co-users</div>
              {userDept && (
                <div className="muted small">Colleagues from <b>{userDept}</b></div>
              )}
            </div>
          </div>

          <input
            placeholder={`Search${userDept ? ` in ${userDept}` : ' users'}…`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ marginBottom: 8, width: '100%', boxSizing: 'border-box' }}
          />

          <div style={{
            maxHeight: 156, overflowY: 'auto',
            border: '1px solid var(--border)', borderRadius: 8,
            background: 'var(--card,#fff)',
            scrollbarWidth: 'thin',
          }}>
            {loadingUsers && (
              <div className="muted small" style={{ padding: '10px 12px' }}>Loading users…</div>
            )}
            {!loadingUsers && filtered.length === 0 && (
              <div className="muted small" style={{ padding: '10px 12px' }}>No users found.</div>
            )}
            {filtered.map((u) => {
              const checked = selected.includes(u.id);
              return (
                <label
                  key={u.id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 12px', cursor: 'pointer',
                    borderBottom: '1px solid var(--border)',
                    background: checked ? 'var(--accent-soft,#e8f0fe)' : '',
                    transition: 'background .1s',
                  }}
                >
                  <input type="checkbox" checked={checked} onChange={() => toggle(u.id)} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{u.name}</div>
                    {u.department && (
                      <div className="muted small">{u.department}</div>
                    )}
                  </div>
                  {checked && (
                    <span style={{
                      fontSize: 10, fontWeight: 700, color: 'var(--accent,#3a609c)',
                      background: 'var(--accent-soft,#e8f0fe)', borderRadius: 10,
                      padding: '1px 7px', border: '1px solid var(--accent,#3a609c)',
                    }}>Selected</span>
                  )}
                </label>
              );
            })}
          </div>

          <div style={{ margin: '8px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="muted small">
              {selected.length === 0
                ? 'No co-users selected'
                : `${selected.length} co-user${selected.length !== 1 ? 's' : ''} selected`}
            </span>
            {selected.length > 0 && (
              <button
                type="button"
                className="secondary sm"
                onClick={() => setSelected([])}
                style={{ fontSize: 11 }}
              >
                Clear all
              </button>
            )}
          </div>

          {err && (
            <div style={{
              color: 'var(--danger,#c0392b)', fontSize: '.82rem',
              background: 'var(--danger-soft,#fdf0ef)', borderRadius: 6,
              padding: '6px 10px', marginBottom: 8,
            }}>{err}</div>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              disabled={busy}
              onClick={save}
              style={{ flex: 1 }}
            >
              {busy ? 'Saving…' : '💾 Save co-users'}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── License card (single license, displayed as a card not a table row) ── */
function LicenseCard({ lic, showCoUsers, onSaved, userDept, currentUserId }) {
  const [statusLabel, statusKind] = statusBadge(lic);
  return (
    <div style={{
      border: '1px solid var(--border)', borderRadius: 10,
      padding: 16, background: 'var(--card,#fff)',
      boxShadow: '0 1px 4px rgba(0,0,0,.06)',
      display: 'flex', flexDirection: 'column', gap: 10,
    }}>
      {/* top row */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        {/* icon + name */}
        <div style={{
          width: 42, height: 42, borderRadius: 10, flexShrink: 0,
          background: 'linear-gradient(135deg,var(--accent,#3a609c),#5b8de3)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 20, color: '#fff',
        }}>🔑</div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: '1rem', lineHeight: 1.2 }}>{lic.name}</div>
          {lic.version && <div className="muted small">v{lic.version}</div>}
          <div className="muted small" style={{ fontFamily: 'monospace', marginTop: 1 }}>{lic.code}</div>
        </div>

        <Badge kind={statusKind}>{statusLabel}</Badge>
      </div>

      {/* meta row */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {lic.publisher && (
          <span style={{
            fontSize: 12, background: 'var(--hover,rgba(0,0,0,.05))',
            borderRadius: 20, padding: '2px 10px', fontWeight: 500,
          }}>{lic.publisher}</span>
        )}
        <span style={{
          fontSize: 12, background: 'var(--hover,rgba(0,0,0,.05))',
          borderRadius: 20, padding: '2px 10px',
        }}>{TYPE_LABEL[lic.license_type] || lic.license_type}</span>
        <span style={{
          fontSize: 12, background: 'var(--hover,rgba(0,0,0,.05))',
          borderRadius: 20, padding: '2px 10px',
        }}>{SCOPE_LABEL[lic.scope] || lic.scope}</span>
      </div>

      {/* expiry */}
      <div style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
        <span className="muted small">Expiry:</span>
        <ExpiryChip lic={lic} />
      </div>

      {/* co-users or assigned-to */}
      <div style={{
        borderTop: '1px solid var(--border)', paddingTop: 10, marginTop: 2,
      }}>
        {showCoUsers && lic.can_share ? (
          <CoUserPanel
            lic={lic}
            onSaved={onSaved}
            userDept={userDept}
            currentUserId={currentUserId}
          />
        ) : showCoUsers && !lic.can_share ? (
          <span className="muted small">Device seat — co-user sharing not applicable</span>
        ) : (
          lic.primary_user_name ? (
            <div style={{ fontSize: 13 }}>
              <span className="muted small">Assigned to: </span>
              <span style={{ fontWeight: 600 }}>{lic.primary_user_name}</span>
            </div>
          ) : (
            <span className="muted small">—</span>
          )
        )}
      </div>
    </div>
  );
}

/* ── Section with card grid ── */
function LicenseSection({ title, subtitle, items, showCoUsers, onSaved, userDept, currentUserId }) {
  return (
    <div style={{ marginBottom: 24 }}>
      <div style={{ marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: '1.05rem' }}>
          {title}{' '}
          <span style={{ fontWeight: 400, color: 'var(--muted,#888)', fontSize: '.9rem' }}>
            ({items.length})
          </span>
        </h2>
        {subtitle && <p className="muted small" style={{ margin: '3px 0 0' }}>{subtitle}</p>}
      </div>
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
        gap: 14,
      }}>
        {items.map((lic) => (
          <LicenseCard
            key={lic.id}
            lic={lic}
            showCoUsers={showCoUsers}
            onSaved={onSaved}
            userDept={userDept}
            currentUserId={currentUserId}
          />
        ))}
      </div>
    </div>
  );
}

export default function MyLicenses() {
  const { user: me } = useAuth();
  const { data, error, loading, reload } = useFetch(() => api('/api/licenses/mine'), []);
  const [toast, setToast] = useState('');

  if (loading && !data) return <Loading />;

  const licenses = data || [];
  const primary = licenses.filter((l) => l.my_role !== 'sub_user');
  const sub     = licenses.filter((l) => l.my_role === 'sub_user');

  const handleSaved = () => {
    setToast('Co-users updated successfully.');
    reload();
    setTimeout(() => setToast(''), 3500);
  };

  return (
    <div>
      <Breadcrumb trail={[['My Licenses']]} />
      <div className="page-head">
        <div>
          <h1>My Licenses</h1>
          <span className="muted">Software licenses assigned to you</span>
        </div>
      </div>

      <ErrorBox error={error} />
      {toast && <Success message={toast} />}

      {licenses.length === 0 ? (
        <div className="card">
          <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--muted,#888)' }}>
            <div style={{ fontSize: 40, marginBottom: 10 }}>🔑</div>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>No licenses assigned</div>
            <div className="muted small">No software licenses are currently assigned to you.</div>
          </div>
        </div>
      ) : (
        <>
          {primary.length > 0 && (
            <LicenseSection
              title="Directly assigned to you"
              subtitle="Seats assigned directly to you. Add colleagues from your department as co-users."
              items={primary}
              showCoUsers
              onSaved={handleSaved}
              userDept={me?.department}
              currentUserId={me?.id}
            />
          )}
          {sub.length > 0 && (
            <LicenseSection
              title="Also Used By Me"
              subtitle="Licenses held by a colleague — you've been added as a shared user."
              items={sub}
              showCoUsers={false}
              onSaved={handleSaved}
            />
          )}
        </>
      )}
    </div>
  );
}
