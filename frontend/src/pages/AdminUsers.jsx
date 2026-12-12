import { useEffect, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useAuth } from '../auth.jsx';
import RowMenu from '../components/RowMenu.jsx';
import { Badge, DepartmentSelect, ErrorBox, Loading, Pagination, Success, fmtDateTime, useCategories, useFetch, copyText } from '../components/ui.jsx';
import FilterBar from '../components/FilterBar.jsx';
import Select from '../components/Select.jsx';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const SECTIONS = {
  create: ['Create User', 'Only an admin can create accounts. The person signs in with the username and password you set'],
  support: ['Support Team', 'Manage support accounts, assign categories and set their availability'],
  all: ['All Users', 'Everyone with an account — edit profiles, change roles, appoint hall managers'],
};

const makeUsername = (name) =>
  name.trim().toLowerCase().replace(/\s+/g, '.').replace(/[^a-z0-9.]/g, '').replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 40);

const makePassword = () => {
  // easy to read out loud: no 0/O or 1/l/I
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (set, n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => set[x % set.length]).join('');
  return `${pick(chars, 8)}@${pick('23456789', 2)}`;
};

const subLabel = (s) => s;

const ACCOUNT_STATUS_LABEL = { approved: 'Active', deactivated: 'Deactivated' };

const isITSupport = (u) => u?.role === 'support' && u?.department?.trim().toLowerCase() === 'it';
// A plain support user, or a Department-Support-HOD (HOD who also does support work for their department).
const isSupportCapable = (u) => u?.role === 'support' || (u?.role === 'hod' && !!u?.is_support);

export default function AdminUsers() {
  const { user } = useAuth();
  const itSupp = isITSupport(user);

  const [params] = useSearchParams();
  const tab = SECTIONS[params.get('tab')] ? params.get('tab') : 'create';
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const notify = (ok, error = '') => setMsg({ ok, error });

  if (itSupp) {
    return (
      <div>
        <div className="page-head">
          <div>
            <h1>People Directory</h1>
            <span className="muted">Search users and reset passwords</span>
          </div>
        </div>
        <ErrorBox error={msg.error} />
        <Success message={msg.ok} />
        <UserList key="it" notify={notify} itSupportMode allowExport />
      </div>
    );
  }

  return (
    <div>
      <div className="page-head" key={tab}>
        <div>
          <h1>{SECTIONS[tab][0]}</h1>
          <span className="muted">{SECTIONS[tab][1]}</span>
        </div>
      </div>
      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />
      {tab === 'create' && <CreateUser notify={notify} />}
      {tab === 'support' && <SupportTeam notify={notify} />}
      {tab === 'all' && <UserList key="a" notify={notify} allowExport />}
    </div>
  );
}

/* ------------------------------------------------------------ create an employee account */
const USER_TYPE_OPTIONS = [
  { value: 'normal', label: 'Normal', desc: 'Regular employee — raises tickets, views their own assets' },
  { value: 'hod', label: 'HOD', desc: 'Head of Department — views all tickets for their department' },
  { value: 'hod_support', label: 'HOD + Support', desc: 'HOD who also handles support tickets in selected categories' },
  { value: 'support', label: 'Support', desc: 'Support member — resolves tickets assigned to them' },
];

function CreateUser({ notify }) {
  const emptyPerms = {
    is_hall_manager: false, is_asset_manager: false,
    can_view_asset_details: false, can_create_assets: false,
    create_asset_groups: [],
    can_create_amc: false, amc_category: [], can_create_license: false, can_create_vendor: false,
    can_view_asset_history: false, can_view_asset_repairs: false,
    can_view_all_tickets: false, can_view_amc_dashboard: false, can_view_license_dashboard: false,
    can_view_my_assets: false,
    can_assign_assets: false,
    can_revoke_assets: false,
  };
  const empty = { name: '', username: '', email: '', department: '', password: '', ...emptyPerms };
  const [f, setF] = useState(empty);
  const [userType, setUserType] = useState('normal');
  const [subTypes, setSubTypes] = useState([]);
  const [canPostNotices, setCanPostNotices] = useState(false);
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const toggle = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.checked }));
  const toggleGroup = (gk) => setF((p) => {
    const cur = Array.isArray(p.create_asset_groups) ? p.create_asset_groups : [];
    return { ...p, create_asset_groups: cur.includes(gk) ? cur.filter((x) => x !== gk) : [...cur, gk] };
  });

  const needsCategories = userType === 'support' || userType === 'hod_support';
  const showPerms = userType !== 'support';

  const create = async (e) => {
    e.preventDefault();
    if (needsCategories && subTypes.length === 0) {
      notify('', 'Select at least one support category.');
      return;
    }
    setBusy(true);
    try {
      if (userType === 'support') {
        const u = await api('/api/admin/support', {
          method: 'POST',
          json: { name: f.name, username: f.username.trim() || null, email: f.email, department: f.department, password: f.password, sub_types: subTypes, can_post_notices: canPostNotices },
        });
        notify(`Support account created for ${u.name}. Username: ${u.username}. Share the temporary password securely.`);
      } else {
        const u = await api('/api/admin/users', { method: 'POST', json: { ...f, username: f.username.trim() || null } });
        if (userType === 'hod' || userType === 'hod_support') {
          await api(`/api/admin/users/${u.id}/role`, { method: 'PATCH', json: { role: 'hod', sub_types: [] } });
          if (userType === 'hod_support') {
            await api(`/api/admin/users/${u.id}/hod-support`, { method: 'PATCH', json: { enabled: true, sub_types: subTypes, can_post_notices: canPostNotices } });
          }
        }
        const roleLabel = userType === 'hod' ? 'HOD' : userType === 'hod_support' ? 'HOD + Support' : 'User';
        notify(`${roleLabel} account created for ${u.name}. Username: ${u.username}. Share the temporary password securely.`);
      }
      setF(empty);
      setSubTypes([]);
      setCanPostNotices(false);
      setUserType('normal');
    } catch (err) {
      notify('', err.message);
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = async () => {
    try {
      downloadBlob(await api('/api/admin/users/import-template', { blob: true }), 'employee-import-template.xlsx');
    } catch (err) {
      notify('', err.message);
    }
  };

  return (
    <>
      {importOpen && (
        <ImportModal
          onClose={() => setImportOpen(false)}
          onDone={(m) => {
            setImportOpen(false);
            notify(m);
          }}
        />
      )}
      <form className="card" onSubmit={create}>
        <div className="card-head">
          <h2>New employee account</h2>
          <div className="row">
            <button type="button" className="secondary sm" onClick={downloadTemplate}>Template</button>
            <button type="button" className="secondary sm" onClick={() => setImportOpen(true)}>Import</button>
          </div>
        </div>

        {/* Basic info */}
        <div className="grid3">
          <div className="field">
            <label>Name *</label>
            <input
              value={f.name}
              onChange={set('name')}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && !f.username.trim()) setF((p) => ({ ...p, username: makeUsername(name) }));
              }}
              required
              minLength={2}
            />
          </div>
          <div className="field">
            <label>Username <span className="muted">(editable)</span></label>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input value={f.username} onChange={set('username')} placeholder="type name above to auto-fill" maxLength={40} style={{ flex: 1 }} />
              {f.username && (
                <button type="button" className="secondary" onClick={() => setF((p) => ({ ...p, username: '' }))} title="Clear — backend will generate one">
                  Clear
                </button>
              )}
            </div>
          </div>
          <div className="field">
            <label>Email * <span className="muted">(can be shared)</span></label>
            <input type="email" value={f.email} onChange={set('email')} required />
          </div>
          <div className="field">
            <label>Department *</label>
            <DepartmentSelect value={f.department} onChange={set('department')} />
          </div>
          <div className="field">
            <label>User Type *</label>
            <Select value={userType} onChange={(e) => { setUserType(e.target.value); setSubTypes([]); }}>
              {USER_TYPE_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
            <div className="muted small" style={{ marginTop: 4 }}>
              {USER_TYPE_OPTIONS.find((o) => o.value === userType)?.desc}
            </div>
          </div>
          <div className="field">
            <label>Temporary password *</label>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input type="text" value={f.password} onChange={set('password')} required minLength={8} maxLength={72} />
              <button type="button" className="secondary" onClick={() => setF({ ...f, password: makePassword() })}>Generate</button>
            </div>
          </div>
        </div>

        {/* Categories — shown for Support and HOD + Support */}
        {needsCategories && (
          <div style={{ marginTop: 14, padding: '12px 14px', background: 'var(--surface2)', borderRadius: 8, border: '1px solid var(--border)' }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              Support Categories *
            </div>
            <div className="muted small" style={{ marginBottom: 10 }}>
              {userType === 'hod_support'
                ? 'Which ticket categories will this person handle as a support member?'
                : 'Which ticket categories will this support member handle?'}
            </div>
            <SubTypeChecks value={subTypes} onChange={setSubTypes} department={f.department} />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontWeight: 400 }}>
              <input type="checkbox" checked={canPostNotices} onChange={(e) => setCanPostNotices(e.target.checked)} />
              Can post System Notices <span className="muted small">(broadcast alerts to every user's dashboard)</span>
            </label>
          </div>
        )}

        {/* Permissions — hidden for pure support accounts */}
        {showPerms && (
          <>
            {/* reuse the same PermRow style inline */}
            {(() => {
              const PRow = ({ k, label, desc }) => (
                <div className="field" style={{ marginBottom: 10 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 500 }}>
                    <input type="checkbox" checked={f[k]} onChange={toggle(k)} />
                    {label}
                  </label>
                  {desc && <div className="muted small" style={{ marginLeft: 24 }}>{desc}</div>}
                </div>
              );
              return (
                <>
                  <div style={{ fontWeight: 600, margin: '16px 0 8px', borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>Roles</div>
                  <PRow k="is_hall_manager" label="Hall Manager" desc="Can manage halls and approve / reject / cancel hall booking requests." />
                  <PRow k="is_asset_manager" label="Asset Manager" desc="Full access to all assets, vendors and AMC contracts — same as admin for that area." />

                  <div style={{ fontWeight: 600, margin: '14px 0 8px', borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>Asset Management</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 12px', marginBottom: 8 }}>
                    {[
                      { k: 'can_view_asset_details', label: 'View Full Asset Catalog', desc: 'Can browse all company asset records and their full history in the admin view.' },
                      { k: 'can_create_assets', label: 'Add New Assets', desc: 'Can register new devices / equipment to inventory. Cannot edit or delete existing records.' },
                      { k: 'can_create_amc', label: 'Create AMC Contracts', desc: 'Can create new AMC contracts. Cannot edit, renew or delete existing ones.' },
                      { k: 'can_create_license', label: 'Create Software Licenses', desc: 'Can create new software license pools. Cannot edit, assign or delete existing ones.' },
                      { k: 'can_create_vendor', label: 'Add Vendors', desc: 'Can register new vendors. Cannot edit, deactivate or delete existing vendor records.' },
                    ].map(({ k, label, desc }) => <PRow key={k} k={k} label={label} desc={desc} />)}
                  </div>
                  {f.can_create_amc && (
                    <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 7, padding: '10px 14px', marginBottom: 8 }}>
                      <div style={{ fontWeight: 500, fontSize: 13, marginBottom: 4 }}>AMC Category Restriction <span className="muted small">(leave all unchecked = all categories)</span></div>
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        {[
                          { value: 'it', label: 'IT Assets', desc: 'Desktops, Laptops, Printers…' },
                          { value: 'non_it', label: 'Non-IT Assets', desc: 'AC, Machines, Equipment…' },
                        ].map(({ value, label, desc }) => {
                          const checked = (f.amc_category || []).includes(value);
                          const toggle = () => setF(p => {
                            const cur = Array.isArray(p.amc_category) ? p.amc_category : [];
                            return { ...p, amc_category: checked ? cur.filter(v => v !== value) : [...cur, value] };
                          });
                          return (
                            <label key={value} style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '8px 12px', border: `2px solid ${checked ? 'var(--primary)' : 'var(--border)'}`, borderRadius: 7, cursor: 'pointer', background: checked ? 'var(--primary-tint,#eff6ff)' : 'var(--surface)', minWidth: 120, flex: '0 0 auto' }}>
                              <input type="checkbox" checked={checked} onChange={toggle} style={{ display: 'none' }} />
                              <span style={{ fontWeight: 600, fontSize: 13 }}>{checked ? '✓ ' : ''}{label}</span>
                              <span className="muted small">{desc}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {f.can_create_assets && (
                    <div style={{ marginBottom: 10, padding: '8px 12px', background: 'var(--surface2)', borderRadius: 6 }}>
                      <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Allowed groups <span className="muted">(leave all unchecked = all groups)</span></div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '6px 16px' }}>
                        {ASSET_GROUP_OPTIONS.map(({ key: gk, label: gl }) => (
                          <label key={gk} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: '0.9em' }}>
                            <input type="checkbox" checked={(f.create_asset_groups || []).includes(gk)} onChange={() => toggleGroup(gk)} />
                            {gl}
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div style={{ fontWeight: 600, margin: '14px 0 8px', borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>My Assets Dashboard</div>
                  <PRow k="can_view_my_assets" label="Allow My Assets" desc="User can see the My Assets Dashboard (assigned devices, AMC contracts, licenses)." />

                  {(userType === 'hod' || userType === 'hod_support') && (
                    <>
                      <div style={{ fontWeight: 600, margin: '14px 0 8px', borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>HOD Permissions</div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 12px' }}>
                        <PRow k="can_assign_assets" label="Assign Department Assets" desc="HOD can assign company assets to employees within their department." />
                        <PRow k="can_revoke_assets" label="Revoke Department Assets" desc="HOD can revoke assets assigned to employees within their department." />
                      </div>
                    </>
                  )}

                  <div style={{ fontWeight: 600, margin: '14px 0 8px', borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>My Assigned Devices</div>
                  <div className="muted small" style={{ marginBottom: 8 }}>What the employee can see on their own assigned device page.</div>
                  <PRow k="can_view_asset_history" label="View Device Activity History" desc="Employee can see the History tab showing all events for their assigned device." />
                  <PRow k="can_view_asset_repairs" label="View Repair & Maintenance Records" desc="Employee can see the Repair & Maintenance tab for their assigned device." />
                </>
              );
            })()}
          </>
        )}

        <div style={{ marginTop: 16 }}>
          <button disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
          <span className="muted small" style={{ marginLeft: 10 }}>
            The account is active immediately.
          </span>
        </div>
      </form>
    </>
  );
}

/* ------------------------------------------------------------ user list + approvals */
function UserList({ initialStatus = '', notify, allowExport = false, itSupportMode = false }) {
  const [status, setStatus] = useState(initialStatus);
  const [role, setRole] = useState('');
  const [dept, setDept] = useState('');
  const depts = useFetch(() => api('/api/departments/manage'), []).data || [];
  const [q, setQ] = useState('');
  const [roleFor, setRoleFor] = useState(null); // person whose role is being changed
  const [editFor, setEditFor] = useState(null); // person whose details are being edited
  const [pwFor, setPwFor] = useState(null); // person whose password is being reset
  const [permissionsFor, setPermissionsFor] = useState(null);
  const listEndpoint = itSupportMode
    ? '/api/it-support/users' + qs({ status, role, department: dept, q, limit: 500 })
    : '/api/admin/users' + qs({ status, role, department: dept, q, limit: 500 });
  const { data, error, loading, reload } = useFetch(
    () => api(listEndpoint),
    [status, role, dept, q]
  );
  const all = data || [];
  const [limit, setLimit] = useState(25);
  const [offset, setOffset] = useState(0);
  // A filter/search change can shrink the list below the current page - go back to the first page.
  useEffect(() => setOffset(0), [status, role, dept, q]);
  const shown = all.slice(offset, offset + limit);

  const act = async (u, action, okText) => {
    try {
      await api(`/api/admin/users/${u.id}/${action}`, { method: 'PATCH' });
      notify(okText.replace('{name}', u.name));
      reload();
    } catch (e) {
      notify('', e.message);
    }
  };

  const exportUsers = async () => {
    try {
      const blob = await api('/api/admin/users/export', { blob: true });
      downloadBlob(blob, 'users-export.xlsx');
    } catch (e) {
      notify('', e.message);
    }
  };

  const hallManager = async (u) => {
    try {
      await api(`/api/admin/users/${u.id}/hall-manager`, { method: 'PATCH', json: { enabled: !u.is_hall_manager } });
      notify(u.is_hall_manager ? `${u.name} is no longer hall manager.` : `${u.name} is now the hall manager. They see Booking Requests and Manage Halls in their menu.`);
      reload();
    } catch (e) {
      notify('', e.message);
    }
  };

  const assetManager = async (u) => {
    try {
      await api(`/api/admin/users/${u.id}/asset-manager`, { method: 'PATCH', json: { enabled: !u.is_asset_manager } });
      notify(u.is_asset_manager ? `${u.name} is no longer asset manager.` : `${u.name} can now manage Vendors, Company Assets and AMC contracts.`);
      reload();
    } catch (e) {
      notify('', e.message);
    }
  };

  return (
    <div className="card">
      <FilterBar>
        <div style={{ maxWidth: 260 }}>
          <label>Search</label>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, username, email, department" />
        </div>
        <div>
          <label>Department</label>
          <Select value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">All departments</option>
            {depts.map((d) => (
              <option key={d.id} value={d.name}>{d.name}{d.is_active ? '' : ' (disabled)'}</option>
            ))}
          </Select>
        </div>
        <div>
          <label>Status</label>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="approved">Active</option>
            <option value="deactivated">Deactivated</option>
          </Select>
        </div>
        <div>
          <label>Role</label>
          <Select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">All</option>
            <option value="user">User</option>
            <option value="support">Support</option>
            <option value="hod">HOD</option>
            {!itSupportMode && <option value="admin">Admin</option>}
          </Select>
        </div>
        {allowExport && (
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', marginLeft: 'auto', marginRight: 0, flex: '0 0 auto', minWidth: 0, maxWidth: 'none' }}>
            <label style={{ visibility: 'hidden', fontSize: 12, marginBottom: 4 }}>_</label>
            <button type="button" className="secondary" onClick={exportUsers}
              style={{ height: 36, padding: '0 16px', whiteSpace: 'nowrap', width: 'fit-content' }}>
              Export
            </button>
          </div>
        )}
      </FilterBar>
      <ErrorBox error={error} />
      {editFor && (
        <EditModal
          person={editFor}
          onClose={() => setEditFor(null)}
          onDone={(m) => {
            setEditFor(null);
            notify(m);
            reload();
          }}
        />
      )}
      {permissionsFor && (
        <PermissionsModal
          person={permissionsFor}
          onClose={() => setPermissionsFor(null)}
          onDone={(message) => { setPermissionsFor(null); notify(message); reload(); }}
        />
      )}
      {pwFor && (
        <PasswordModal
          person={pwFor}
          itSupportMode={itSupportMode}
          onClose={() => setPwFor(null)}
          onDone={(m) => {
            setPwFor(null);
            notify(m);
          }}
        />
      )}
      {roleFor && (
        <RoleModal
          person={roleFor}
          onClose={() => setRoleFor(null)}
          onDone={(m) => {
            setRoleFor(null);
            notify(m);
            reload();
          }}
        />
      )}
      {loading && !data ? (
        <Loading />
      ) : data && data.length === 0 ? (
        <div className="empty">No users found.</div>
      ) : (
        data && (
          <>
          <div className="grid-table users-table tt-scroll">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Department</th>
                  <th>Role</th>
                  <th>Support User</th>
                  <th>Permissions</th>
                  <th>Status</th>
                  <th>Registered</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <Link to={`/admin/users/${u.id}`} style={{ fontWeight: 700, textDecoration: 'none', color: 'inherit' }}>
                        {u.name}
                      </Link>
                      <div className="muted small">@{u.username}</div>
                    </td>
                    <td>{u.email}</td>
                    <td>{u.department}</td>
                    <td>
                      {u.role === 'hod' ? 'HOD' : u.role}
                      {u.role === 'hod' && u.is_support && <div className="small" style={{ color: 'var(--primary)', fontWeight: 600 }}>+ Support member</div>}
                      {(u.role === 'support' || (u.role === 'hod' && u.is_support)) && u.sub_types.length > 0 && (
                        <div className="muted small">{u.sub_types.map(subLabel).join(', ')}</div>
                      )}
                      {u.role === 'hod' && <div className="muted small">Sees all of {u.department}'s complaints</div>}
                    </td>
                    <td>
                      {isSupportCapable(u) ? (
                        <Badge kind="bk-approved">Yes</Badge>
                      ) : (
                        <span className="muted small">No</span>
                      )}
                    </td>
                    <td>
                      {u.role !== 'admin' ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, cursor: 'pointer' }} onClick={() => u.account_status === 'approved' && setPermissionsFor(u)}>
                          {u.is_hall_manager && <span className="chip chip-blue">Hall Mgr</span>}
                          {u.is_asset_manager && <span className="chip chip-green">Asset Mgr</span>}
                          {u.can_view_asset_details && <span className="chip">View Assets</span>}
                          {u.can_create_assets && <span className="chip">Create Assets</span>}
                          {u.can_create_amc && <span className="chip">AMC</span>}
                          {u.can_create_license && <span className="chip">License</span>}
                          {u.can_create_vendor && <span className="chip">Vendors</span>}
                          {u.can_view_asset_history && <span className="chip">Asset History</span>}
                          {u.can_view_asset_repairs && <span className="chip">Repairs</span>}
                          {!u.is_hall_manager && !u.is_asset_manager && !u.can_view_asset_details && !u.can_create_assets && !u.can_create_amc && !u.can_create_license && !u.can_create_vendor && !u.can_view_asset_history && !u.can_view_asset_repairs && (
                            <span className="muted small" style={{ lineHeight: '20px' }}>None</span>
                          )}
                        </div>
                      ) : <span className="muted small">Full access</span>}
                    </td>
                    <td>
                      <Badge kind={u.account_status === 'approved' ? 'bk-approved' : 'bk-cancelled'}>
                        {ACCOUNT_STATUS_LABEL[u.account_status] || u.account_status}
                      </Badge>
                    </td>
                    <td className="small nowrap">{fmtDateTime(u.created_at)}</td>
                    <td className="actions-cell">
                      {u.role !== 'admin' && (
                        <RowMenu
                          items={itSupportMode ? [
                            { label: 'Reset password', onClick: () => setPwFor(u) },
                          ] : [
                            {
                              label: 'Reactivate',
                              hidden: u.account_status !== 'deactivated',
                              onClick: () => act(u, 'approve', '{name} reactivated.'),
                            },
                            { divider: true, hidden: u.account_status === 'approved' },
                            { label: 'Edit details', onClick: () => setEditFor(u) },
                            { label: 'Permissions', hidden: u.account_status !== 'approved', onClick: () => setPermissionsFor(u) },
                            { label: 'Reset password', onClick: () => setPwFor(u) },
                            {
                              label: u.is_hall_manager ? 'Remove hall manager' : 'Make hall manager',
                              hidden: u.account_status !== 'approved',
                              onClick: () =>
                                window.confirm(u.is_hall_manager ? `Remove ${u.name} as hall manager?` : `Make ${u.name} the hall manager? They can add halls and approve, reject or cancel hall bookings.`) &&
                                hallManager(u),
                            },
                            {
                              label: u.is_asset_manager ? 'Remove asset manager' : 'Make asset manager',
                              hidden: u.account_status !== 'approved',
                              onClick: () =>
                                window.confirm(u.is_asset_manager ? `Remove ${u.name} as asset manager?` : `Make ${u.name} asset manager? They can manage Vendors, Company Assets and AMC contracts, same as an admin for that area.`) &&
                                assetManager(u),
                            },
                            { label: 'Change role', hidden: u.account_status !== 'approved', onClick: () => setRoleFor(u) },
                            { divider: true, hidden: u.account_status !== 'approved' },
                            {
                              label: 'Deactivate',
                              danger: true,
                              hidden: u.account_status !== 'approved',
                              onClick: () => window.confirm(`Deactivate ${u.name}? They will no longer be able to sign in.`) && act(u, 'deactivate', '{name} deactivated.'),
                            },
                          ]}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            total={all.length}
            limit={limit}
            offset={offset}
            onChange={setOffset}
            onLimitChange={(n) => { setLimit(n); setOffset(0); }}
          />
          </>
        )
      )}
    </div>
  );
}

/* ------------------------------------------------------------ bulk import employees */
function ImportModal({ onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // {created, failed:[...]}
  const fileRef = useRef(null);

  const run = async (e) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const r = await api('/api/admin/users/import', { method: 'POST', form });
      setResult(r);
      if (r.failed.length === 0) {
        onDone(`${r.created} employee account(s) created.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={run}>
        <h2>Import employees</h2>
        <div className="muted small" style={{ marginBottom: 12 }}>
          Upload a filled-in copy of the import template (.xlsx, or .csv with the same columns). Every row is created as a regular user
          account, approved immediately. Each row is validated on its own, so a few bad rows do not stop the good ones.
        </div>
        <ErrorBox error={error} />
        <div className="field">
          <label>File</label>
          <input ref={fileRef} type="file" accept=".xlsx,.csv" onChange={(e) => setFile(e.target.files[0] || null)} />
        </div>
        {result && (
          <div style={{ marginBottom: 12 }}>
            <div className="alert success">{result.created} account(s) created.</div>
            {result.failed.length > 0 && (
              <div className="alert error">
                {result.failed.length} row(s) could not be imported:
                <ul style={{ marginTop: 6, marginBottom: 0 }}>
                  {result.failed.map((f, i) => (
                    <li key={i}>
                      Row {f.row} ({f.name}): {f.error}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="secondary" onClick={onClose}>
            {result ? 'Close' : 'Cancel'}
          </button>
          {!result || result.failed.length > 0 ? (
            <button disabled={busy || !file}>{busy ? 'Importing…' : 'Import'}</button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ edit details (admin, applies at once) */
const ASSET_GROUP_OPTIONS = [
  { key: 'it_major', label: 'IT Assets (Laptops, Desktops, Servers, Printers…)' },
  { key: 'it_minor', label: 'IT Accessories (Keyboard, Mouse, Webcam…)' },
  { key: 'office_equipment', label: 'Office Equipment (AC, UPS…)' },
  { key: 'non_it_machine', label: 'Foundry Machines (HDPC, LPDC, VMC…)' },
];

function PermissionsModal({ person, onClose, onDone }) {
  const [permissions, setPermissions] = useState({
    is_hall_manager: !!person.is_hall_manager,
    is_asset_manager: !!person.is_asset_manager,
    can_view_asset_details: !!person.can_view_asset_details,
    can_create_assets: !!person.can_create_assets,
    create_asset_groups: person.create_asset_groups || [],
    can_create_amc: !!person.can_create_amc,
    amc_category: person.amc_category || [],
    can_create_license: !!person.can_create_license,
    can_create_vendor: !!person.can_create_vendor,
    can_view_asset_history: !!person.can_view_asset_history,
    can_view_asset_repairs: !!person.can_view_asset_repairs,
    can_view_all_tickets: !!person.can_view_all_tickets,
    can_view_amc_dashboard: !!person.can_view_amc_dashboard,
    can_view_license_dashboard: !!person.can_view_license_dashboard,
    can_view_my_assets: !!person.can_view_my_assets,
    can_assign_assets: !!person.can_assign_assets,
    can_revoke_assets: !!person.can_revoke_assets,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toggle = (key) => (e) => setPermissions((p) => ({ ...p, [key]: e.target.checked }));
  const toggleGroup = (gk) => setPermissions((p) => {
    const cur = Array.isArray(p.create_asset_groups) ? p.create_asset_groups : [];
    return { ...p, create_asset_groups: cur.includes(gk) ? cur.filter((x) => x !== gk) : [...cur, gk] };
  });
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api(`/api/admin/users/${person.id}/permissions`, { method: 'PATCH', json: permissions });
      onDone(`Permissions updated for ${person.name}.`);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const PermRow = ({ k, label, desc }) => (
    <div className="field" style={{ marginBottom: 10 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 500 }}>
        <input type="checkbox" checked={permissions[k]} onChange={toggle(k)} />
        {label}
      </label>
      {desc && <div className="muted small" style={{ marginLeft: 24 }}>{desc}</div>}
    </div>
  );

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal"
        style={{ maxWidth: 880, width: '95vw', maxHeight: 'calc(100vh - 60px)', overflowY: 'auto', display: 'flex', flexDirection: 'column' }}
        onSubmit={save}
      >
        {/* Header */}
        <div style={{ marginBottom: 12 }}>
          <h2 style={{ margin: '0 0 2px' }}>Permissions — {person.name}</h2>
          <div className="muted small">@{person.username} · {person.department} · <span style={{ textTransform: 'capitalize' }}>{person.role}</span></div>
        </div>
        <ErrorBox error={error} />

        {/* Landscape 2-column layout */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 28px', alignItems: 'start' }}>

          {/* LEFT column: Roles + Asset Management */}
          <div>
            <div style={{ fontWeight: 600, marginBottom: 8, borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>Roles</div>
            <PermRow k="is_hall_manager" label="Hall Manager" desc="Can manage halls and approve / reject / cancel hall booking requests." />
            <PermRow k="is_asset_manager" label="Asset Manager" desc="Full access to all assets, vendors and AMC contracts — same as admin for that area." />

            <div style={{ fontWeight: 600, margin: '14px 0 8px', borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>Asset Management</div>
            <PermRow k="can_view_asset_details" label="View Full Asset Catalog" desc="Can browse all company asset records and their full history in the admin view." />
            <PermRow k="can_create_assets" label="Add New Assets" desc="Can register new devices / equipment to inventory. Cannot edit or delete existing records." />
            {permissions.can_create_assets && (
              <div style={{ marginLeft: 24, marginBottom: 10, padding: '8px 12px', background: 'var(--surface2)', borderRadius: 6 }}>
                <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Allowed asset groups <span className="muted">(leave all unchecked = all groups)</span></div>
                {ASSET_GROUP_OPTIONS.map(({ key, label }) => (
                  <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, cursor: 'pointer', fontSize: '0.9em' }}>
                    <input type="checkbox" checked={permissions.create_asset_groups.includes(key)} onChange={() => toggleGroup(key)} />
                    {label}
                  </label>
                ))}
              </div>
            )}
            <PermRow k="can_create_amc" label="Create AMC Contracts" desc="Can create new AMC contracts. Cannot edit, renew or delete existing ones." />
            {permissions.can_create_amc && (
              <div style={{ marginLeft: 24, marginBottom: 10, padding: '8px 12px', background: 'var(--surface2)', borderRadius: 6 }}>
                <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>AMC Category Restriction <span className="muted" style={{ fontWeight: 400 }}>(leave all unchecked = all categories)</span></div>
                {[
                  { value: 'it', label: 'IT Assets', desc: 'Desktops, Laptops, Printers…' },
                  { value: 'non_it', label: 'Non-IT Assets', desc: 'AC, Machines, Equipment…' },
                ].map(({ value, label, desc }) => {
                  const checked = (permissions.amc_category || []).includes(value);
                  return (
                    <label key={value} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, cursor: 'pointer', fontSize: '0.9em' }}>
                      <input type="checkbox" checked={checked}
                        onChange={() => setPermissions(p => {
                          const cur = Array.isArray(p.amc_category) ? p.amc_category : [];
                          return { ...p, amc_category: checked ? cur.filter(v => v !== value) : [...cur, value] };
                        })} />
                      <span style={{ fontWeight: 500 }}>{label}</span>
                      <span className="muted small">— {desc}</span>
                    </label>
                  );
                })}
              </div>
            )}
            <PermRow k="can_create_license" label="Create Software Licenses" desc="Can create new software license pools. Cannot edit, assign or delete existing ones." />
            <PermRow k="can_create_vendor" label="Add Vendors" desc="Can register new vendors. Cannot edit, deactivate or delete existing vendor records." />
          </div>

          {/* RIGHT column: My Assets Dashboard + HOD Permissions + My Assigned Devices */}
          <div>
            <div style={{ fontWeight: 600, marginBottom: 8, borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>My Assets Dashboard</div>
            <PermRow k="can_view_my_assets" label="Allow My Assets" desc="User can see the My Assets page (assigned devices, AMC contracts, licenses)." />

            {person.role === 'hod' && (
              <>
                <div style={{ fontWeight: 600, margin: '14px 0 8px', borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>HOD Permissions</div>
                <PermRow k="can_assign_assets" label="Assign Department Assets" desc="HOD can assign company assets to employees within their department." />
                <PermRow k="can_revoke_assets" label="Revoke Department Assets" desc="HOD can revoke assets assigned to employees within their department." />
              </>
            )}

            <div style={{ fontWeight: 600, margin: '14px 0 8px', borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>My Assigned Devices</div>
            <div className="muted small" style={{ marginBottom: 8 }}>Controls what the employee sees on their own assigned device detail page.</div>
            <PermRow k="can_view_asset_history" label="View Device Activity History" desc="Employee can see the History tab showing all events for their assigned device." />
            <PermRow k="can_view_asset_repairs" label="View Repair & Maintenance Records" desc="Employee can see the Repair & Maintenance tab for their assigned device." />
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 20, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <button type="button" className="secondary" onClick={onClose}>Cancel</button>
          <button disabled={busy}>{busy ? 'Saving…' : 'Save permissions'}</button>
        </div>
      </form>
    </div>
  );
}

function PasswordModal({ person, onClose, onDone, itSupportMode = false }) {
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const endpoint = itSupportMode
      ? `/api/it-support/users/${person.id}/password`
      : `/api/admin/users/${person.id}/password`;
    try {
      await api(endpoint, { method: 'PATCH', json: { new_password: pw } });
      onDone(`${person.name}'s password was changed. Tell them the new password directly; they can sign in with it right away and should change it under Profile.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (await copyText(pw)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } // otherwise the password is visible to copy by hand
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save}>
        <h2>Reset password</h2>
        <div className="muted small" style={{ marginBottom: 12 }}>
          For <b>{person.name}</b> (@{person.username}, {person.email}). No existing password is needed. Their current password stops working.
        </div>
        <ErrorBox error={error} />
        <div className="field">
          <label>New password (at least 8 characters)</label>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input type={show ? 'text' : 'password'} value={pw} onChange={(e) => setPw(e.target.value)} required minLength={8} maxLength={72} autoComplete="new-password" />
            <button type="button" className="secondary" onClick={() => { setPw(makePassword()); setShow(true); }} style={{ whiteSpace: 'nowrap' }}>
              Generate
            </button>
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            <button type="button" className="secondary sm" onClick={() => setShow(!show)}>
              {show ? 'Hide' : 'Show'}
            </button>
            <button type="button" className="secondary sm" onClick={copy} disabled={!pw}>
              {copied ? 'Copied ✓' : 'Copy'}
            </button>
          </div>
        </div>
        <div className="muted small" style={{ marginBottom: 12 }}>
          The password is not sent by email. Give it to {person.name.split(' ')[0]} in person or by phone, and ask them to change it under Profile.
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy || pw.length < 8}>{busy ? 'Saving…' : 'Set new password'}</button>
        </div>
      </form>
    </div>
  );
}

function EditModal({ person, onClose, onDone }) {
  const [f, setF] = useState({ name: person.name, username: person.username || '', email: person.email, department: person.department });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/admin/users/${person.id}`, { method: 'PATCH', json: f });
      onDone(`${f.name}'s details were updated.${f.username.trim().toLowerCase() !== (person.username || '') ? ' They now sign in with the new username.' : ''}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save}>
        <h2>Edit details</h2>
        <div className="muted small" style={{ marginBottom: 12 }}>Changes made here apply immediately.</div>
        <ErrorBox error={error} />
        <div className="field">
          <label>Name</label>
          <input value={f.name} onChange={set('name')} required minLength={2} />
        </div>
        <div className="field">
          <label>Username (used to sign in)</label>
          <input value={f.username} onChange={set('username')} required minLength={3} maxLength={40} />
        </div>
        <div className="field">
          <label>Email (contact address, can be shared)</label>
          <input type="email" value={f.email} onChange={set('email')} required />
        </div>
        <div className="field">
          <label>Department</label>
          <DepartmentSelect value={f.department} onChange={set('department')} current={person.department} />
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ change role */
function RoleModal({ person, onClose, onDone }) {
  const [role, setRole] = useState(['support', 'hod'].includes(person.role) ? person.role : 'user');
  const [subs, setSubs] = useState(person.sub_types || []);
  const [alsoSupport, setAlsoSupport] = useState(person.role === 'hod' && !!person.is_support);
  const [supportSubs, setSupportSubs] = useState(person.role === 'hod' ? person.sub_types || [] : []);
  const [canPostNotices, setCanPostNotices] = useState(!!person.can_post_notices);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const roleNoun = (r) =>
    r === 'support'
      ? `support member (${subs.map(subLabel).join(', ')})`
      : r === 'hod'
      ? `HOD for ${person.department}${alsoSupport ? ` (also support: ${supportSubs.map(subLabel).join(', ')})` : ''}`
      : 'user';

  const save = async (e) => {
    e.preventDefault();
    if (role === 'support' && subs.length === 0) return setError('Choose at least one category for the support member');
    if (role === 'hod' && alsoSupport && supportSubs.length === 0) return setError('Choose at least one category for the support side of this HOD');
    if (role === person.role && role === 'user') return onClose();
    setBusy(true);
    setError('');
    try {
      const r = await api(`/api/admin/users/${person.id}/role`, {
        method: 'PATCH',
        json: { role, sub_types: role === 'support' ? subs : [], can_post_notices: role === 'support' ? canPostNotices : false },
      });
      if (role === 'hod') {
        await api(`/api/admin/users/${person.id}/hod-support`, {
          method: 'PATCH',
          json: { enabled: alsoSupport, sub_types: alsoSupport ? supportSubs : [], can_post_notices: alsoSupport ? canPostNotices : false },
        });
      }
      let m = `${person.name} is now a ${roleNoun(role)}.`;
      if (r.reassigned) m += ` ${r.reassigned} open ticket(s) were handed to other support members.`;
      if (r.unassigned) m += ` ${r.unassigned} open ticket(s) have no assignee because nobody else was available. Assign them from All Tickets.`;
      onDone(m);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save}>
        <h2>Change role: {person.name}</h2>
        <div className="muted small" style={{ marginBottom: 12 }}>
          {person.email} · {person.department}
        </div>
        <ErrorBox error={error} />
        <div className="field">
          <label>Role</label>
          <Select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="user">User (raises tickets)</option>
            <option value="support">Support (resolves tickets)</option>
            <option value="hod">HOD (views all of {person.department}'s tickets, read-only)</option>
          </Select>
        </div>
        {role === 'support' && (
          <div className="field">
            <label>Which category will they handle? *</label>
            <SubTypeChecks value={subs} onChange={setSubs} department={person.department} />
            <div className="muted small" style={{ marginTop: 6 }}>
              New tickets of these categories can be auto-assigned to them.
            </div>
            <label className="row" style={{ gap: 6, fontWeight: 400, marginTop: 10 }}>
              <input type="checkbox" checked={canPostNotices} onChange={(e) => setCanPostNotices(e.target.checked)} />
              Can post System Notices <span className="muted small">(broadcast alerts to every user's dashboard)</span>
            </label>
          </div>
        )}
        {role === 'hod' && (
          <div className="alert info">
            They will see every complaint raised by anyone in {person.department} - who raised it and its current status - but
            cannot change status, comment on, or email about tickets they did not raise themselves.
          </div>
        )}
        {role === 'hod' && (
          <div className="field">
            <label className="row" style={{ gap: 6, fontWeight: 400 }}>
              <input type="checkbox" checked={alsoSupport} onChange={(e) => setAlsoSupport(e.target.checked)} /> Also a support member (HOD + Support)
            </label>
            {alsoSupport && (
              <>
                <div className="muted small" style={{ margin: '6px 0' }}>
                  Which category will they additionally handle? New tickets of these categories can be auto-assigned to them, same as a
                  regular support member, on top of their normal HOD view.
                </div>
                <SubTypeChecks value={supportSubs} onChange={setSupportSubs} department={person.department} />
                <label className="row" style={{ gap: 6, fontWeight: 400, marginTop: 10 }}>
                  <input type="checkbox" checked={canPostNotices} onChange={(e) => setCanPostNotices(e.target.checked)} />
                  Can post System Notices <span className="muted small">(broadcast alerts to every user's dashboard)</span>
                </label>
              </>
            )}
          </div>
        )}
        {(role === 'user' || role === 'hod') && person.role === 'support' && (
          <div className="alert info">Their open tickets will be handed to other available support members of the same category.</div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy}>{busy ? 'Saving…' : 'Save role'}</button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ support team */
function SubTypeChecks({ value, onChange, department }) {
  const { items } = useCategories();
  const dept = (department || '').trim().toLowerCase();
  // only this person's own department's categories - plus any disabled/cross-department one they already hold
  const names = dept ? items.filter((c) => (c.department || '').trim().toLowerCase() === dept).map((c) => c.name) : items.map((c) => c.name);
  const options = [...names, ...value.filter((v) => !names.includes(v))];
  const toggle = (s) => onChange(value.includes(s) ? value.filter((x) => x !== s) : [...value, s]);
  return (
    <div className="checks">
      {options.map((s) => (
        <label key={s}>
          <input type="checkbox" checked={value.includes(s)} onChange={() => toggle(s)} /> {subLabel(s)}
        </label>
      ))}
    </div>
  );
}

function SupportTeam({ notify }) {
  const [pwFor, setPwFor] = useState(null);
  const { data, error, loading, reload } = useFetch(() => api('/api/admin/support'), []);
  const [editId, setEditId] = useState(null);
  const [edit, setEdit] = useState({ sub_types: [], availability: 'available', can_post_notices: false });
  const [filterDept, setFilterDept] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [filterQ, setFilterQ] = useState('');
  const depts = useFetch(() => api('/api/departments/manage'), []).data || [];
  const { items: categories } = useCategories();

  // category names that belong to the selected department (drives the Category dropdown options)
  const deptCategoryNames = filterDept
    ? categories.filter((c) => (c.department || '').trim().toLowerCase() === filterDept.trim().toLowerCase()).map((c) => c.name)
    : categories.map((c) => c.name);

  // reset category filter when department changes
  const handleDeptChange = (e) => {
    setFilterDept(e.target.value);
    setFilterCat('');
  };

  const exportSupport = async () => {
    try {
      const blob = await api('/api/admin/support/export', { blob: true });
      downloadBlob(blob, 'support-team-export.xlsx');
    } catch (e) {
      notify('', e.message);
    }
  };

  const startEdit = (m) => {
    setEditId(m.id);
    setEdit({ sub_types: m.sub_types, availability: m.availability, can_post_notices: !!m.can_post_notices });
  };

  const saveEdit = async (m) => {
    if (edit.sub_types.length === 0) return notify('', 'A support member needs at least one sub-type');
    try {
      await api(`/api/admin/support/${m.id}`, { method: 'PATCH', json: edit });
      notify(`${m.name} updated`);
      setEditId(null);
      reload();
    } catch (err) {
      notify('', err.message);
    }
  };

  const quickAvailability = async (m) => {
    const next = m.availability === 'available' ? 'on_leave' : 'available';
    try {
      await api(`/api/admin/support/${m.id}`, { method: 'PATCH', json: { availability: next } });
      notify(`${m.name} is now ${next === 'on_leave' ? 'On Leave' : 'Available'}`);
      reload();
    } catch (err) {
      notify('', err.message);
    }
  };

  return (
    <div>
      {pwFor && (
        <PasswordModal
          person={pwFor}
          onClose={() => setPwFor(null)}
          onDone={(m) => {
            setPwFor(null);
            notify(m);
          }}
        />
      )}
      <div className="card">
        <h2>Support User</h2>
        <FilterBar>
          <div>
            <label>Search</label>
            <input value={filterQ} onChange={(e) => setFilterQ(e.target.value)} placeholder="Name, username, email…" />
          </div>
          <div>
            <label>Department</label>
            <Select value={filterDept} onChange={handleDeptChange}>
              <option value="">All departments</option>
              {depts.map((d) => (
                <option key={d.id} value={d.name}>{d.name}{d.is_active ? '' : ' (disabled)'}</option>
              ))}
            </Select>
          </div>
          <div>
            <label>Category</label>
            <Select value={filterCat} onChange={(e) => setFilterCat(e.target.value)}>
              <option value="">All categories</option>
              {deptCategoryNames.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </Select>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', marginLeft: 'auto', marginRight: 0, flex: '0 0 auto', minWidth: 0, maxWidth: 'none' }}>
            <label style={{ visibility: 'hidden', fontSize: 12, marginBottom: 4 }}>_</label>
            <button type="button" className="secondary" onClick={exportSupport}
              style={{ height: 36, padding: '0 16px', whiteSpace: 'nowrap', width: 'fit-content' }}>
              Export
            </button>
          </div>
        </FilterBar>
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : data && data.length === 0 ? (
          <div className="empty">No support members yet.</div>
        ) : (
          data && (() => {
            const q = filterQ.trim().toLowerCase();
            const filtered = data.filter((m) =>
              (!filterDept || m.department === filterDept) &&
              (!filterCat || m.sub_types.includes(filterCat)) &&
              (!q || m.name?.toLowerCase().includes(q) || m.username?.toLowerCase().includes(q) || m.email?.toLowerCase().includes(q))
            );
            return (
            <div className="table-wrap tt-scroll">
              {filtered.length === 0 && (
                <div className="empty">No support members match the selected filters.</div>
              )}
              {filtered.length > 0 && <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Department</th>
                    <th>Sub-types</th>
                    <th>Availability</th>
                    <th>Notices</th>
                    <th>Open tickets</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((m) =>
                    editId === m.id ? (
                      <tr key={m.id}>
                        <td>
                          <b>{m.name}</b>
                          <div className="muted small">@{m.username} · {m.email}</div>
                        </td>
                        <td>{m.department}</td>
                        <td>
                          <SubTypeChecks value={edit.sub_types} onChange={(v) => setEdit({ ...edit, sub_types: v })} department={m.department} />
                        </td>
                        <td>
                          <Select value={edit.availability} onChange={(e) => setEdit({ ...edit, availability: e.target.value })}>
                            <option value="available">Available</option>
                            <option value="on_leave">On leave</option>
                          </Select>
                        </td>
                        <td>
                          <label className="row" style={{ gap: 4, fontWeight: 400, whiteSpace: 'nowrap' }}>
                            <input type="checkbox" checked={edit.can_post_notices} onChange={(e) => setEdit({ ...edit, can_post_notices: e.target.checked })} />
                          </label>
                        </td>
                        <td>{m.open_tickets}</td>
                        <td>
                          <div className="row">
                            <button className="sm" onClick={() => saveEdit(m)}>
                              Save
                            </button>
                            <button className="secondary sm" onClick={() => setEditId(null)}>
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      <tr key={m.id}>
                        <td>
                          <b>{m.name}</b>
                          <div className="muted small">@{m.username} · {m.email}</div>
                        </td>
                        <td>{m.department}</td>
                        <td>
                          <div className="chips">
                            {m.sub_types.map((s) => (
                              <span key={s} className="chip">
                                {subLabel(s)}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <Badge kind={`av-${m.availability}`}>{m.availability === 'on_leave' ? 'On leave' : 'Available'}</Badge>
                        </td>
                        <td>{m.can_post_notices ? <Badge kind="bk-approved">Yes</Badge> : <span className="muted small">—</span>}</td>
                        <td>{m.open_tickets}</td>
                        <td>
                          <div className="row">
                            <button className="secondary sm" onClick={() => quickAvailability(m)}>
                              {m.availability === 'available' ? 'Mark on leave' : 'Mark available'}
                            </button>
                            <button className="secondary sm" onClick={() => startEdit(m)}>
                              Edit
                            </button>
                            <RowMenu items={[{ label: 'Reset password', onClick: () => setPwFor(m) }]} />
                          </div>
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>}
            </div>
            );
          })()
        )}
      </div>
    </div>
  );
}
