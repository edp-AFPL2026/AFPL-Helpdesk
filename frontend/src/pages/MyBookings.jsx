import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import BookingTable, { isOver } from '../components/BookingTable.jsx';
import FilterBar from '../components/FilterBar.jsx';
import { ErrorBox, Loading, useFetch } from '../components/ui.jsx';

const STATUS_OPTS = [
  { value: '', label: 'All statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'cancelled', label: 'Cancelled' },
];

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export default function MyBookings() {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo]     = useState('');
  const [status, setStatus]     = useState('');

  function mineUrl() {
    const q = new URLSearchParams();
    if (dateFrom) q.set('date_from', dateFrom);
    if (dateTo)   q.set('date_to',   dateTo);
    if (status)   q.set('status',    status);
    const qs = q.toString();
    return `/api/bookings/mine${qs ? `?${qs}` : ''}`;
  }

  const { data, error, loading, reload } = useFetch(
    () => api(mineUrl()),
    [dateFrom, dateTo, status],
  );
  const [err, setErr] = useState('');

  const cancel = async (b) => {
    const many = b.series_count > 1;
    if (!window.confirm(many ? `Cancel all upcoming dates of this repeating booking (${b.series_count} dates)?` : 'Cancel this booking?')) return;
    setErr('');
    try {
      await api(`/api/bookings/${b.id}/cancel${b.series_count > 1 ? '?scope=series' : ''}`, { method: 'PATCH' });
      reload();
    } catch (e) {
      setErr(e.message);
    }
  };

  const clearFilters = () => { setDateFrom(''); setDateTo(''); setStatus(''); };
  const hasFilter = dateFrom || dateTo || status;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My Bookings</h1>
          <span className="muted">Your hall booking history</span>
        </div>
        <Link to="/halls" className="btn">
          + Book a hall
        </Link>
      </div>

      <FilterBar style={{ marginBottom: 12 }}>
        <div style={{ flex: '0 0 auto' }}>
          <label>From</label>
          <input type="date" value={dateFrom} max={dateTo || undefined}
            onChange={(e) => setDateFrom(e.target.value)} />
        </div>
        <div style={{ flex: '0 0 auto' }}>
          <label>To</label>
          <input type="date" value={dateTo} min={dateFrom || undefined}
            onChange={(e) => setDateTo(e.target.value)} />
        </div>
        <div>
          <label>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUS_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <button type="button" className="secondary" style={{ alignSelf: 'flex-end', whiteSpace: 'nowrap' }}
          onClick={() => { setDateFrom(''); setDateTo(todayISO()); }}>
          Up to today
        </button>
        <button type="button" className="secondary" style={{ alignSelf: 'flex-end', whiteSpace: 'nowrap', marginLeft: hasFilter ? 0 : 'auto' }}
          onClick={() => { const y = new Date().getFullYear(); setDateFrom(`${y}-01-01`); setDateTo(`${y}-12-31`); setStatus(''); }}>
          This year
        </button>
        {hasFilter && (
          <button type="button" className="secondary" style={{ alignSelf: 'flex-end', whiteSpace: 'nowrap', marginLeft: 'auto' }}
            onClick={clearFilters}>
            ✕ Clear
          </button>
        )}
      </FilterBar>

      <div className="card">
        <ErrorBox error={error || err} />
        {loading && !data ? (
          <Loading />
        ) : (
          data && (
            <BookingTable
              items={data}
              onChanged={reload}
              actions={(b) =>
                (b.status === 'pending' || b.status === 'approved') && !isOver(b) && (
                  <button className="danger sm" onClick={() => cancel(b)}>
                    {b.series_count > 1 ? 'Cancel all' : 'Cancel'}
                  </button>
                )
              }
            />
          )
        )}
      </div>
    </div>
  );
}
