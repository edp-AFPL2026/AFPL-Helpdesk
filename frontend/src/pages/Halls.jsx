import { useEffect, useState } from 'react';
import { api, qs } from '../api.js';
import { Badge, ErrorBox, Loading, Success, fmtDay, hhmm, useFetch } from '../components/ui.jsx';

const todayStr = () => new Date().toLocaleDateString('en-CA');
const addDays = (s, n) => {
  const d = new Date(`${s}T00:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};
const longDay = (s) => new Date(`${s}T00:00:00`).toLocaleDateString([], { dateStyle: 'full' });

export const REPEATS = [
  ['none', 'Does not repeat'],
  ['daily', 'Every day'],
  ['weekdays', 'Every weekday (Mon–Fri)'],
  ['weekly', 'Every week'],
  ['monthly', 'Every month'],
];
const repeatLabel = (r) => (REPEATS.find((x) => x[0] === r) || [0, r])[1].toLowerCase();

export default function Halls() {
  const [tab, setTab] = useState('book');
  const [date, setDate] = useState(todayStr());
  const [booking, setBooking] = useState(null); // hall being booked
  const [notice, setNotice] = useState('');

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Conference Hall Booking</h1>
          <span className="muted">Book a conference room for your meetings</span>
        </div>
      </div>

      <div className="tabs">
        <button className={tab === 'book' ? 'active' : ''} onClick={() => setTab('book')}>
          Book a hall
        </button>
        <button className={tab === 'who' ? 'active' : ''} onClick={() => setTab('who')}>
          Who booked
        </button>
      </div>

      <Success message={notice} />
      {tab === 'book' && (
        <BookTab date={date} setDate={setDate} onBook={(h) => { setNotice(''); setBooking(h); }} refreshKey={notice} />
      )}
      {tab === 'who' && <WhoTab date={date} setDate={setDate} />}

      {booking && (
        <BookingModal
          hall={booking}
          date={date}
          onClose={() => setBooking(null)}
          onDone={(m) => {
            setBooking(null);
            setNotice(m);
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------ cards */
function DateField({ value, onChange, min }) {
  return (
    <label className="datepick">
      <span aria-hidden>📅</span>
      <input type="date" value={value} min={min} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </label>
  );
}

function BookTab({ date, setDate, onBook, refreshKey }) {
  const halls = useFetch(() => api('/api/halls'), []);
  const sched = useFetch(() => api('/api/bookings/schedule' + qs({ date_from: date })), [date, refreshKey]);
  const bySlot = {};
  (sched.data || []).forEach((s) => (bySlot[s.hall_id] = [...(bySlot[s.hall_id] || []), s]));

  return (
    <div>
      <div className="row" style={{ marginBottom: 16 }}>
        <DateField value={date} onChange={setDate} min={todayStr()} />
        <span className="muted small">{longDay(date)}</span>
      </div>
      <ErrorBox error={halls.error || sched.error} />
      {halls.loading && !halls.data ? (
        <Loading />
      ) : halls.data && halls.data.length === 0 ? (
        <div className="alert info">No halls have been added yet. Please contact the admin.</div>
      ) : (
        <div className="hall-grid">
          {(halls.data || []).map((h) => {
            const slots = bySlot[h.id] || [];
            return (
              <div className="hall-card" key={h.id}>
                <div className="hall-top">
                  <div>
                    <h3 className="hall-name">{h.name}</h3>
                    <div className="hall-meta">
                      <span>👥 {h.capacity} seats</span>
                      {h.location && <span>📍 {h.location}</span>}
                    </div>
                  </div>
                  <button onClick={() => onBook(h)}>Book Now</button>
                </div>
                {h.facilities.length > 0 && (
                  <div className="chips">
                    {h.facilities.map((f) => (
                      <span className="chip" key={f}>
                        {f}
                      </span>
                    ))}
                  </div>
                )}
                {slots.length === 0 ? (
                  <div className="avail free">Fully available</div>
                ) : (
                  <div className="avail">
                    <div className="busy-title">Booked on this day</div>
                    {slots.map((s) => (
                      <div className={`slot ${s.status}`} key={s.booking_id}>
                        <b>
                          {hhmm(s.start_time)} – {hhmm(s.end_time)}
                        </b>{' '}
                        {s.requested_by_name} · {s.department}
                        {s.status === 'pending' && <span className="muted"> (awaiting approval)</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ booking form (popup) */
function BookingModal({ hall, date, onClose, onDone }) {
  const [f, setF] = useState({
    date,
    start_time: '11:00',
    end_time: '12:00',
    purpose: '',
    attendees: Math.min(5, hall.capacity),
    recurrence: 'none',
    repeat_until: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const repeats = f.recurrence !== 'none';

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const b = await api('/api/bookings', {
        method: 'POST',
        json: {
          hall_id: hall.id,
          date: f.date,
          start_time: f.start_time,
          end_time: f.end_time,
          purpose: f.purpose,
          attendees: Number(f.attendees),
          recurrence: f.recurrence,
          repeat_until: repeats ? f.repeat_until : null,
        },
      });
      const what = b.series_count > 1 ? `${b.series_count} dates (${repeatLabel(f.recurrence)})` : 'your booking';
      onDone(`${hall.name}: requested ${what}. You will get an email once the admin approves or rejects it.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={submit}>
        <div className="row spread">
          <h2 style={{ margin: 0 }}>Book {hall.name}</h2>
          <button type="button" className="secondary sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="muted small" style={{ margin: '4px 0 12px' }}>
          {hall.capacity} seats{hall.location ? ` · ${hall.location}` : ''}
        </div>
        <ErrorBox error={error} />
        <div className="field">
          <label>Date</label>
          <input type="date" min={todayStr()} value={f.date} onChange={set('date')} required />
        </div>
        <div className="grid2">
          <div className="field">
            <label>Start</label>
            <input type="time" value={f.start_time} onChange={set('start_time')} required />
          </div>
          <div className="field">
            <label>End</label>
            <input type="time" value={f.end_time} onChange={set('end_time')} required />
          </div>
        </div>
        <div className="grid2">
          <div className="field">
            <label>Repeat</label>
            <select value={f.recurrence} onChange={set('recurrence')}>
              {REPEATS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          {repeats && (
            <div className="field">
              <label>Repeat until *</label>
              <input type="date" min={f.date} max={addDays(f.date, 365)} value={f.repeat_until} onChange={set('repeat_until')} required />
            </div>
          )}
        </div>
        {repeats && (
          <div className="muted small" style={{ marginBottom: 10 }}>
            One request covers every date. The admin approves or rejects all of them together. Up to one year ahead.
          </div>
        )}
        <div className="field">
          <label>Number of attendees (max {hall.capacity})</label>
          <input type="number" min={1} max={hall.capacity} value={f.attendees} onChange={set('attendees')} required />
        </div>
        <div className="field">
          <label>Purpose</label>
          <input value={f.purpose} onChange={set('purpose')} required minLength={3} maxLength={300} placeholder="e.g. Production review meeting" />
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy}>{busy ? 'Sending…' : 'Request booking'}</button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ who booked */
function WhoTab({ date, setDate }) {
  const [span, setSpan] = useState('day');
  const to = span === 'day' ? date : addDays(date, 6);
  const { data, error, loading } = useFetch(() => api('/api/bookings/schedule' + qs({ date_from: date, date_to: to })), [date, to]);

  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 14 }}>
        <DateField value={date} onChange={setDate} />
        <select value={span} onChange={(e) => setSpan(e.target.value)} style={{ width: 'auto' }}>
          <option value="day">One day</option>
          <option value="week">Seven days</option>
        </select>
        <span className="muted small">
          {span === 'day' ? longDay(date) : `${fmtDay(date)} – ${fmtDay(to)}`}
        </span>
      </div>
      <ErrorBox error={error} />
      {loading && !data ? (
        <Loading />
      ) : !data || data.length === 0 ? (
        <div className="empty">No hall is booked in this period.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Time</th>
                <th>Hall</th>
                <th>Booked by</th>
                <th>Department</th>
                <th>Purpose</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.booking_id}>
                  <td>{fmtDay(s.date)}</td>
                  <td>
                    {hhmm(s.start_time)} - {hhmm(s.end_time)}
                  </td>
                  <td>{s.hall_name}</td>
                  <td>{s.requested_by_name}</td>
                  <td>{s.department}</td>
                  <td>
                    {s.purpose}
                    {s.recurrence && <div className="muted small">Repeats {repeatLabel(s.recurrence)}</div>}
                  </td>
                  <td>
                    <Badge kind={`bk-${s.status}`}>{s.status}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
