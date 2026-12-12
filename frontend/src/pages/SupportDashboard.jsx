import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import NoticeBanner from '../components/NoticeBanner.jsx';
import DashboardHero from '../components/DashboardHero.jsx';
import MyDashboard from './MyDashboard.jsx';

export default function SupportDashboard() {
  const { user } = useAuth();
  const [mode, setMode] = useState('support');

  useEffect(() => {
    document.title = 'Dashboard · Aakar Foundry IT Helpdesk';
  }, []);

  return (
    <div className="dash2">
      {/* Page header */}
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <span className="muted">Welcome back, {user?.name}</span>
        </div>
        <Link to="/tickets/new" className="btn">+ Raise a ticket</Link>
      </div>

      <DashboardHero
        name={user?.name}
        line="Here's your support work and your own tickets at a glance."
      />

      <NoticeBanner />

      {/* Top-level mode switcher */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 20, borderBottom: '2px solid var(--border)', paddingBottom: 0 }}>
        <button
          type="button"
          onClick={() => setMode('support')}
          style={{
            padding: '10px 22px', border: 'none', background: 'none', cursor: 'pointer',
            fontWeight: mode === 'support' ? 700 : 500,
            fontSize: '1rem',
            color: mode === 'support' ? 'var(--primary, #3a609c)' : 'var(--muted)',
            borderBottom: mode === 'support' ? '3px solid var(--primary, #3a609c)' : '3px solid transparent',
            marginBottom: -2,
            transition: 'all .15s',
          }}
        >
          🛠️ Support Tickets
          <span style={{
            marginLeft: 8, fontSize: '.75rem', fontWeight: 700,
            background: mode === 'support' ? 'var(--primary, #3a609c)' : 'rgba(0,0,0,.08)',
            color: mode === 'support' ? '#fff' : 'var(--muted)',
            borderRadius: 20, padding: '1px 7px',
          }}>Assigned to me</span>
        </button>

        <button
          type="button"
          onClick={() => setMode('mine')}
          style={{
            padding: '10px 22px', border: 'none', background: 'none', cursor: 'pointer',
            fontWeight: mode === 'mine' ? 700 : 500,
            fontSize: '1rem',
            color: mode === 'mine' ? 'var(--primary, #3a609c)' : 'var(--muted)',
            borderBottom: mode === 'mine' ? '3px solid var(--primary, #3a609c)' : '3px solid transparent',
            marginBottom: -2,
            transition: 'all .15s',
          }}
        >
          🎫 My Tickets
          <span style={{
            marginLeft: 8, fontSize: '.75rem', fontWeight: 700,
            background: mode === 'mine' ? 'var(--primary, #3a609c)' : 'rgba(0,0,0,.08)',
            color: mode === 'mine' ? '#fff' : 'var(--muted)',
            borderRadius: 20, padding: '1px 7px',
          }}>Raised by me</span>
        </button>
      </div>

      {/* Content — remount on switch so each has its own state */}
      {mode === 'support' ? (
        <MyDashboard
          key="support"
          endpoint="/api/dashboard/my-work"
          overdueEndpoint="/api/dashboard/my-overdue-timeline"
          ticketsEndpoint="/api/tickets/assigned"
          title="Support Tickets"
          subtitle="Tickets assigned to you — resolve, update and close them here"
          listPath="/assigned"
          empty="No tickets assigned to you in this period."
          showRequester
          showAssignee={false}
          embedded
        />
      ) : (
        <MyDashboard
          key="mine"
          endpoint="/api/dashboard/my-complaints"
          ticketsEndpoint="/api/tickets/mine"
          title="My Tickets"
          subtitle="Tickets you raised — track their status and updates here"
          listPath="/tickets"
          empty="You haven't raised any tickets in this period."
          showRequester={false}
          showAssignee
          embedded
        />
      )}
    </div>
  );
}
