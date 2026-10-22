import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import TicketTable, { StatCards } from '../components/TicketTable.jsx';
import { ErrorBox, Loading, Pagination, STATUSES, useFetch } from '../components/ui.jsx';

const LIMIT = 20;

function TicketListPage({ title, subtitle, endpoint, withStats = false, showRequester = false, showAssignee = true }) {
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);

  const list = useFetch(() => api(endpoint + qs({ status, limit: LIMIT, offset })), [endpoint, status, offset]);
  const stats = useFetch(() => (withStats ? api('/api/dashboard/me') : Promise.resolve(null)), [withStats]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <span className="muted">{subtitle}</span>
        </div>
        <Link to="/tickets/new" className="btn">
          + New ticket
        </Link>
      </div>

      {withStats && <StatCards counters={stats.data} onPick={(s) => { setStatus(s); setOffset(0); }} />}

      <div className="card">
        <div className="inline-filters">
          <div>
            <label>Status</label>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}>
              <option value="">All</option>
              {STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
        </div>
        <ErrorBox error={list.error} />
        {list.loading && !list.data ? (
          <Loading />
        ) : list.data ? (
          <>
            <TicketTable items={list.data.items} showRequester={showRequester} showAssignee={showAssignee} />
            <Pagination total={list.data.total} limit={LIMIT} offset={offset} onChange={setOffset} />
          </>
        ) : null}
      </div>
    </div>
  );
}

export const MyTickets = () => (
  <TicketListPage title="My Tickets" subtitle="Everything you have raised, with status and history" endpoint="/api/tickets/mine" />
);

export const AssignedTickets = () => (
  <TicketListPage
    title="Assigned to Me"
    subtitle="Tickets assigned to you, including ones you have already handled"
    endpoint="/api/tickets/assigned"
    withStats
    showRequester
    showAssignee={false}
  />
);
