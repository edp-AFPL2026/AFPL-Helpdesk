import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { homePathFor, useAuth } from '../auth.jsx';
import logo from '../assets/logo.png';
import Icon from './icons.jsx';
import { Loading, Toast, useSettings } from './ui.jsx';
import GlobalSearch from './GlobalSearch.jsx';
import NotificationBell from './NotificationBell.jsx';
import RemoteRequestPopup from './RemoteRequestPopup.jsx';
import DesktopNotifyManager from './DesktopNotifyManager.jsx';

// Which number each menu entry shows: only things that wait for this person (red).
const BADGES = {
  '/assigned': { key: 'assigned', hot: true, title: 'tickets assigned to you that are not closed yet' },
  '/admin/tickets': { key: 'unassigned', hot: true, title: 'tickets nobody is assigned to yet' },
  '/admin/inbox': { key: 'email_review', hot: true, title: 'emails waiting for your review' },
  '/admin/bookings': { key: 'booking_requests', hot: true, title: 'booking requests waiting for a decision' },
  '/department-tickets': { key: 'department_tickets', hot: false, title: 'open complaints in your department' },
  '/department-approvals': { key: 'pending_approvals', hot: true, title: 'tickets waiting for your approval' },
  '/my-assets': { key: 'my_assets', hot: false, title: 'assets assigned to you' },
};
// one colour per menu entry, so each is recognised at a glance
const TONES = {
  '/admin': ['#5b8def', '#3b6fd8'], '/dashboard': ['#5b8def', '#3b6fd8'], '/support-dashboard': ['#5b8def', '#3b6fd8'],
  '/department-dashboard': ['#5b8def', '#3b6fd8'], '/department-tickets': ['#f6a33b', '#e8820c'], '/department-complaints': ['#c084fc', '#a259f0'],
  '/admin/tickets': ['#f6a33b', '#e8820c'], '/assigned': ['#f6a33b', '#e8820c'], '/tickets': ['#fb8a5c', '#ef6a35'],
  '/tickets/new': ['#3ccf8e', '#1fae6e'], '/admin/categories': ['#f472b6', '#db4d97'], '/admin/departments': ['#2cc5b4', '#14a395'],
  '/admin/settings': ['#9aa7bd', '#76849c'], '/admin/mailboxes': ['#38bdf8', '#0e9bd8'], '/admin/inbox': ['#f87171', '#e04848'],
  '/admin/logs': ['#fbbf24', '#e19d0a'], '/admin/remote-sessions': ['#fb7185', '#e11d48'], '/notices': ['#f59e0b', '#d97706'], '/halls': ['#60a5fa', '#3b82f6'], '/bookings': ['#c084fc', '#a259f0'],
  '/admin/bookings': ['#f87171', '#e04848'], '/admin/halls': ['#2dd4bf', '#14b8a6'], Users: ['#a78bfa', '#8360f0'],
  'Hall Booking': ['#2dd4bf', '#14b8a6'], 'tab=create': ['#3ccf8e', '#1fae6e'], 'tab=support': ['#38bdf8', '#0e9bd8'], 'tab=all': ['#a78bfa', '#8360f0'],
  '/admin/vendors': ['#8d6e63', '#6d4c41'], '/admin/vendors/new': ['#8d6e63', '#6d4c41'],
  '/admin/assets': ['#5c6bc0', '#3949ab'], '/admin/assets/new': ['#5c6bc0', '#3949ab'],
  '/admin/amc': ['#26a69a', '#00897b'], '/admin/amc/new': ['#26a69a', '#00897b'],
  '/admin/licenses': ['#f97316', '#ea6d0a'], '/admin/licenses/new': ['#f97316', '#ea6d0a'], '/my-assets/licenses': ['#f97316', '#ea6d0a'],
  '/admin/users-overview': ['#a78bfa', '#8360f0'],
  '/department-assets': ['#5c6bc0', '#3949ab'],
  '/department-approvals': ['#f6a33b', '#e8820c'],
  '/department-licenses': ['#f97316', '#ea6d0a'],
  'Company Assets': ['#5c6bc0', '#3949ab'], 'My Assets': ['#10b981', '#059669'],
  '/my-assets': ['#3b82f6', '#2563eb'],
  '/my-assets/amc': ['#8b5cf6', '#7c3aed'],
  '/admin/approvals': ['#8b5cf6', '#6d28d9'],
  'Spec Vault': ['#455a64', '#263238'],
  '/admin/asset-specs': ['#1e88e5', '#1565c0'],
  '/admin/asset-brands': ['#43a047', '#2e7d32'],
};
function NavIcon({ to, name, size = 16 }) {
  const key = to && to.includes('?') ? to.split('?')[1] : to;
  const [a, b] = TONES[key] || ['#7c93b8', '#5f7aa3'];
  return (
    <span className="nav-ic" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
      <Icon name={name} size={size} />
    </span>
  );
}
const COUNT_EVERY = 45000; // ms, only while the tab is on screen

function Badge({ to, counts }) {
  const b = BADGES[to.split('?')[0]];
  const n = b && counts[b.key];
  if (!n) return null;
  let title = `${n} ${b.title}`;
  return (
    <span className={`nav-count${b.hot ? ' hot' : ''}`} title={title}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

/** The menu numbers: loaded at once, again on every page change, and every 45 s while the portal is on screen. */
function useNavCounts() {
  const { pathname } = useLocation();
  const [counts, setCounts] = useState({});
  useEffect(() => {
    let stop = false;
    const load = () =>
      api('/api/nav/counts')
        .then((c) => !stop && setCounts(c))
        .catch(() => {});
    load();
    const t = setInterval(() => !document.hidden && load(), COUNT_EVERY);
    const back = () => !document.hidden && load();
    document.addEventListener('visibilitychange', back);
    return () => {
      stop = true;
      clearInterval(t);
      document.removeEventListener('visibilitychange', back);
    };
  }, [pathname]);
  return counts;
}

const NAV = {
  user: [
    ['/dashboard', 'My Dashboard', 'dashboard'],
    ['/tickets', 'My Tickets', 'tickets'],
    ['/tickets/new', 'New Ticket', 'plus'],
  ],
  support: [
    ['/support-dashboard', 'My Dashboard', 'dashboard'],
    ['/assigned', 'Assigned to Me', 'inbox'],
    ['/tickets', 'My Tickets', 'tickets'],
    ['/tickets/new', 'New Ticket', 'plus'],
    ['/notices', 'System Notices', 'bell'],
    ['/admin/remote-sessions', 'Remote Sessions', 'eye'],
  ],
  hod: [
    ['/department-dashboard', 'Department Dashboard', 'dashboard'],
    ['/department-tickets', 'Department Tickets', 'inbox'],
    ['/department-assets', 'Department Assets', 'monitor'],
    ['/tickets', 'My Tickets', 'tickets'],
    ['/tickets/new', 'New Ticket', 'plus'],
  ],
  admin: [
    ['/admin', 'Dashboard', 'dashboard'],
    ['/admin/tickets', 'All Tickets', 'tickets'],
    ['/admin/approvals', 'Approvals', 'check'],
    ['/notices', 'System Notices', 'bell'],
    ['/admin/categories', 'Categories', 'tag'],
    ['/admin/departments', 'Departments', 'building'],
    ['/admin/settings', 'Settings', 'settings'],
    ['/admin/mailboxes', 'Mailboxes', 'building'],
    ['/admin/inbox', 'Email inbox', 'bell'],
    ['/admin/logs', 'Logs', 'tickets'],
    ['/admin/remote-sessions', 'Remote Sessions', 'eye'],
    ['/tickets/new', 'New Ticket', 'plus'],
    ['/tickets', 'My Tickets', 'tickets'],
  ],
};

/**
 * The menu for this person. Everything about halls sits in one "Hall Booking" group for every role:
 * booking a hall and your bookings for all; booking requests and hall management for the admin and hall managers.
 */
const isITSupport = (user) => user?.role === 'support' && user?.department?.toLowerCase() === 'it';

function navFor(user, hallManagement) {
  const hall = [
    ['/halls', 'Book a Hall', 'calendar'],
    ['/bookings', 'My Bookings', 'tickets'],
  ];
  if (user.role === 'admin' || user.is_hall_manager) {
    // approvals exist only while Hall management is switched ON in Settings
    if (hallManagement) hall.push(['/admin/bookings', 'Booking Requests', 'check']);
    hall.push(['/admin/halls', 'Manage Halls', 'hall']);
  }
  let items = NAV[user.role].map(([to, label, icon]) => ({ to, label, icon }));
  // System Notices is opt-in per support member (granted at support-user creation/edit), not automatic
  // for the role - hide the link entirely for one who wasn't given it, same as the route itself refuses them.
  if (user.role === 'support' && !user.can_post_notices) {
    items = items.filter((i) => i.to !== '/notices');
  }
  // IT Department support users get extra capabilities: user password reset + asset assignment
  // (asset access itself now comes from the "Company Assets" / "Spec Vault" groups below, via isITSupport)
  if (user.role === 'support' && user.department?.toLowerCase() === 'it') {
    items.push({ to: '/admin/users', label: 'User Management', icon: 'inbox' });
  }
  if (user.role === 'hod') {
    // Replace the flat dept items with a "My Department" group so the sidebar stays clean.
    // The group name is the HOD's actual department — e.g. "IT" or "Foundry" — so it feels personal.
    const deptGroupChildren = [
      { to: '/department-dashboard',  label: 'Dashboard',            icon: 'dashboard' },
      { to: '/department-tickets',    label: 'Raised Complaints',    icon: 'inbox' },
      { to: '/department-complaints', label: 'Support Complaints',   icon: 'tickets' },
      { to: '/department-approvals',  label: 'Approvals',            icon: 'check' },
      { to: '/department-assets',     label: 'Assets',               icon: 'monitor' },
      { to: '/department-licenses',   label: 'Licenses',             icon: 'key' },
    ];
    if (user.is_support) {
      deptGroupChildren.splice(3, 0, { to: '/assigned', label: 'Assigned to Me', icon: 'inbox' });
      items.push({ to: '/admin/remote-sessions', label: 'Remote Sessions', icon: 'eye' });
      if (user.can_post_notices) items.push({ to: '/notices', label: 'System Notices', icon: 'bell' });
    }
    // Remove the flat dept links that came from NAV.hod
    const deptPaths = new Set(['/department-dashboard', '/department-tickets', '/department-complaints', '/department-approvals', '/department-assets']);
    const filtered = items.filter((i) => !deptPaths.has(i.to));
    items.length = 0;
    items.push(
      { group: user.department || 'My Department', toneKey: '/department-dashboard', icon: 'building', children: deptGroupChildren },
      ...filtered,
    );
  }
  if (user.role === 'admin') {
    // everything about people sits in one "Users" group (the page shows the chosen section)
    const at = items.findIndex((i) => i.to === '/admin/tickets') + 1;
    items.splice(at, 0, {
      group: 'Users',
      icon: 'users',
      children: [
        { to: '/admin/users?tab=create', label: 'Create User', icon: 'plus' },
        { to: '/admin/users?tab=support', label: 'Support Team', icon: 'inbox' },
        { to: '/admin/users?tab=all', label: 'All Users', icon: 'users' },
      ],
    });
  }
  items.push({ group: 'Hall Booking', icon: 'hall', children: hall.map(([to, label, icon]) => ({ to, label, icon })) });
  // "My Assets" page — only for users granted explicit access or with asset management rights.
  if (user.role === 'admin' || user.is_asset_manager || user.can_view_my_assets) {
    items.push({ to: '/my-assets', label: 'My Assets', icon: 'monitor' });
  }
  if (user.role === 'admin' || user.is_asset_manager || user.can_create_assets || user.can_create_amc || user.can_create_license || user.can_create_vendor || isITSupport(user)) {
    // AMC / IT assets: standalone from ticketing, grouped the same way as Hall Booking
    const assetLinks = [];
    // "All Records" opens the unified list (with its Assets/AMC/Vendors tabs) so every record is still
    // reachable from the sidebar. Vendors/Assets/AMC each jump straight to their own "Add" form, per request.
    const canVendors = user.role === 'admin' || user.is_asset_manager || user.can_create_vendor;
    const canAssets = user.role === 'admin' || user.is_asset_manager || user.can_create_assets || isITSupport(user);
    const canAmc = user.role === 'admin' || user.is_asset_manager || user.can_create_amc;
    const canLicense = user.role === 'admin' || user.is_asset_manager || user.can_create_license;
    if (canVendors || canAssets || canAmc || canLicense) assetLinks.push(['/admin/assets', 'All Records', 'list']);
    if (canVendors) assetLinks.push(['/admin/vendors/new', 'Vendors', 'building']);
    if (canAssets) assetLinks.push(['/admin/assets/new', 'Assets', 'monitor']);
    if (canAmc) assetLinks.push(['/admin/amc/new', 'AMC', 'contract']);
    if (canLicense) assetLinks.push(['/admin/licenses/new', 'Licenses', 'key']);
    // The Asset/AMC overview now lives as a tab on the main admin Dashboard (Tickets / AMC), not as its
    // own sidebar page, so the group's default landing page is always "All Records".
    items.push({
      group: 'Company Assets',
      icon: 'monitor',
      children: assetLinks.map(([to, label, icon]) => ({ to, label, icon })),
    });
  }
  // "Spec Vault": admin/asset-manager only — the pick-lists for the asset Specifications form.
  if (user.role === 'admin' || user.is_asset_manager) {
    items.push({
      group: 'Spec Vault',
      icon: 'tag',
      children: [
        ['/admin/asset-specs', 'IT Assets', 'monitor'],
        ['/admin/asset-brands', 'Non-IT Assets', 'circuit'],
      ].map(([to, label, icon]) => ({ to, label, icon })),
    });
  }
  return items;
}

function NavGroup({ item, counts = {} }) {
  const { pathname, search } = useLocation();
  const here = pathname + search;
  // a link like /admin/users?tab=all is active only for that tab; /admin/users alone means the first tab
  const matchesChild = (to) =>
    to.includes('?')
      ? here === to || (here === to.split('?')[0] && to.endsWith('tab=all'))
      : pathname === to || pathname.startsWith(`${to}/`); // a detail page (e.g. /admin/assets/5) keeps its group open/highlighted too
  // Some groups have one child whose own path is a literal prefix of a sibling's (e.g. "All Records" at
  // /admin/assets and "Assets" at /admin/assets/new): on /admin/assets/new both would match by the rule
  // above. Only the most specific (longest) match actually lights up, so a sibling link's own page never
  // also highlights another link that merely shares its start.
  const matches = item.children.filter((c) => matchesChild(c.to));
  const best = matches.reduce((a, b) => (!a || b.to.length > a.to.length ? b : a), null);
  const isHere = (to) => !!best && best.to === to;
  const inside = matches.length > 0;
  const [open, setOpen] = useState(inside); // start collapsed unless a child is currently active
  // Every group header just expands/collapses on click - same behaviour as "Hall Booking" and "My
  // Assets" - rather than "Company Assets" jumping straight to its first sub-page and only the little
  // chevron being able to collapse it.
  const onHeaderClick = () => setOpen(!open);
  const toggleOpen = (e) => {
    e.stopPropagation();
    setOpen((o) => !o);
  };
  const onHeaderKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onHeaderClick();
    }
  };
  return (
    <div className={`nav-group ${inside ? 'has-active' : ''}`}>
      {/* nav-group-btn-row: flex row that holds the group trigger + the separate chevron toggle.
          Keeping them as siblings (not nested) satisfies WCAG 4.1.2 "no interactive inside interactive". */}
      <div className="nav-group-btn-row">
        <div
          role="button"
          tabIndex={0}
          className="nav-group-btn"
          onClick={onHeaderClick}
          onKeyDown={onHeaderKeyDown}
          aria-expanded={open}
          title={item.group}
        >
          <NavIcon to={item.toneKey || item.group} name={item.icon} />
          <span className="nav-label">{item.group}</span>
        </div>
        <button
          type="button"
          className={`chev ${open ? 'open' : ''}`}
          onClick={toggleOpen}
          title={open ? 'Minimise this group' : 'Expand this group'}
          aria-label={open ? `Collapse ${item.group}` : `Expand ${item.group}`}
        >
          <Icon name="chevron" size={16} />
        </button>
      </div>
      {open && (
        <div className="nav-sub">
          {item.children.map((c) => (
            <NavLink key={c.to} to={c.to} className={() => (isHere(c.to) ? 'active' : '')} title={c.label}>
              <NavIcon to={c.to} name={c.icon} size={14} />
              <span className="nav-label">{c.label}</span>
              <Badge to={c.to} counts={counts} />
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

// Phones: the pages used most sit in a bar at the bottom, in reach of the thumb; everything else is under "Menu".
const BOTTOM = {
  user: [['/dashboard', 'Home', 'dashboard'], ['/tickets', 'My tickets', 'tickets'], ['/tickets/new', 'New', 'plus'], ['/halls', 'Halls', 'calendar']],
  support: [['/support-dashboard', 'Home', 'dashboard'], ['/assigned', 'Assigned', 'inbox'], ['/tickets/new', 'New', 'plus'], ['/tickets', 'My tickets', 'tickets']],
  admin: [['/admin', 'Home', 'dashboard'], ['/admin/tickets', 'Tickets', 'tickets'], ['/tickets/new', 'New', 'plus'], ['/admin/inbox', 'Inbox', 'bell']],
  hod: [['/department-dashboard', 'Home', 'dashboard'], ['/department-tickets', 'Department', 'inbox'], ['/tickets/new', 'New', 'plus'], ['/tickets', 'My tickets', 'tickets']],
};

function BottomNav({ role, counts, onMenu }) {
  return (
    <nav className="bottom-nav" aria-label="Main">
      {(BOTTOM[role] || BOTTOM.user).map(([to, label, icon]) => (
        <NavLink key={to} to={to} end className={({ isActive }) => `${isActive ? 'active' : ''} ${to === '/tickets/new' ? 'bn-new' : ''}`}>
          <span className="bn-ic">
            <Icon name={icon} size={to === '/tickets/new' ? 24 : 21} />
            <Badge to={to} counts={counts} />
          </span>
          <span className="bn-label">{label}</span>
        </NavLink>
      ))}
      <button type="button" onClick={onMenu}>
        <span className="bn-ic">
          <Icon name="menu" size={21} />
        </span>
        <span className="bn-label">Menu</span>
      </button>
    </nav>
  );
}

const RAIL_KEY = 'sidebar'; // 'collapsed' | 'expanded' | missing = automatic (icons only on tablets)
const TABLET = '(min-width: 861px) and (max-width: 1180px)';

/** Minimised menu: what the person chose (remembered in this browser), otherwise automatic by screen width. */
function useRail() {
  const read = () => {
    try {
      return localStorage.getItem(RAIL_KEY);
    } catch {
      return null;
    }
  };
  const [pref, setPref] = useState(read);
  const [tablet, setTablet] = useState(() => window.matchMedia && window.matchMedia(TABLET).matches);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const m = window.matchMedia(TABLET);
    const on = () => setTablet(m.matches);
    m.addEventListener ? m.addEventListener('change', on) : m.addListener(on);
    return () => (m.removeEventListener ? m.removeEventListener('change', on) : m.removeListener(on));
  }, []);
  const rail = pref === 'collapsed' || (pref !== 'expanded' && tablet);
  const toggle = () => {
    const next = rail ? 'expanded' : 'collapsed';
    setPref(next);
    try {
      localStorage.setItem(RAIL_KEY, next);
    } catch {
      /* storage blocked: works until the page is reloaded */
    }
  };
  return [rail, toggle];
}

export default function Layout() {
  const { user, logout, refreshUser } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const counts = useNavCounts();
  const [rail, toggleRail] = useRail();
  const { hallManagement, settings } = useSettings();
  const logoSrc = settings?.logo_url || logo;

  // Re-fetch the current user on every navigation so permission changes by admin take effect
  // immediately without requiring a full page reload.
  useEffect(() => { refreshUser(); }, [pathname]);
  const signOut = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className={`app-shell ${rail ? 'rail' : ''}`}>
      <DesktopNotifyManager />
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <div className="mobilebar">
        <button className="menu-btn" onClick={() => setOpen(true)} aria-label="Open menu">
          <Icon name="menu" size={22} />
        </button>
        <img src={logoSrc} alt="Aakar Foundry" />
        <GlobalSearch />
        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <NotificationBell />
        </span>
      </div>
      {open && <div className="sidebar-scrim" onClick={() => setOpen(false)} />}

      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Main navigation">
        <Link to={homePathFor(user.role)} className="brand" onClick={() => setOpen(false)}>
          <img src={logoSrc} alt="Aakar Foundry" />
          <div className="brand-text">
            <b>Aakar Foundry Pvt. Ltd.</b>
            <span>IT Helpdesk</span>
          </div>
        </Link>
        <nav className="side-nav" onClick={() => setOpen(false)}>
          {navFor(user, hallManagement).map((item) =>
            item.group ? (
              <NavGroup key={item.group} item={item} counts={counts} />
            ) : (
              <NavLink key={item.to + item.label} to={item.to} end className={({ isActive }) => (isActive ? 'active' : '')} title={item.label}>
                <NavIcon to={item.to} name={item.icon} />
                <span className="nav-label">{item.label}</span>
                <Badge to={item.to} counts={counts} />
              </NavLink>
            )
          )}
        </nav>
        <div className="side-user">
          <Link to="/profile" className="who" onClick={() => setOpen(false)}>
            <span className="avatar">{(user.name || '?').trim().charAt(0).toUpperCase()}</span>
            <span className="nav-label">
              <b>{user.name}</b>
              <small>{user.role}</small>
            </span>
          </Link>
          <button
            type="button"
            className="rail-toggle"
            onClick={toggleRail}
            title={rail ? 'Expand the menu' : 'Collapse the menu to icons'}
            aria-label={rail ? 'Expand the menu' : 'Collapse the menu'}
            aria-pressed={rail}
          >
            <Icon name="chevron" size={16} />
            <span className="nav-label">Collapse menu</span>
          </button>
          <button className="signout" onClick={signOut}>
            <Icon name="logout" /> <span className="nav-label">Sign out</span>
          </button>
        </div>
      </aside>

      <div className="main-col">
        <div className="topbar">
          <div className="topbar-inner">
            <GlobalSearch />
            <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <NotificationBell />
            </span>
          </div>
        </div>
        <main id="main-content" className="container">
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
        <Toast />
        <RemoteRequestPopup />
        <div className="footer">© Aakar Foundry Pvt. Ltd. · IT Support &amp; Facility Management</div>
      </div>
      <BottomNav role={user.role} counts={counts} onMenu={() => setOpen(true)} />
    </div>
  );
}
