import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import TicketTable from '../components/TicketTable.jsx';
import { CATEGORIES, ErrorBox, Loading, PRIORITIES, Pagination, STATUSES, catLabel, useFetch } from '../components/ui.jsx';

const LIMIT = 25;

export default function AdminTickets() {
  const [params] = useSearchParams();
  const [f, setF] = useState({
    status: params.get('status') || '',
    category: '',
    priority: '',
    support_id: '',
    unassigned: params.get('unassigned') === '1',
    include_archived: false,
    date_from: '',
    date_to: '',
    q: '',
  });
  const [offset, setOffset] = useState(0);
  const [team, setTeam] = useState([]);
  const set = (k) => (e) => {
    setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
    setOffset(0);
  };

  useEffect(() => {
    api('/api/admin/support').then(setTeam).catch(() => {});
  }, []);

  const { data, error, loading } = useFetch(() => api('/api/tickets' + qs({ ...f, limit: LIMIT, offset })), [f, offset]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>All Tickets</h1>
          <span className="muted">Every ticket in the system, with filters</span>
        </div>
      </div>
      <div className="card">
        <div className="inline-filters">
          <div style={{ maxWidth: 240 }}>
            <label>Search</label>
            <input value={f.q} onChange={set('q')} placeholder="Title or requester name" />
          </div>
          <div>
            <label>Status</label>
            <select value={f.status} onChange={set('status')}>
              <option value="">All</option>
              {STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label>Category</label>
            <select value={f.category} onChange={set('category')}>
              <option value="">All</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {catLabel(c)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>Priority</label>
            <select value={f.priority} onChange={set('priority')}>
              <option value="">All</option>
              {PRIORITIES.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </div>
          <div>
            <label>Support member</label>
            <select value={f.support_id} onChange={set('support_id')}>
              <option value="">All</option>
              {team.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>From</label>
            <input type="date" value={f.date_from} onChange={set('date_from')} />
          </div>
          <div>
            <label>To</label>
            <input type="date" value={f.date_to} onChange={set('date_to')} />
          </div>
        </div>
        <div className="checks" style={{ marginBottom: 14 }}>
          <label>
            <input type="checkbox" checked={f.unassigned} onChange={set('unassigned')} /> Unassigned only
          </label>
          <label>
            <input type="checkbox" checked={f.include_archived} onChange={set('include_archived')} /> Include archived
          </label>
        </div>

        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : (
          data && (
            <>
              <TicketTable items={data.items} showRequester />
              <Pagination total={data.total} limit={LIMIT} offset={offset} onChange={setOffset} />
            </>
          )
        )}
      </div>
    </div>
  );
}
