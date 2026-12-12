import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Badge, ErrorBox, Loading, Pagination, fmtDay } from '../components/ui.jsx';

import RowMenu from '../components/RowMenu.jsx';

const ASSET_STATUS = {
  in_use: ['In use', 'bk-approved'],
  upcoming: ['Upcoming', 'bk-pending'],
  in_store: ['In store', 'bk-pending'],
  under_repair: ['Under repair', 'bk-repair'],
  expired: ['Expired', 'bk-expired'],
  lost: ['Lost', 'bk-cancelled'],
};

/** Warranty status, worked out from warranty_end the same way the admin Assets page does, so "My Assets"
 * reads consistently with the rest of the app. */
function warrantyStatus(a) {
  if (!a.warranty_end) return null;
  const days = Math.ceil((new Date(a.warranty_end) - new Date()) / 86400000);
  if (days < 0) return ['Warranty expired', 'bk-rejected'];
  if (days <= 30) return ['Warranty expiring soon', 'bk-pending'];
  return ['Under warranty', 'bk-approved'];
}

function contractStatus(contract) {
  if (contract.is_expired) return ['Expired', 'bk-rejected'];
  if (contract.status === 'cancelled') return ['Cancelled', 'bk-cancelled'];
  if (contract.status === 'renewed') return ['Renewed', 'bk-cancelled'];
  if (contract.is_expiring_soon) return ['Expiring soon', 'bk-pending'];
  return [contract.status === 'active' ? 'Active' : contract.status, 'bk-approved'];
}

const stop = (e) => e.stopPropagation();

// Click-to-sort column headings, shared by both tables on this page - a small local sort, since a
// person's own assets/contracts list is never long enough to need a server round-trip for it.
const SORT_ARROW = { '': '⇅', asc: '▲', desc: '▼' };
const cmp = (x, y) => (x == null && y == null ? 0 : x == null ? 1 : y == null ? -1 : x < y ? -1 : x > y ? 1 : 0);
function SortTh({ col, label, className, sort, setSort, setOffset }) {
  const dir = sort.col === col ? sort.dir : '';
  const next = dir === '' ? 'asc' : dir === 'asc' ? 'desc' : '';
  return (
    <th className={className}>
      <button type="button" className="sort-btn" onClick={() => { setSort(next === '' ? { col: '', dir: '' } : { col, dir: next }); setOffset(0); }}>
        {label} <span className={dir ? 'on' : ''}>{SORT_ARROW[dir]}</span>
      </button>
    </th>
  );
}

// Every role - user, support, HOD, admin - gets the same click-through to a dedicated detail page for an
// asset or AMC contract of their own, the same way the HOD's Department Assets page works: a row click (or
// "History" from the row menu) navigates to /my-assets/assets/:id or /my-assets/amc/:id, never an inline
// panel below the table.
export default function MyAssets() {
  const location = useLocation();
  const navigate = useNavigate();
  const showAmc = location.pathname.endsWith('/amc');
  const showLicenses = location.pathname.endsWith('/licenses') || location.pathname.includes('/licenses');
  const activeTab = showLicenses ? 'licenses' : showAmc ? 'amc' : 'assets';
  const [assets, setAssets] = useState([]);
  const [contracts, setContracts] = useState([]);
  const [licenses, setLicenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [assetOffset, setAssetOffset] = useState(0);
  const [contractOffset, setContractOffset] = useState(0);
  const [assetLimit, setAssetLimit] = useState(25);
  const [contractLimit, setContractLimit] = useState(25);
  const [assetSort, setAssetSort] = useState({ col: '', dir: '' });
  const [contractSort, setContractSort] = useState({ col: '', dir: '' });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([api('/api/assets/mine'), api('/api/amc/mine'), api('/api/licenses/mine')])
      .then(([myAssets, myContracts, myLicenses]) => {
        if (!active) return;
        setAssets(myAssets || []);
        setContracts(myContracts || []);
        setLicenses(myLicenses || []);
      })
      .catch((err) => active && setError(err.message || 'Unable to load your assets.'))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  const sortedAssets = [...assets].sort((x, y) => {
    if (!assetSort.col) return 0;
    const dir = assetSort.dir === 'desc' ? -1 : 1;
    if (assetSort.col === 'tag') return dir * cmp(x.tag, y.tag);
    if (assetSort.col === 'type') return dir * cmp(`${x.type} ${x.brand || ''}`, `${y.type} ${y.brand || ''}`);
    if (assetSort.col === 'status') return dir * cmp((ASSET_STATUS[x.status] || [x.status])[0], (ASSET_STATUS[y.status] || [y.status])[0]);
    if (assetSort.col === 'warranty') return dir * cmp(x.warranty_end, y.warranty_end);
    return 0;
  });
  const sortedContracts = [...contracts].sort((x, y) => {
    if (!contractSort.col) return 0;
    const dir = contractSort.dir === 'desc' ? -1 : 1;
    if (contractSort.col === 'code') return dir * cmp(x.code, y.code);
    if (contractSort.col === 'contract') return dir * cmp(x.title, y.title);
    if (contractSort.col === 'vendor') return dir * cmp(x.vendor?.name, y.vendor?.name);
    if (contractSort.col === 'period') return dir * cmp(x.end_date, y.end_date);
    if (contractSort.col === 'status') return dir * cmp(contractStatus(x)[0], contractStatus(y)[0]);
    return 0;
  });

  const openAsset = (a, tab) => navigate(`/my-assets/assets/${a.id}${tab === 'history' ? '?tab=history' : ''}`);
  const openContract = (c, tab) => navigate(`/my-assets/amc/${c.id}${tab === 'history' ? '?tab=history' : ''}`);

  // "Report an issue" / "Request return or replacement" both just open a pre-filled New Ticket, tagged to
  // this asset by its tag/type - there's no separate asset-service workflow to build for this.
  const reportIssue = (a) => navigate(
    `/tickets/new?${new URLSearchParams({
      title: `Issue with ${a.tag}`,
      description: `Reporting an issue with my assigned asset: ${a.tag} (${a.type}${a.brand ? ` · ${a.brand}` : ''}${a.model ? ` ${a.model}` : ''}).\n\nDescribe the problem:\n`,
    })}`,
  );
  const requestReturn = (a) => navigate(
    `/tickets/new?${new URLSearchParams({
      title: `Return / replacement request: ${a.tag}`,
      description: `Requesting a return or replacement for my assigned asset: ${a.tag} (${a.type}${a.brand ? ` · ${a.brand}` : ''}${a.model ? ` ${a.model}` : ''}).\n\nReason:\n`,
    })}`,
  );

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My Assets</h1>
          <span className="muted">Your assigned IT assets and the AMC coverage linked to them</span>
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={activeTab === 'assets' ? 'active' : ''} onClick={() => navigate('/my-assets')}>Assigned Assets ({assets.length})</button>
        <button type="button" className={activeTab === 'amc' ? 'active' : ''} onClick={() => navigate('/my-assets/amc')}>AMC Contracts ({contracts.length})</button>
        <button type="button" className={activeTab === 'licenses' ? 'active' : ''} onClick={() => navigate('/my-assets/licenses')}>My Licenses ({licenses.length})</button>
      </div>

      <ErrorBox error={error} />
      {loading ? <Loading /> : activeTab === 'licenses' ? (
        <div className="card">
          <div className="card-head"><h2>My Software Licenses</h2><span className="muted">{licenses.length} license(s) assigned to you</span></div>
          {licenses.length === 0 ? (
            <div className="empty">No software licenses are currently assigned to you.</div>
          ) : (
            <div className="table-wrap tt-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Product</th>
                    <th className="hide-tablet">Publisher</th>
                    <th className="hide-tablet">Type</th>
                    <th className="hide-phone">Expiry</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {licenses.map((lic) => {
                    const isExpired = lic.is_expired;
                    const isExpiring = lic.is_expiring_soon;
                    return (
                      <tr key={lic.id}>
                        <td><b>{lic.code}</b></td>
                        <td><b>{lic.name}</b>{lic.version ? <div className="muted small">v{lic.version}</div> : null}</td>
                        <td className="hide-tablet">{lic.publisher}</td>
                        <td className="hide-tablet">{lic.license_type === 'perpetual' ? 'Perpetual' : lic.license_type === 'subscription' ? 'Subscription' : 'Volume'}</td>
                        <td className="hide-phone">
                          {lic.expiry_date
                            ? <span style={{ color: isExpired ? 'var(--danger,#c0392b)' : isExpiring ? 'var(--warning,#e67e22)' : undefined }}>
                                {fmtDay(lic.expiry_date)}
                              </span>
                            : <span className="muted">Perpetual</span>}
                        </td>
                        <td>
                          {isExpired
                            ? <Badge kind="bk-rejected">Expired</Badge>
                            : isExpiring
                              ? <Badge kind="bk-pending">Expiring in {lic.days_to_expiry}d</Badge>
                              : <Badge kind="bk-approved">Active</Badge>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : activeTab === 'amc' ? (
        <div className="card">
          <div className="card-head"><h2>AMC Contracts covering your assets</h2></div>
          {contracts.length === 0 ? (
            <div className="empty">No AMC contracts are currently linked to your assigned assets.</div>
          ) : (
            <div className="table-wrap tt-scroll">
              <table className="row-click">
                <thead><tr>
                  <SortTh col="code" label="AMC No." sort={contractSort} setSort={setContractSort} setOffset={setContractOffset} />
                  <SortTh col="contract" label="Contract" sort={contractSort} setSort={setContractSort} setOffset={setContractOffset} />
                  <th className="hide-tablet">SAP code</th>
                  <SortTh col="vendor" label="Vendor" sort={contractSort} setSort={setContractSort} setOffset={setContractOffset} />
                  <th className="hide-tablet">Covered assigned assets</th>
                  <SortTh col="period" label="Period" sort={contractSort} setSort={setContractSort} setOffset={setContractOffset} />
                  <SortTh col="status" label="Status" sort={contractSort} setSort={setContractSort} setOffset={setContractOffset} />
                  <th />
                </tr></thead>
                <tbody>
                  {sortedContracts.slice(contractOffset, contractOffset + contractLimit).map((c) => {
                    const [label, kind] = contractStatus(c);
                    return <tr key={c.id} onClick={() => openContract(c, 'details')} style={{ cursor: 'pointer' }}>
                      <td><b>{c.code}</b></td>
                      <td>{c.title}<div className="muted small">{c.contract_type || 'AMC'}</div></td>
                      <td className="hide-tablet">{c.sap_code || '-'}</td>
                      <td>{c.vendor?.name || '-'}</td>
                      <td className="hide-tablet">{(c.assets || []).map((a) => a.tag).join(', ') || '-'}</td>
                      <td>{fmtDay(c.start_date)} – {fmtDay(c.end_date)}</td>
                      <td><Badge kind={kind}>{label}</Badge></td>
                      <td onClick={stop}>
                        <RowMenu
                          items={[
                            { label: 'View details', onClick: () => openContract(c, 'details') },
                            { label: 'History', onClick: () => openContract(c, 'history') },
                          ]}
                        />
                      </td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            total={sortedContracts.length}
            limit={contractLimit}
            offset={contractOffset}
            onChange={setContractOffset}
            onLimitChange={(n) => { setContractLimit(n); setContractOffset(0); }}
          />
        </div>
      ) : (
        <div className="card">
          <div className="card-head"><h2>My Assigned Assets</h2><span className="muted">{assets.length} asset(s)</span></div>
          {assets.length === 0 ? <div className="empty">No assets assigned to you yet.</div> : (
            <div className="table-wrap tt-scroll"><table className="row-click">
              <thead><tr>
                <SortTh col="tag" label="Asset tag" sort={assetSort} setSort={setAssetSort} setOffset={setAssetOffset} />
                <SortTh col="type" label="Asset" sort={assetSort} setSort={setAssetSort} setOffset={setAssetOffset} />
                <th className="hide-tablet">Serial number</th>
                <th className="hide-tablet">SAP code</th>
                <th className="hide-tablet">Assigned date</th>
                <SortTh col="status" label="Status" sort={assetSort} setSort={setAssetSort} setOffset={setAssetOffset} />
                <th className="hide-tablet">AMC</th>
                <th />
              </tr></thead>
              <tbody>{sortedAssets.slice(assetOffset, assetOffset + assetLimit).map((a) => {
                const [label, kind] = ASSET_STATUS[a.status] || [a.status, 'bk-pending'];
                const warranty = warrantyStatus(a);
                const linked = contracts.filter((c) => (c.assets || []).some((ca) => ca.id === a.id));
                return <tr key={a.id} onClick={() => openAsset(a, 'details')} style={{ cursor: 'pointer' }}>
                  <td><b>{a.tag}</b></td>
                  <td><span>{a.type}{a.brand ? ` · ${a.brand}` : ''}{a.model ? ` ${a.model}` : ''}</span></td>
                  <td className="hide-tablet">{a.serial_number || '-'}</td>
                  <td className="hide-tablet">{a.sap_product_code || '-'}</td>
                  <td className="hide-tablet">{fmtDay(a.assigned_date)}</td>
                  <td><Badge kind={kind}>{label}</Badge></td>
                  <td className="hide-tablet">{linked.length ? linked.map((c) => <div key={c.id}><Link to="/my-assets/amc" onClick={stop}>{c.code}</Link></div>) : <span className="muted">Not covered</span>}</td>
                  <td onClick={stop}>
                    <RowMenu
                      items={[
                        { label: 'View details', onClick: () => openAsset(a, 'details') },
                        { label: 'History', onClick: () => openAsset(a, 'history') },
                        { label: 'Report an issue', onClick: () => reportIssue(a) },
                        { label: 'Request return / replacement', onClick: () => requestReturn(a) },
                      ]}
                    />
                  </td>
                </tr>;
              })}</tbody>
            </table></div>
          )}
          <Pagination
            total={sortedAssets.length}
            limit={assetLimit}
            offset={assetOffset}
            onChange={setAssetOffset}
            onLimitChange={(n) => { setAssetLimit(n); setAssetOffset(0); }}
          />
        </div>
      )}
    </div>
  );
}
