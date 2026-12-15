import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import TicketTable from '../components/TicketTable.jsx';
import { ErrorBox, Loading, PRIORITIES, Pagination, STATUSES, catLabel, useCategories, useFetch } from '../components/ui.jsx';
import FilterBar from '../components/FilterBar.jsx';
import Select from '../components/Select.jsx';
import ReportModal from '../components/ReportModal.jsx';

export default function AdminTickets() {
  const { names: categories } = useCategories(true);
  const [params] = useSearchParams();
  const [reportOpen, setReportOpen] = useState(false);
  const [f, setF] = useState({
    status: params.get('status') || '',
    category: params.get('category') || '',
    priority: '',
    support_id: params.get('support_id') || '',
    raised_by_id: params.get('raised_by_id') || '',
    unassigned: params.get('unassigned') === '1',
    overdue: params.get('overdue') === '1',
    date_from: '',
    date_to: '',
    all_time: params.get('all_time') === '1',
    q: '',
  });
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(25);
  const [sort, setSort] = useState('');
  const [team, setTeam] = useState([]);
  const set = (k) => (e) => {
    setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
    setOffset(0);
  };

  useEffect(() => {
    api('/api/admin/support').then(setTeam).catch(() => {});
  }, []);

  const { data, error, loading } = useFetch(() => api('/api/tickets' + qs({ ...f, sort, limit, offset })), [f, sort, limit, offset]);

  return (
    <div>
      <ReportModal open={reportOpen} onClose={() => setReportOpen(false)} isAdmin />
      <div className="page-head">
        <div>
          <h1>All Tickets</h1>
          <span className="muted">Every ticket in the system, with filters</span>
        </div>
        <button className="secondary" onClick={() => setReportOpen(true)}>
          ⬇ Download Report
        </button>
      </div>
      <div className="card">
        <FilterBar>
          <div style={{ maxWidth: 360, flex: 1 }}>
            <label>Search</label>
            <input value={f.q} onChange={set('q')} placeholder="ID, title, category, priority, status, name…" />
          </div>
          <div>
            <label>Status</label>
            <Select value={f.status} onChange={set('status')}>
              <option value="">All</option>
              {STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </div>
          <div>
            <label>Category</label>
            <Select value={f.category} onChange={set('category')}>
              <option value="">All</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {catLabel(c)}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label>Priority</label>
            <Select value={f.priority} onChange={set('priority')}>
              <option value="">All</option>
              {PRIORITIES.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </Select>
          </div>
          <div>
            <label>Support member</label>
            <Select value={f.support_id} onChange={set('support_id')}>
              <option value="">All</option>
              {team.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="adm-tkt-from">From</label>
            <input id="adm-tkt-from" type="date" value={f.date_from} onChange={set('date_from')} />
          </div>
          <div>
            <label htmlFor="adm-tkt-to">To</label>
            <input id="adm-tkt-to" type="date" value={f.date_to} onChange={set('date_to')} />
          </div>
        </FilterBar>
        <div className="checks" style={{ marginBottom: 14, marginTop: 10 }}>
          <label>
            <input type="checkbox" checked={f.unassigned} onChange={set('unassigned')} /> Unassigned only
          </label>
          <label>
            <input type="checkbox" checked={f.overdue} onChange={set('overdue')} /> Overdue only
          </label>
          <label>
            <input type="checkbox" checked={f.all_time} onChange={set('all_time')} /> All time (ignore the current-month default)
          </label>
        </div>
        {!f.all_time && !f.date_from && !f.date_to && (
          <div className="muted small" style={{ margin: '-6px 0 14px' }}>
            Showing this calendar month by default (overdue tickets always show, whenever they were raised). Set a date range, or tick “All time”, to see more.
          </div>
        )}

        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : (
          data && (
            <>
              <TicketTable items={data.items} showRequester sort={sort} onSort={(v) => { setSort(v); setOffset(0); }} />
              <Pagination
                total={data.total}
                limit={limit}
                offset={offset}
                onChange={setOffset}
                onLimitChange={(n) => { setLimit(n); setOffset(0); }}
              />
            </>
          )
        )}
      </div>
    </div>
  );
}
