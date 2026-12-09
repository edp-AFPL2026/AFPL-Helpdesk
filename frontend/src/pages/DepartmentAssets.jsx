import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Badge, ErrorBox, Loading, fmtDay, useFetch } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';

const STATUS_LABEL = {
  in_use: 'In use', upcoming: 'Upcoming (ordered)', in_store: 'In store (spare)', under_repair: 'Under repair',
  expired: 'Expired', lost: 'Lost',
};
const STATUS_BADGE = {
  in_use: 'bk-approved', upcoming: 'bk-pending', in_store: 'bk-pending', under_repair: 'bk-repair',
  expired: 'bk-expired', lost: 'bk-cancelled',
};
const AMC_BADGE = { active: 'bk-approved', expired: 'bk-expired', cancelled: 'bk-cancelled' };

// Click-to-sort column headings, shared by every table on this page - a local sort over whatever the
// current tab already loaded, so switching sort order never re-queries the server.
const SORT_ARROW = { '': '⇅', asc: '▲', desc: '▼' };
const cmp = (x, y) => (x == null && y == null ? 0 : x == null ? 1 : y == null ? -1 : x < y ? -1 : x > y ? 1 : 0);
function SortTh({ col, label, className, sort, setSort }) {
  const dir = sort.col === col ? sort.dir : '';
  const next = dir === '' ? 'asc' : dir === 'asc' ? 'desc' : '';
  return (
    <th className={className}>
      <button type="button" className="sort-btn" onClick={() => setSort(next === '' ? { col: '', dir: '' } : { col, dir: next })}>
        {label} <span className={dir ? 'on' : ''}>{SORT_ARROW[dir]}</span>
      </button>
    </th>
  );
}

// NULL owner_department on an asset created before that column existed means "owner == current
// department" - the backend's _owner_department() COALESCE, mirrored here for display.
const ownerOf = (a) => a.owner_department || a.department;
const sameDept = (a, b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

// Who is actually USING this asset right now: the assignee's own personal department when it has an
// assignee (this is the authoritative signal - a person's department doesn't go stale the way an asset's
// `department` column can when it was moved straight to an employee without an explicit department
// transfer); for an unassigned asset (spare/in-store/lost) there's no assignee to ask, so the asset's own
// `department` column is the only signal and is used as-is.
const inUseDeptOf = (a) => (a.assigned_to ? a.assigned_to_department : a.department);

/** One AMC table, reused for both the "In Use AMC" and "Owned AMC" sections of the AMC tab. */
function AmcTable({ contracts, navigate, emptyMessage }) {
  const [sort, setSort] = useState({ col: '', dir: '' });
  if (contracts.length === 0) return <div className="empty">{emptyMessage}</div>;
  const sorted = [...contracts].sort((x, y) => {
    if (!sort.col) return 0;
    const dir = sort.dir === 'desc' ? -1 : 1;
    if (sort.col === 'code') return dir * cmp(x.code, y.code);
    if (sort.col === 'title') return dir * cmp(x.title, y.title);
    if (sort.col === 'vendor') return dir * cmp(x.vendor?.name, y.vendor?.name);
    if (sort.col === 'ends') return dir * cmp(x.end_date, y.end_date);
    return 0;
  });
  return (
    <div className="table-wrap">
      <table className="row-click">
        <thead>
          <tr>
            <SortTh col="code" label="Code" sort={sort} setSort={setSort} />
            <SortTh col="title" label="Title" sort={sort} setSort={setSort} />
            <th className="hide-tablet">SAP code</th>
            <SortTh col="vendor" label="Vendor" className="hide-tablet" sort={sort} setSort={setSort} />
            <th>Status</th>
            <SortTh col="ends" label="Ends" sort={sort} setSort={setSort} />
            <th className="hide-tablet">Assets covered</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((c) => (
            <tr key={c.id} onClick={() => navigate(`/department-assets/amc/${c.id}`)} style={{ cursor: 'pointer' }}>
              <td><b>{c.code}</b></td>
              <td>{c.title}</td>
              <td className="hide-tablet">{c.sap_code || '-'}</td>
              <td className="hide-tablet">{c.vendor?.name || '-'}</td>
              <td>
                <Badge kind={AMC_BADGE[c.status] || 'bk-pending'}>
                  {c.is_expired ? 'Expired' : c.is_expiring_soon ? 'Expiring soon' : c.status}
                </Badge>
              </td>
              <td>{fmtDay(c.end_date)}</td>
              <td className="hide-tablet">{(c.assets || []).map((a) => a.tag).join(', ') || '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function DepartmentAssets() {
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    document.title = 'Department Assets · Aakar Foundry IT Helpdesk';
  }, []);
  const { data, error, loading } = useFetch(() => api('/api/assets/department'), []);
  const { data: contracts, error: amcError, loading: amcLoading } = useFetch(() => api('/api/amc/department'), []);
  const { data: deptLicenses, loading: licLoading } = useFetch(() => api('/api/licenses/department'), []);

  // "In Use Assets" (default) - assets whose current USER (the person it's assigned to) belongs to my
  // department right now, regardless of what the asset's own `department` column says.
  // "Owned Assets" - everything my department owns (bought/holds the budget for), wherever it currently
  // sits and whoever currently uses it - so an owning HOD can always find something even while another
  // department's person is using it.
  const [tab, setTab] = useState('inuse');
  const [assetSort, setAssetSort] = useState({ col: '', dir: '' });
  const [memberSort, setMemberSort] = useState({ col: '', dir: '' });

  const owned = (a) => sameDept(ownerOf(a), user.department); // my department owns it outright
  const inUse = (a) => sameDept(inUseDeptOf(a), user.department); // one of my people is actually using it
  const onLoanHere = (a) => inUse(a) && !owned(a); // one of my people is using it, but another department owns it
  const outOnLoan = (a) => owned(a) && !inUse(a); // I own it, but it's actually in use by another department's person

  const inUseAssets = useMemo(() => (data || []).filter(inUse), [data, user.department]);
  const ownedAssets = useMemo(() => (data || []).filter(owned), [data, user.department]);
  const list = tab === 'owned' ? ownedAssets : inUseAssets;
  const sortedList = [...list].sort((x, y) => {
    if (!assetSort.col) return 0;
    const dir = assetSort.dir === 'desc' ? -1 : 1;
    if (assetSort.col === 'tag') return dir * cmp(x.tag, y.tag);
    if (assetSort.col === 'type') return dir * cmp(`${x.type} ${x.brand || ''}`, `${y.type} ${y.brand || ''}`);
    if (assetSort.col === 'assignee') return dir * cmp(x.assigned_to?.name, y.assigned_to?.name);
    if (assetSort.col === 'location') return dir * cmp(x.location, y.location);
    if (assetSort.col === 'status') return dir * cmp(STATUS_LABEL[x.status], STATUS_LABEL[y.status]);
    return 0;
  });
  const inUseAssetIds = useMemo(() => new Set(inUseAssets.map((a) => a.id)), [inUseAssets]);
  const ownedAssetIds = useMemo(() => new Set(ownedAssets.map((a) => a.id)), [ownedAssets]);
  // "Your Dept AMC" - contracts covering at least one asset OWNED by my department (wherever it currently
  // sits). This is the primary section - my department is responsible for these contracts.
  const ownedAmc = useMemo(
    () => (contracts || []).filter((c) => (c.assets || []).some((a) => ownedAssetIds.has(a.id))),
    [contracts, ownedAssetIds]
  );
  // "In Use (Borrowed)" - contracts for assets my people are USING but that my department does NOT own.
  // Mutually exclusive with ownedAmc: if a contract covers any asset owned by my dept, it goes to ownedAmc
  // only, so the same record never appears in both sections.
  const borrowedAmc = useMemo(
    () => (contracts || []).filter((c) =>
      (c.assets || []).some((a) => inUseAssetIds.has(a.id)) &&
      !(c.assets || []).some((a) => ownedAssetIds.has(a.id))
    ),
    [contracts, inUseAssetIds, ownedAssetIds]
  );

  // "By Member" - how many assets each of my own department's people currently has in hand, derived from
  // the already-correct inUseAssets list (every row there is, by definition, used by someone in my own
  // department, or has no assignee at all).
  const byMember = useMemo(() => {
    const counts = new Map(); // user id -> { id, name, count }
    for (const a of inUseAssets) {
      if (!a.assigned_to) continue;
      const key = a.assigned_to.id;
      const prev = counts.get(key);
      counts.set(key, { id: key, name: a.assigned_to.name, count: (prev?.count || 0) + 1 });
    }
    return [...counts.values()].sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));
  }, [inUseAssets]);

  const sortedByMember = [...byMember].sort((x, y) => {
    if (!memberSort.col) return 0;
    const dir = memberSort.dir === 'desc' ? -1 : 1;
    if (memberSort.col === 'member') return dir * cmp(x.name, y.name);
    if (memberSort.col === 'count') return dir * cmp(x.count, y.count);
    return 0;
  });

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Department Assets</h1>
          <span className="muted">What your department owns and what your people currently have in hand, plus the AMC contracts covering any of it</span>
        </div>
      </div>

      <div className="tabs" style={{ marginBottom: 14 }}>
        <button type="button" className={tab === 'inuse' ? 'active' : ''} onClick={() => setTab('inuse')}>
          In Use Assets{data ? ` (${inUseAssets.length})` : ''}
        </button>
        <button type="button" className={tab === 'amc' ? 'active' : ''} onClick={() => setTab('amc')}>
          AMC{contracts ? ` (${ownedAmc.length + borrowedAmc.length})` : ''}
        </button>
        <button type="button" className={tab === 'byMember' ? 'active' : ''} onClick={() => setTab('byMember')}>
          By Member{data ? ` (${byMember.length})` : ''}
        </button>
        <button type="button" className={tab === 'owned' ? 'active' : ''} onClick={() => setTab('owned')}>
          Owned Assets{data ? ` (${ownedAssets.length})` : ''}
        </button>
        <button type="button" className={tab === 'licenses' ? 'active' : ''} onClick={() => setTab('licenses')}>
          Licenses{deptLicenses ? ` (${deptLicenses.length})` : ''}
        </button>
      </div>

      {tab === 'inuse' || tab === 'owned' ? (
        <div className="card">
          <ErrorBox error={error} />
          {loading && !data ? (
            <Loading />
          ) : list.length === 0 ? (
            <div className="empty">
              {tab === 'owned' ? 'Your department doesn\'t own any assets yet.' : 'None of your department\'s people currently have an asset in hand.'}
            </div>
          ) : (
            <div className="table-wrap">
              <table className="row-click">
                <thead>
                  <tr>
                    <SortTh col="tag" label="Tag" sort={assetSort} setSort={setAssetSort} />
                    <SortTh col="type" label="Type / Brand" sort={assetSort} setSort={setAssetSort} />
                    <th className="hide-tablet">Serial</th>
                    <th className="hide-tablet">SAP code</th>
                    <SortTh col="assignee" label="Assigned to" sort={assetSort} setSort={setAssetSort} />
                    <SortTh col="location" label="Location" className="hide-tablet" sort={assetSort} setSort={setAssetSort} />
                    <SortTh col="status" label="Status" sort={assetSort} setSort={setAssetSort} />
                    <th>{tab === 'owned' ? 'Currently with' : 'Ownership'}</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedList.map((a) => (
                    <tr key={a.id} onClick={() => navigate(`/department-assets/assets/${a.id}`)} style={{ cursor: 'pointer' }}>
                      <td><b>{a.tag}</b></td>
                      <td>
                        <b>{a.type}</b>
                        {a.brand ? ` · ${a.brand}${a.model ? ' ' + a.model : ''}` : ''}
                      </td>
                      <td className="hide-tablet">{a.serial_number || '-'}</td>
                      <td className="hide-tablet">{a.sap_product_code || '-'}</td>
                      <td>{a.assigned_to ? a.assigned_to.name : <span className="muted">Unassigned</span>}</td>
                      <td className="hide-tablet">{a.location || '-'}</td>
                      <td>
                        <Badge kind={STATUS_BADGE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                      </td>
                      <td>
                        {tab === 'owned' ? (
                          outOnLoan(a) ? (
                            <span className="badge bk-repair" title="Owned by you, currently in use by another department's person">
                              In use by {inUseDeptOf(a) || 'another department'}
                            </span>
                          ) : (
                            <span className="muted small">With your department</span>
                          )
                        ) : onLoanHere(a) ? (
                          <span className="badge bk-pending" title={`Owned by ${ownerOf(a)}`}>Owned by {ownerOf(a)}</span>
                        ) : (
                          <span className="muted small">Owned</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : tab === 'amc' ? (
        <div className="card">
          <ErrorBox error={amcError} />
          {amcLoading && !contracts ? (
            <Loading />
          ) : (
            contracts && (
              <>
                <div className="card-head"><h2>Your Department's AMC</h2><span className="muted">Contracts covering an asset your department owns</span></div>
                <AmcTable contracts={ownedAmc} navigate={navigate} emptyMessage="No AMC contracts are linked to assets owned by your department." />

                {borrowedAmc.length > 0 && (
                  <>
                    <div className="card-head" style={{ marginTop: 20 }}><h2>In Use (Borrowed)</h2><span className="muted">Contracts for equipment your people use but another department owns</span></div>
                    <AmcTable contracts={borrowedAmc} navigate={navigate} emptyMessage="" />
                  </>
                )}
              </>
            )
          )}
        </div>
      ) : tab === 'licenses' ? (
        <div className="card">
          {licLoading && !deptLicenses ? (
            <Loading />
          ) : !deptLicenses || deptLicenses.length === 0 ? (
            <div className="empty">No licenses are linked to your department.</div>
          ) : (() => {
            const isSameDept = (d) => d && user.department &&
              d.trim().toLowerCase() === user.department.trim().toLowerCase();
            const ownedLics   = deptLicenses.filter((l) => isSameDept(l.department));
            const crossLics   = deptLicenses.filter((l) => !isSameDept(l.department));

            const LicRow = ({ lic, showOwner }) => (
              <tr key={lic.id} onClick={() => navigate(`/admin/licenses/${lic.id}`)} style={{ cursor: 'pointer' }}>
                <td>
                  <div style={{ fontWeight: 600 }}>{lic.name}</div>
                  <div className="muted small" style={{ fontFamily: 'monospace' }}>{lic.code}</div>
                </td>
                <td>{lic.publisher || '—'}</td>
                <td>{lic.license_type}</td>
                <td>{lic.total_seats}</td>
                <td>{lic.assigned_seats} / {lic.total_seats}</td>
                <td>{lic.expiry_date ? fmtDay(lic.expiry_date) : <span className="muted">Never</span>}</td>
                {showOwner && (
                  <td>
                    <span className="badge bk-pending" style={{ fontSize: 11 }}>
                      {lic.department || 'No dept'}
                    </span>
                  </td>
                )}
                <td>
                  <Badge kind={lic.is_expired ? 'bk-rejected' : lic.is_expiring_soon ? 'bk-pending' : 'bk-approved'}>
                    {lic.is_expired ? 'Expired' : lic.is_expiring_soon ? 'Expiring soon' : 'Active'}
                  </Badge>
                </td>
              </tr>
            );

            const LicTable = ({ items, showOwner }) => (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>License</th>
                      <th>Publisher</th>
                      <th>Type</th>
                      <th>Qty</th>
                      <th>Used</th>
                      <th>Expiry</th>
                      {showOwner && <th>Owned by</th>}
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((lic) => <LicRow key={lic.id} lic={lic} showOwner={showOwner} />)}
                  </tbody>
                </table>
              </div>
            );

            return (
              <>
                {ownedLics.length > 0 && (
                  <>
                    <div className="card-head">
                      <div>
                        <h2>Your Department's Licenses</h2>
                        <span className="muted">License pools tagged to {user.department}</span>
                      </div>
                    </div>
                    <LicTable items={ownedLics} showOwner={false} />
                  </>
                )}

                {crossLics.length > 0 && (
                  <>
                    <div className="card-head" style={{ marginTop: ownedLics.length > 0 ? 20 : 0 }}>
                      <div>
                        <h2>Also Used by Your People</h2>
                        <span className="muted">
                          Licenses from other departments where your team members hold a seat or are listed as co-users
                        </span>
                      </div>
                    </div>
                    <LicTable items={crossLics} showOwner />
                  </>
                )}
              </>
            );
          })()}
        </div>
      ) : (
        <div className="card">
          <div className="card-head">
            <div>
              <h2>Assets in use, by member</h2>
              <span className="muted">How many assets each person in your own department currently has in hand</span>
            </div>
          </div>
          {loading && !data ? (
            <Loading />
          ) : byMember.length === 0 ? (
            <div className="empty">Nobody in your department currently has an asset assigned to them.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <SortTh col="member" label="Member" sort={memberSort} setSort={setMemberSort} />
                    <SortTh col="count" label="Assets in use" sort={memberSort} setSort={setMemberSort} />
                  </tr>
                </thead>
                <tbody>
                  {sortedByMember.map((m) => (
                    <tr key={m.id}>
                      <td><b>{m.name}</b></td>
                      <td>{m.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
