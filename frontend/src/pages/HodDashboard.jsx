import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import NoticeBanner from '../components/NoticeBanner.jsx';
import MyDashboard from './MyDashboard.jsx';

/* ── Tab definitions ───────────────────────────────────────────────── */
function buildTabs(isSupport) {
  const tabs = [
    {
      key: 'dept',
      icon: '🏢',
      label: 'Department',
      sub: [
        {
          key: 'dept_raised',
          icon: '📋',
          label: 'Raised Complaints',
          desc: 'All tickets raised by department members',
          endpoint: '/api/dashboard/department',
          overdueEndpoint: '/api/dashboard/department-overdue-timeline',
          ticketsEndpoint: '/api/tickets/department',
          dashTitle: 'Department Raised Complaints',
          dashSubtitle: 'Every ticket raised by your department members',
          listPath: '/department-tickets',
          empty: 'No complaints raised by your department in this period.',
          showRequester: true,
          showAssignee: true,
        },
        {
          key: 'dept_support',
          icon: '🛠️',
          label: 'Support Complaints',
          desc: 'Tickets routed to your department\'s support team to resolve',
          endpoint: '/api/dashboard/department-support',
          overdueEndpoint: '/api/dashboard/department-support-overdue-timeline',
          ticketsEndpoint: '/api/tickets/department-support',
          dashTitle: 'Support Complaints',
          dashSubtitle: 'Tickets routed to your department\'s support team — regardless of who raised them',
          listPath: '/department-complaints',
          empty: 'No support complaints routed to your department in this period.',
          showRequester: true,
          showAssignee: true,
        },
      ],
    },
    {
      key: 'mine',
      icon: '🎫',
      label: 'My Tickets',
      endpoint: '/api/dashboard/my-complaints',
      ticketsEndpoint: '/api/tickets/mine',
      dashTitle: 'My Tickets',
      dashSubtitle: 'Tickets you raised personally',
      listPath: '/tickets',
      empty: 'You haven\'t raised any tickets in this period.',
      showRequester: false,
      showAssignee: true,
    },
  ];

  if (isSupport) {
    tabs.push({
      key: 'support',
      icon: '⚙️',
      label: 'Support Tickets',
      endpoint: '/api/dashboard/my-work',
      overdueEndpoint: '/api/dashboard/my-overdue-timeline',
      ticketsEndpoint: '/api/tickets/assigned',
      dashTitle: 'My Support Tickets',
      dashSubtitle: 'Tickets assigned to you as a support member',
      listPath: '/assigned',
      empty: 'No tickets assigned to you in this period.',
      showRequester: true,
      showAssignee: false,
    });
  }

  return tabs;
}

/* ── Top tab pill ───────────────────────────────────────────────────── */
function TopTab({ tab, active, onClick }) {
  const isActive = active === tab.key;
  return (
    <button
      type="button"
      onClick={() => onClick(tab.key)}
      style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '10px 20px', border: 'none', background: 'none', cursor: 'pointer',
        fontWeight: isActive ? 700 : 500, fontSize: '1rem',
        color: isActive ? 'var(--primary, #3a609c)' : 'var(--text)',
        borderBottom: isActive ? '3px solid var(--primary, #3a609c)' : '3px solid transparent',
        marginBottom: -2, transition: 'all .15s', whiteSpace: 'nowrap',
      }}
    >
      <span>{tab.icon}</span>
      <span>{tab.label}</span>
    </button>
  );
}

/* ── Sub tab pill ───────────────────────────────────────────────────── */
function SubTab({ tab, active, onClick }) {
  const isActive = active === tab.key;
  return (
    <button
      type="button"
      onClick={() => onClick(tab.key)}
      style={{
        display: 'flex', alignItems: 'center', gap: 6,
        padding: '7px 16px', borderRadius: 20, border: 'none', cursor: 'pointer',
        fontWeight: isActive ? 700 : 500, fontSize: '.88rem',
        background: isActive ? 'rgba(58,96,156,.12)' : 'var(--bg)',
        color: isActive ? 'var(--primary, #3a609c)' : 'var(--muted)',
        border: isActive ? '1.5px solid rgba(58,96,156,.3)' : '1.5px solid var(--border)',
        transition: 'all .15s', whiteSpace: 'nowrap',
      }}
    >
      <span style={{ fontSize: '.82rem' }}>{tab.icon}</span>
      <span>{tab.label}</span>
    </button>
  );
}

/* ── Main component ─────────────────────────────────────────────────── */
export default function HodDashboard() {
  const { user } = useAuth();
  const isSupport = user?.is_support === true;

  const TABS = buildTabs(isSupport);
  const [activeTop, setActiveTop] = useState('dept');
  const [activeSub, setActiveSub] = useState('dept_raised');

  useEffect(() => {
    document.title = 'Department Dashboard · Aakar Foundry IT Helpdesk';
  }, []);

  const topTab = TABS.find((t) => t.key === activeTop);
  const hasSub = !!topTab?.sub;

  // Resolve the active dashboard config
  const dashConfig = hasSub
    ? topTab.sub.find((s) => s.key === activeSub) || topTab.sub[0]
    : topTab;

  const handleTopClick = (key) => {
    setActiveTop(key);
    const t = TABS.find((x) => x.key === key);
    if (t?.sub) setActiveSub(t.sub[0].key);
  };

  return (
    <div className="dash2">

      {/* ── Page header ── */}
      <div className="page-head" style={{ marginBottom: 20 }}>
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

      {/* ── Top navigation tabs ── */}
      <div style={{
        display: 'flex', gap: 0, borderBottom: '2px solid var(--border)',
        marginBottom: 20, overflowX: 'auto',
      }}>
        {TABS.map((t) => (
          <TopTab key={t.key} tab={t} active={activeTop} onClick={handleTopClick} />
        ))}
      </div>

      {/* ── Sub tabs (Department only) ── */}
      {hasSub && (
        <div style={{
          display: 'flex', gap: 8, marginBottom: 20,
          padding: '12px 16px', background: 'var(--card)',
          border: '1px solid var(--border)', borderRadius: 10,
          boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
        }}>
          <span style={{ fontSize: '.8rem', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.05em', display: 'flex', alignItems: 'center', marginRight: 4 }}>
            View:
          </span>
          {topTab.sub.map((s) => (
            <SubTab key={s.key} tab={s} active={activeSub} onClick={setActiveSub} />
          ))}
          {activeSub === 'dept_raised' && (
            <Link
              to="/department-tickets"
              style={{ marginLeft: 'auto', fontSize: '.82rem', color: 'var(--primary, #3a609c)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4, textDecoration: 'none' }}
            >
              Full list →
            </Link>
          )}
          {activeSub === 'dept_support' && (
            <Link
              to="/department-complaints"
              style={{ marginLeft: 'auto', fontSize: '.82rem', color: 'var(--primary, #3a609c)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4, textDecoration: 'none' }}
            >
              All support complaints →
            </Link>
          )}
        </div>
      )}

      {/* ── Dashboard content — remount on key change to reset state ── */}
      {dashConfig && (
        <MyDashboard
          key={dashConfig.key}
          endpoint={dashConfig.endpoint}
          overdueEndpoint={dashConfig.overdueEndpoint || null}
          ticketsEndpoint={dashConfig.ticketsEndpoint}
          title={dashConfig.dashTitle}
          subtitle={dashConfig.dashSubtitle}
          listPath={dashConfig.listPath}
          empty={dashConfig.empty}
          showRequester={dashConfig.showRequester}
          showAssignee={dashConfig.showAssignee}
          embedded
        />
      )}
    </div>
  );
}
