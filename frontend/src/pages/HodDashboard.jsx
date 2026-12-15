import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import NoticeBanner from '../components/NoticeBanner.jsx';
import MyDashboard from './MyDashboard.jsx';

/* ── All dashboard views as flat tabs ───────────────────────────────── */
function buildTabs(isSupport) {
  const tabs = [
    {
      key: 'dept_raised',
      icon: '📋',
      label: 'Raised',
      dashTitle: 'Department Raised Complaints',
      dashSubtitle: 'Every ticket raised by your department members',
      endpoint: '/api/dashboard/department',
      overdueEndpoint: '/api/dashboard/department-overdue-timeline',
      ticketsEndpoint: '/api/tickets/department',
      listPath: '/department-tickets',
      listLabel: 'Full list →',
      empty: 'No complaints raised by your department in this period.',
      showRequester: true,
      showAssignee: true,
    },
    {
      key: 'dept_support',
      icon: '🛠️',
      label: 'Support',
      dashTitle: 'Support Complaints',
      dashSubtitle: "Tickets routed to your department's support team — regardless of who raised them",
      endpoint: '/api/dashboard/department-support',
      overdueEndpoint: '/api/dashboard/department-support-overdue-timeline',
      ticketsEndpoint: '/api/tickets/department-support',
      listPath: '/department-complaints',
      listLabel: 'All →',
      empty: 'No support complaints routed to your department in this period.',
      showRequester: true,
      showAssignee: true,
    },
    {
      key: 'mine',
      icon: '🎫',
      label: 'My Tickets',
      dashTitle: 'My Tickets',
      dashSubtitle: 'Tickets you raised personally',
      endpoint: '/api/dashboard/my-complaints',
      ticketsEndpoint: '/api/tickets/mine',
      listPath: '/tickets',
      listLabel: 'All my tickets →',
      empty: "You haven't raised any tickets in this period.",
      showRequester: false,
      showAssignee: true,
    },
  ];

  if (isSupport) {
    tabs.push({
      key: 'support',
      icon: '⚙️',
      label: 'Assigned',
      dashTitle: 'My Support Tickets',
      dashSubtitle: 'Tickets assigned to you as a support member',
      endpoint: '/api/dashboard/my-work',
      overdueEndpoint: '/api/dashboard/my-overdue-timeline',
      ticketsEndpoint: '/api/tickets/assigned',
      listPath: '/assigned',
      listLabel: 'All assigned →',
      empty: 'No tickets assigned to you in this period.',
      showRequester: true,
      showAssignee: false,
    });
  }

  return tabs;
}

/* ── Tab button ─────────────────────────────────────────────────────── */
function Tab({ tab, active, onClick }) {
  const isActive = active === tab.key;
  return (
    <button
      type="button"
      onClick={() => onClick(tab.key)}
      style={{
        display: 'flex', alignItems: 'center', gap: 6,
        padding: '10px 14px', background: 'none', cursor: 'pointer',
        borderTop: 'none', borderLeft: 'none', borderRight: 'none',
        fontWeight: isActive ? 700 : 500, fontSize: '.92rem', whiteSpace: 'nowrap',
        color: isActive ? 'var(--primary, #3a609c)' : 'var(--muted)',
        borderBottom: isActive ? '3px solid var(--primary, #3a609c)' : '3px solid transparent',
        marginBottom: -2, transition: 'all .15s',
      }}
    >
      <span>{tab.icon}</span>
      <span>{tab.label}</span>
    </button>
  );
}

/* ── Main component ─────────────────────────────────────────────────── */
export default function HodDashboard() {
  const { user } = useAuth();
  const isSupport = user?.is_support === true;
  const TABS = buildTabs(isSupport);
  const [active, setActive] = useState('dept_raised');

  useEffect(() => {
    document.title = 'Department Dashboard · Aakar Foundry IT Helpdesk';
  }, []);

  const tab = TABS.find((t) => t.key === active) || TABS[0];

  return (
    <div className="dash2">

      {/* ── Page header ── */}
      <div className="page-head" style={{ marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--text)', marginBottom: 2 }}>
            Department Dashboard
          </h1>
          <span className="muted" style={{ fontSize: '.92rem' }}>
            Welcome, <strong>{user?.name}</strong> · {user?.department}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Link to="/department-tickets" className="btn secondary" style={{ fontWeight: 600 }}>
            All Dept. Tickets
          </Link>
          <Link to="/tickets/new" className="btn" style={{ fontWeight: 600 }}>
            + Raise a Ticket
          </Link>
        </div>
      </div>

      <NoticeBanner />

      {/* ── Flat tab row — all views directly visible ── */}
      <div style={{
        display: 'flex', gap: 0, borderBottom: '2px solid var(--border)',
        marginBottom: 20, overflowX: 'auto',
      }}>
        {TABS.map((t) => (
          <Tab key={t.key} tab={t} active={active} onClick={setActive} />
        ))}
        {tab.listPath && (
          <Link
            to={tab.listPath}
            style={{
              marginLeft: 'auto', padding: '10px 10px', fontSize: '.82rem',
              color: 'var(--primary, #3a609c)', fontWeight: 600,
              display: 'flex', alignItems: 'center', gap: 4,
              textDecoration: 'none', whiteSpace: 'nowrap', flexShrink: 0,
            }}
          >
            {tab.listLabel}
          </Link>
        )}
      </div>

      {/* ── Dashboard content ── */}
      <MyDashboard
        key={tab.key}
        endpoint={tab.endpoint}
        overdueEndpoint={tab.overdueEndpoint || null}
        ticketsEndpoint={tab.ticketsEndpoint}
        title={tab.dashTitle}
        subtitle={tab.dashSubtitle}
        listPath={tab.listPath}
        empty={tab.empty}
        showRequester={tab.showRequester}
        showAssignee={tab.showAssignee}
        embedded
      />
    </div>
  );
}
