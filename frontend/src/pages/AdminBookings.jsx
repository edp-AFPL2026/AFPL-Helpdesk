import { useState } from 'react';
import { api, qs } from '../api.js';
import BookingTable, { isOver } from '../components/BookingTable.jsx';
import { ErrorBox, Loading, Pagination, Success, useFetch } from '../components/ui.jsx';
import FilterBar from '../components/FilterBar.jsx';
import Select from '../components/Select.jsx';

export default function AdminBookings() {
  const [status, setStatus] = useState('pending');
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(25);
  const { data, error, loading, reload } = useFetch(
    () => api('/api/bookings' + qs({ status, limit, offset })),
    [status, limit, offset]
  );
  const [msg, setMsg] = useState({ error: '', ok: '' });

  const decide = async (b, action) => {
    let remarks = null;
    if (action !== 'cancel') {
      remarks = window.prompt(`Optional remarks for the requester (${action}):`, '');
      if (remarks === null) return; // pressed Cancel
    } else if (!window.confirm(b.series_count > 1 ? `Cancel all upcoming dates (${b.series_count})?` : 'Cancel this booking?')) return;
    setMsg({ error: '', ok: '' });
    try {
      await api(`/api/bookings/${b.id}/${action}${action === 'cancel' && b.series_count > 1 ? '?scope=series' : ''}`, {
        method: 'PATCH',
        ...(action === 'cancel' ? {} : { json: { remarks: remarks || null } }),
      });
      const done = { approve: 'approved', reject: 'rejected', cancel: 'cancelled' }[action];
      setMsg({ error: '', ok: `${b.series_count > 1 ? 'Repeating booking' : 'Booking'} ${done}.${action !== 'cancel' ? ' The requester was notified by email.' : ''}` });
      reload();
    } catch (e) {
      setMsg({ error: e.message, ok: '' });
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Booking Requests</h1>
          <span className="muted">Approved bookings can never overlap for the same hall. A repeating booking is approved or rejected as one request.</span>
        </div>
      </div>
      <div className="card">
        <FilterBar>
          <div>
            <label>Status</label>
            <Select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}>
              <option value="">All</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </div>
        </FilterBar>
        <ErrorBox error={error || msg.error} />
        <Success message={msg.ok} />
        {loading && !data ? (
          <Loading />
        ) : (
          data && (
            <>
              <BookingTable
                items={data.items}
                showRequester
                onChanged={reload}
                actions={(b) => (
                  <div className="row">
                    {b.status === 'pending' && (
                      <>
                        <button className="ok sm" onClick={() => decide(b, 'approve')}>
                          Approve
                        </button>
                        <button className="danger sm" onClick={() => decide(b, 'reject')}>
                          Reject
                        </button>
                      </>
                    )}
                    {(b.status === 'pending' || b.status === 'approved') && !isOver(b) && (
                      <button className="secondary sm" onClick={() => decide(b, 'cancel')}>
                        Cancel
                      </button>
                    )}
                  </div>
                )}
              />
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
