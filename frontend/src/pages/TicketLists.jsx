import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import TicketTable, { StatCards } from '../components/TicketTable.jsx';
import { ErrorBox, Loading, Pagination, STATUSES, Success, useFetch, useSettings } from '../components/ui.jsx';
import FilterBar from '../components/FilterBar.jsx';
import Select from '../components/Select.jsx';
import ReportModal from '../components/ReportModal.jsx';

function TicketListPage({ title, subtitle, endpoint, withStats = false, showRequester = false, showAssignee = true, showReport = false, showReopen = false }) {
  const [params] = useSearchParams();
  const [reportOpen, setReportOpen] = useState(false);
  const [status, setStatus] = useState(STATUSES.includes(params.get('status')) ? params.get('status') : ''); // from a dashboard counter
  const [overdue, setOverdue] = useState(params.get('overdue') === '1'); // from the dashboard's overdue widget
  const [allTime, setAllTime] = useState(false); // false = this calendar month only (the default)
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(25);
  const [sort, setSort] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [reopenMsg, setReopenMsg] = useState({ ok: '', err: '' });
  const { settings } = useSettings();
  const reopenWindow = settings?.reopen_window_days || 0;

  useEffect(() => {
    document.title = `${title} · Aakar Foundry IT Helpdesk`;
  }, [title]);

  // search as you type (after a short pause)
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(q.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const supportId = params.get('support_id') || '';
  const raisedById = params.get('raised_by_id') || '';
  const category = params.get('category') || '';

  const list = useFetch(
    () => api(endpoint + qs({ status, overdue, all_time: allTime, q: search, sort, limit, offset, support_id: supportId, raised_by_id: raisedById, category })),
    [endpoint, status, overdue, allTime, search, sort, limit, offset, supportId, raisedById, category]
  );
  const stats = useFetch(() => (withStats ? api('/api/dashboard/me') : Promise.resolve(null)), [withStats]);

  const handleReopen = async (ticket) => {
    if (!window.confirm(`Re-open ticket ${ticket.code} — "${ticket.title}"?\nIt will be set back to Open and the assigned support member will be notified.`)) return;
    setReopenMsg({ ok: '', err: '' });
    try {
      await api(`/api/tickets/${ticket.id}/reopen`, { method: 'POST' });
      setReopenMsg({ ok: `Ticket ${ticket.code} has been re-opened.`, err: '' });
      list.reload();
    } catch (e) {
      setReopenMsg({ ok: '', err: e.message });
    }
  };

  return (
    <div>
      {showReport && <ReportModal open={reportOpen} onClose={() => setReportOpen(false)} />}
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <span className="muted">{subtitle}</span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {showReport && (
            <button className="secondary" onClick={() => setReportOpen(true)}>
              ⬇ Download Report
            </button>
          )}
          <Link to="/tickets/new" className="btn">
            + New Ticket
          </Link>
        </div>
      </div>

      {withStats && <StatCards counters={stats.data} onPick={(s) => { setStatus(s); setOffset(0); }} />}

      <div className="card">
        <FilterBar as="form" onSubmit={(e) => e.preventDefault()}>
          <div style={{ maxWidth: 360, flex: 1 }}>
            <label>Search</label>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ID, title, category, priority, status, name…" />
          </div>
          <div>
            <label htmlFor="filter-status">Status</label>
            <Select id="filter-status" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}>
              <option value="">All</option>
              {STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </div>
          <div style={{ flex: '0 0 auto', alignSelf: 'flex-end' }}>
            <label className="row" style={{ gap: 6, fontWeight: 400 }}>
              <input type="checkbox" checked={overdue} onChange={(e) => { setOverdue(e.target.checked); setOffset(0); }} /> Overdue only
            </label>
          </div>
          <div style={{ flex: '0 0 auto', alignSelf: 'flex-end' }}>
            <button type="button" className="secondary" onClick={() => { setAllTime((v) => !v); setOffset(0); }}>
              {allTime ? 'Show this month only' : 'Show all time'}
            </button>
          </div>
        </FilterBar>
        {!allTime && (
          <div className="muted small" style={{ margin: '0 0 10px' }}>
            Showing tickets from the current month and all overdue tickets. Select 'Show all time' to view the full history.
          </div>
        )}
        <ErrorBox error={list.error} />
        {reopenMsg.ok && <Success message={reopenMsg.ok} />}
        {reopenMsg.err && <ErrorBox error={reopenMsg.err} />}
        {list.loading && !list.data ? (
          <Loading />
        ) : list.data ? (
          <>
            <TicketTable
              items={list.data.items}
              showRequester={showRequester}
              showAssignee={showAssignee}
              sort={sort}
              onSort={(v) => { setSort(v); setOffset(0); }}
              onReopen={showReopen ? handleReopen : undefined}
              reopenWindow={reopenWindow}
            />
            <Pagination
              total={list.data.total}
              limit={limit}
              offset={offset}
              onChange={setOffset}
              onLimitChange={(n) => { setLimit(n); setOffset(0); }}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

export const MyTickets = () => (
  <TicketListPage title="My Tickets" subtitle="Everything you have raised, with status and history" endpoint="/api/tickets/mine" showReopen />
);

export const AssignedTickets = () => (
  <TicketListPage
    title="Assigned to Me"
    subtitle="Tickets assigned to you, including ones you have already handled"
    endpoint="/api/tickets/assigned"
    withStats
    showRequester
    showAssignee={false}
    showReopen
    showReport
  />
);

export const DepartmentTickets = () => (
  <TicketListPage
    title="Department Raised Complaints"
    subtitle="Every ticket raised by your department — who raised it, and its current status."
    endpoint="/api/tickets/department"
    showRequester
    showAssignee
    showReport
  />
);

export const DepartmentComplaints = () => (
  <TicketListPage
    title="Department Complaints"
    subtitle="Every complaint routed to your department's support team — regardless of who raised it — and who it's assigned to."
    endpoint="/api/tickets/department-support"
    showRequester
    showAssignee
    showReport
  />
);
