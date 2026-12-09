import { Link, useLocation } from 'react-router-dom';

export default function AssetAmcTabs() {
  const { pathname } = useLocation();
  const active = pathname.startsWith('/admin/amc')
    ? 'amc'
    : pathname.startsWith('/admin/licenses')
      ? 'licenses'
      : pathname.startsWith('/admin/vendors')
        ? 'vendors'
        : pathname.startsWith('/admin/users-overview')
          ? 'users'
          : 'assets';
  const tabStyle = (key) => ({
    display: 'inline-flex', alignItems: 'center', padding: '9px 18px', borderRadius: 8,
    textDecoration: 'none', fontWeight: 600,
    background: active === key ? 'var(--primary)' : 'var(--card-bg, #fff)',
    color: active === key ? '#fff' : 'var(--text)',
    border: '1px solid var(--border)',
  });
  return (
    <div className="row" style={{ gap: 8, margin: '0 0 16px', flexWrap: 'wrap' }}>
      <Link to="/admin/assets" style={tabStyle('assets')}>All Assets</Link>
      <Link to="/admin/amc" style={tabStyle('amc')}>All AMC</Link>
      <Link to="/admin/licenses" style={tabStyle('licenses')}>Licenses</Link>
      <Link to="/admin/vendors" style={tabStyle('vendors')}>All Vendors</Link>
      <Link to="/admin/users-overview" style={tabStyle('users')}>Assets &amp; AMC by User</Link>
    </div>
  );
}
