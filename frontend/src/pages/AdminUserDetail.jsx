import { useState, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Select from '../components/Select.jsx';
import { Badge, DepartmentSelect, ErrorBox, Loading, Success, fmtDateTime, useCategories, useFetch, copyText } from '../components/ui.jsx';

const makePassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (set, n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => set[x % set.length]).join('');
  return pick('ABCDEFGHJKLMNPQRSTUVWXYZ', 1) + pick('23456789', 1) + pick('!@#$', 1) + pick(chars, 9);
};

const ROLE_LABEL = { admin: 'Administrator', support: 'IT Support', hod: 'Head of Department', user: 'User' };
const ACCOUNT_STATUS_LABEL = { approved: 'Active', pending: 'Pending', deactivated: 'Deactivated', rejected: 'Rejected' };
const subLabel = (s) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/* -------------------------------------------------- main page */
const isITSupport = (u) => u?.role === 'support' && u?.department?.trim().toLowerCase() === 'it';

export default function AdminUserDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const itSupp = isITSupport(currentUser);
  const [toast, setToast] = useState('');
  const [toastErr, setToastErr] = useState('');

  const notify = (msg, err = '') => {
    setToast(msg);
    setToastErr(err);
    if (msg || err) setTimeout(() => { setToast(''); setToastErr(''); }, 4000);
  };

  const detailEndpoint = itSupp ? `/api/it-support/users/${id}` : `/api/admin/users/${id}`;
  const { data: user, loading, error, reload } = useFetch(
    useCallback(() => api(detailEndpoint), [detailEndpoint])
  );

  if (loading && !user) return <Loading />;
  if (error) return <div className="card"><ErrorBox error={error} /><Link to="/admin/users">← Back to Users</Link></div>;
  if (!user) return null;

  const isAdmin = user.role === 'admin';

  return (
    <div style={{ maxWidth: 680, margin: '0 auto' }}>
      <div className="page-head">
        <div>
          <div className="muted small" style={{ marginBottom: 4 }}>
            <Link to="/admin/users" style={{ color: 'var(--muted)' }}>← All users</Link>
          </div>
          <h1>{user.name}</h1>
          <span className="muted">@{user.username} · {user.department} ·{' '}
            <Badge kind={user.account_status === 'approved' ? 'bk-approved' : user.account_status === 'pending' ? 'bk-pending' : 'bk-cancelled'}>
              {ACCOUNT_STATUS_LABEL[user.account_status] || user.account_status}
            </Badge>
          </span>
        </div>
      </div>

      {toast && <div className="alert success" style={{ marginBottom: 12 }}>{toast}</div>}
      {toastErr && <div className="alert error" style={{ marginBottom: 12 }}>{toastErr}</div>}

      {itSupp ? (
        /* IT support: only show password reset */
        <PasswordCard user={user} itSupportMode onDone={(m) => { notify(m); reload(); }} />
      ) : (
        <>
          {/* Account Info */}
          <AccountInfoCard user={user} onDone={(m) => { notify(m); reload(); }} />

          {/* Permissions */}
          {!isAdmin && user.account_status === 'approved' && (
            <PermissionsCard user={user} onDone={(m) => { notify(m); reload(); }} />
          )}
          {isAdmin && (
            <div className="card">
              <div className="card-head"><h2>Permissions</h2></div>
              <p className="muted small">This account is an Administrator and has full access to everything.</p>
            </div>
          )}

          {/* Role */}
          {!isAdmin && <RoleCard user={user} onDone={(m) => { notify(m); reload(); }} />}

          {/* Reset Password */}
          <PasswordCard user={user} onDone={(m) => { notify(m); reload(); }} />

          {/* Account Status */}
          {!isAdmin && <StatusCard user={user} onDone={(m) => { notify(m); reload(); }} />}
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------- account info card */
function AccountInfoCard({ user, onDone }) {
  const [f, setF] = useState({ name: user.name, username: user.username || '', email: user.email, department: user.department });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState('');
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError(''); setOk('');
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', json: f });
      setOk('Details saved.');
      onDone(`${f.name}'s details updated.`);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <form className="card" onSubmit={save}>
      <div className="card-head"><h2>Account Info</h2></div>
      <ErrorBox error={error} />
      {ok && <Success message={ok} />}
      <div className="grid2">
        <div className="field">
          <label>Name *</label>
          <input value={f.name} onChange={set('name')} required minLength={2} />
        </div>
        <div className="field">
          <label>Username (sign-in)</label>
          <input value={f.username} onChange={set('username')} required minLength={3} maxLength={40} />
        </div>
        <div className="field">
          <label>Email</label>
          <input type="email" value={f.email} onChange={set('email')} required />
        </div>
        <div className="field">
          <label>Department</label>
          <DepartmentSelect value={f.department} onChange={set('department')} current={user.department} />
        </div>
      </div>
      <div className="muted small" style={{ marginBottom: 10 }}>Registered {fmtDateTime(user.created_at)}</div>
      <button disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
    </form>
  );
}

/* -------------------------------------------------- permissions card */
const PERM_ROWS = [
  { section: 'Roles', note: null, items: [
    { k: 'is_hall_manager', label: 'Hall Manager', desc: 'Can manage halls and approve / reject / cancel hall booking requests.' },
    { k: 'is_asset_manager', label: 'Asset Manager', desc: 'Full access to all assets, vendors and AMC contracts — same as admin for that area.' },
  ]},
  { section: 'Asset Management', note: null, items: [
    { k: 'can_view_asset_details', label: 'View Full Asset Catalog', desc: 'Can browse all company asset records and their full history in the admin view.' },
    { k: 'can_create_assets', label: 'Add New Assets', desc: 'Can register new devices / equipment to inventory. Cannot edit or delete existing records.' },
    { k: 'can_create_amc', label: 'Create AMC Contracts', desc: 'Can create new AMC contracts. Cannot edit, renew or delete existing ones.' },
    { k: 'can_create_license', label: 'Create Software Licenses', desc: 'Can create new software license pools. Cannot edit, assign or delete existing ones.' },
    { k: 'can_create_vendor', label: 'Add Vendors', desc: 'Can register new vendors. Cannot edit, deactivate or delete existing vendor records.' },
  ]},
  { section: 'My Assets Dashboard', note: null, items: [
    { k: 'can_view_my_assets', label: 'Allow My Assets', desc: 'User can see the My Assets page (assigned devices, AMC contracts, licenses).' },
  ]},
  { section: 'My Assigned Devices', note: 'Controls what the employee sees on their own assigned device detail page.', items: [
    { k: 'can_view_asset_history', label: 'View Device Activity History', desc: 'Employee can see the History tab showing all events for their assigned device.' },
    { k: 'can_view_asset_repairs', label: 'View Repair & Maintenance Records', desc: 'Employee can see the Repair & Maintenance tab for their assigned device.' },
  ]},
];

function PermissionsCard({ user, onDone }) {
  const initPerms = () => ({
    is_hall_manager: !!user.is_hall_manager,
    is_asset_manager: !!user.is_asset_manager,
    can_view_asset_details: !!user.can_view_asset_details,
    can_create_assets: !!user.can_create_assets,
    create_asset_groups: user.create_asset_groups || [],
    can_create_amc: !!user.can_create_amc,
    can_create_license: !!user.can_create_license,
    can_create_vendor: !!user.can_create_vendor,
    can_view_asset_history: !!user.can_view_asset_history,
    can_view_asset_repairs: !!user.can_view_asset_repairs,
    can_view_all_tickets: !!user.can_view_all_tickets,
    can_view_amc_dashboard: !!user.can_view_amc_dashboard,
    can_view_license_dashboard: !!user.can_view_license_dashboard,
    can_view_my_assets: !!user.can_view_my_assets,
  });
  const [perms, setPerms] = useState(initPerms);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState('');
  const toggle = (k) => (e) => setPerms((p) => ({ ...p, [k]: e.target.checked }));
  const toggleGroup = (gk) => setPerms((p) => ({
    ...p,
    create_asset_groups: p.create_asset_groups.includes(gk)
      ? p.create_asset_groups.filter((x) => x !== gk)
      : [...p.create_asset_groups, gk],
  }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError(''); setOk('');
    try {
      await api(`/api/admin/users/${user.id}/permissions`, { method: 'PATCH', json: perms });
      setOk('Permissions saved.');
      onDone(`Permissions updated for ${user.name}.`);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <form className="card" onSubmit={save}>
      <div className="card-head"><h2>Permissions</h2></div>
      <ErrorBox error={error} />
      {ok && <Success message={ok} />}
      {PERM_ROWS.map(({ section, note, items }) => (
        <div key={section} style={{ marginBottom: 16 }}>
          <div style={{ fontWeight: 600, marginBottom: note ? 4 : 8, borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>{section}</div>
          {note && <div className="muted small" style={{ marginBottom: 8 }}>{note}</div>}
          {items.map(({ k, label, desc }) => (
            <div key={k} style={{ marginBottom: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 500 }}>
                <input type="checkbox" checked={perms[k]} onChange={toggle(k)} />
                {label}
              </label>
              <div className="muted small" style={{ marginLeft: 24 }}>{desc}</div>
              {k === 'can_create_assets' && perms.can_create_assets && (
                <div style={{ marginLeft: 24, marginTop: 6, padding: '8px 12px', background: 'var(--surface2)', borderRadius: 6 }}>
                  <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>
                    Allowed asset groups <span className="muted">(leave all unchecked = all groups)</span>
                  </div>
                  {[
                    { key: 'it_major', label: 'IT Assets (Laptops, Desktops, Servers, Printers…)' },
                    { key: 'it_minor', label: 'IT Accessories (Keyboard, Mouse, Webcam…)' },
                    { key: 'office_equipment', label: 'Office Equipment (AC, UPS…)' },
                    { key: 'non_it_machine', label: 'Foundry Machines (HDPC, LPDC, VMC…)' },
                  ].map(({ key: gk, label: gl }) => (
                    <label key={gk} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, cursor: 'pointer', fontSize: '0.9em' }}>
                      <input type="checkbox" checked={perms.create_asset_groups.includes(gk)} onChange={() => toggleGroup(gk)} />
                      {gl}
                    </label>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
      <button disabled={busy}>{busy ? 'Saving…' : 'Save permissions'}</button>
    </form>
  );
}

/* -------------------------------------------------- role card */
function RoleCard({ user, onDone }) {
  const [role, setRole] = useState(['support', 'hod'].includes(user.role) ? user.role : 'user');
  const [subs, setSubs] = useState(user.sub_types || []);
  const [alsoSupport, setAlsoSupport] = useState(user.role === 'hod' && !!user.is_support);
  const [supportSubs, setSupportSubs] = useState(user.role === 'hod' ? (user.sub_types || []) : []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState('');

  const save = async (e) => {
    e.preventDefault();
    if (role === 'support' && subs.length === 0) return setError('Choose at least one category for the support member');
    if (role === 'hod' && alsoSupport && supportSubs.length === 0) return setError('Choose at least one support category for HOD');
    setBusy(true); setError(''); setOk('');
    try {
      const r = await api(`/api/admin/users/${user.id}/role`, { method: 'PATCH', json: { role, sub_types: role === 'support' ? subs : [] } });
      if (role === 'hod') {
        await api(`/api/admin/users/${user.id}/hod-support`, { method: 'PATCH', json: { enabled: alsoSupport, sub_types: alsoSupport ? supportSubs : [] } });
      }
      let m = `Role updated.`;
      if (r.reassigned) m += ` ${r.reassigned} open ticket(s) reassigned.`;
      if (r.unassigned) m += ` ${r.unassigned} ticket(s) now unassigned — assign from All Tickets.`;
      setOk(m);
      onDone(m);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <form className="card" onSubmit={save}>
      <div className="card-head"><h2>Role</h2></div>
      <div className="muted small" style={{ marginBottom: 12 }}>Current role: <strong>{ROLE_LABEL[user.role] || user.role}</strong></div>
      <ErrorBox error={error} />
      {ok && <Success message={ok} />}
      <div className="field">
        <label>Role</label>
        <Select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="user">User (raises tickets)</option>
          <option value="support">Support (resolves tickets)</option>
          <option value="hod">HOD (views all of {user.department}'s tickets)</option>
        </Select>
      </div>
      {role === 'support' && (
        <div className="field">
          <label>Support categories *</label>
          <SubTypeChecks value={subs} onChange={setSubs} />
        </div>
      )}
      {role === 'hod' && (
        <>
          <div className="alert info" style={{ marginBottom: 10 }}>
            They see every complaint raised in {user.department} but cannot change status, comment, or email on tickets they didn't raise.
          </div>
          <div className="field">
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}>
              <input type="checkbox" checked={alsoSupport} onChange={(e) => setAlsoSupport(e.target.checked)} />
              Also a support member (HOD + Support)
            </label>
            {alsoSupport && <SubTypeChecks value={supportSubs} onChange={setSupportSubs} style={{ marginTop: 8 }} />}
          </div>
        </>
      )}
      <button disabled={busy}>{busy ? 'Saving…' : 'Save role'}</button>
    </form>
  );
}

/* -------------------------------------------------- password card */
function PasswordCard({ user, onDone, itSupportMode = false }) {
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState('');

  const copy = async () => {
    if (await copyText(pw)) { setCopied(true); setTimeout(() => setCopied(false), 1500); }
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError(''); setOk('');
    try {
      const pwEndpoint = itSupportMode
        ? `/api/it-support/users/${user.id}/password`
        : `/api/admin/users/${user.id}/password`;
      await api(pwEndpoint, { method: 'PATCH', json: { new_password: pw } });
      setOk('Password reset. Give the new password to this person in person or by phone.');
      setPw('');
      onDone(`Password reset for ${user.name}.`);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <form className="card" onSubmit={save}>
      <div className="card-head"><h2>Reset Password</h2></div>
      <ErrorBox error={error} />
      {ok && <Success message={ok} />}
      <div className="field">
        <label>New password (min 8 characters)</label>
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <input type={show ? 'text' : 'password'} value={pw} onChange={(e) => setPw(e.target.value)} required minLength={8} maxLength={72} autoComplete="new-password" />
          <button type="button" className="secondary" onClick={() => { setPw(makePassword()); setShow(true); }}>Generate</button>
        </div>
        <div className="row" style={{ marginTop: 6, gap: 6 }}>
          <button type="button" className="secondary sm" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
          <button type="button" className="secondary sm" onClick={copy} disabled={!pw}>{copied ? 'Copied ✓' : 'Copy'}</button>
        </div>
      </div>
      <div className="muted small" style={{ marginBottom: 10 }}>The password is not sent by email. Tell {user.name.split(' ')[0]} in person or by phone.</div>
      <button disabled={busy || pw.length < 8}>{busy ? 'Saving…' : 'Set new password'}</button>
    </form>
  );
}

/* -------------------------------------------------- account status card */
function StatusCard({ user, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const act = async (action, label) => {
    if (!window.confirm(label)) return;
    setBusy(true); setError('');
    try {
      await api(`/api/admin/users/${user.id}/${action}`, { method: 'PATCH' });
      onDone(`${user.name} ${action === 'deactivate' ? 'deactivated' : 'approved / reactivated'}.`);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <div className="card">
      <div className="card-head"><h2>Account Status</h2></div>
      <ErrorBox error={error} />
      <div className="muted small" style={{ marginBottom: 12 }}>
        Current status: <strong>{ACCOUNT_STATUS_LABEL[user.account_status] || user.account_status}</strong>
      </div>
      <div className="row" style={{ gap: 10 }}>
        {user.account_status !== 'approved' && (
          <button type="button" disabled={busy} onClick={() => act('approve', `Approve / reactivate ${user.name}?`)}>
            {busy ? 'Working…' : user.account_status === 'deactivated' ? 'Reactivate' : 'Approve'}
          </button>
        )}
        {user.account_status === 'approved' && (
          <button type="button" className="danger" disabled={busy} onClick={() => act('deactivate', `Deactivate ${user.name}? They will no longer be able to sign in.`)}>
            {busy ? 'Working…' : 'Deactivate'}
          </button>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------- support sub-type checkboxes */
function SubTypeChecks({ value, onChange }) {
  const { names } = useCategories();
  const options = [...names, ...value.filter((v) => !names.includes(v))];
  const toggle = (s) => onChange(value.includes(s) ? value.filter((x) => x !== s) : [...value, s]);
  return (
    <div className="checks" style={{ marginTop: 6 }}>
      {options.map((s) => (
        <label key={s}>
          <input type="checkbox" checked={value.includes(s)} onChange={() => toggle(s)} /> {subLabel(s)}
        </label>
      ))}
    </div>
  );
}
