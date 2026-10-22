import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import BookingTable from '../components/BookingTable.jsx';
import { ErrorBox, Loading, useFetch } from '../components/ui.jsx';

export default function MyBookings() {
  const { data, error, loading, reload } = useFetch(() => api('/api/bookings/mine'), []);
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
                (b.status === 'pending' || b.status === 'approved') && (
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
