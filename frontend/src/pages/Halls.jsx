import { useEffect, useState } from 'react';
import { api, qs } from '../api.js';
import { dayLoad } from '../occupancy.js';
import { Badge, ErrorBox, Loading, Success, fmtDay, hhmm, useFetch, useSettings } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import BookingTable, { isOver } from '../components/BookingTable.jsx';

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
  const [booking, setBooking] = useState(null); // hall being booked: {hall, date?, start?, end?}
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
        <button className={tab === 'my' ? 'active' : ''} onClick={() => setTab('my')}>
          My bookings
        </button>
      </div>

      <Success message={notice} />
      {tab === 'book' && (
        <BookTab date={date} setDate={setDate} onBook={(h) => { setNotice(''); setBooking({ hall: h }); }} onCalendar={(h) => { setNotice(''); setBooking({ hall: h }); }} refreshKey={notice} />
      )}
      {tab === 'who' && <WhoTab date={date} setDate={setDate} />}
      {tab === 'my' && <MyTab />}

      {booking && (
        <BookingModal
          hall={booking.hall}
          date={booking.date || date}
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

function BookTab({ date, setDate, onBook, onCalendar, refreshKey }) {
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
            const load = dayLoad(slots);
            return (
              <div className={`hall-card clickable load-${load.level}`} key={h.id} onClick={() => onCalendar(h)} title="Book this hall and see when it is free">
                <div className="hall-top">
                  <div>
                    <h3 className="hall-name">{h.name}</h3>
                    <div className="hall-meta">
                      <span>👥 {h.capacity} seats</span>
                      {h.location && <span>📍 {h.location}</span>}
                    </div>
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); onBook(h); }}>Book Now</button>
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
                <div className="hall-cal-link">📆 Pick a date &amp; time →</div>
                {slots.length > 0 && (
                  <div className="hall-load-hint">
                    <span className="muted small">
                      {slots.length} booking{slots.length !== 1 ? 's' : ''} on this day — click to view schedule
                    </span>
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

/* ------------------------------------------------------------ booking popup: pick a day, then a time (like a cinema booking) */
const SLOT = 30; // minutes
const pad2 = (n) => String(n).padStart(2, '0');
const fmtMin = (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const dayParts = (s) => {
  const d = new Date(`${s}T00:00:00`);
  return { wd: d.toLocaleDateString([], { weekday: 'short' }), dd: d.getDate(), mon: d.toLocaleDateString([], { month: 'short' }) };
};

function BookingModal({ hall, date, onClose, onDone }) {
  const { hallManagement, settings } = useSettings();
  const maxDays = settings ? settings.hall_max_days_ahead : 365;
  const today = todayStr();
  const [day, setDay] = useState(date < today ? today : date); // today by default
  const [first, setFirst] = useState(() => (date < today ? today : date));
  const [sel, setSel] = useState(null); // {a, b} minutes
  const [anchor, setAnchor] = useState(null); // start picked, waiting for the end
  const [f, setF] = useState({ purpose: '', attendees: Math.min(5, hall.capacity), recurrence: 'none', repeat_until: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const repeats = f.recurrence !== 'none';
  const lastDay = addDays(today, maxDays);

  const sched = useFetch(() => api('/api/bookings/schedule' + qs({ date_from: day, date_to: day })), [day]);
  const taken = (sched.data || []).filter((x) => x.hall_id === hall.id);
  const week = useFetch(() => api('/api/bookings/schedule' + qs({ date_from: first, date_to: addDays(first, 6) })), [first, sched.data]);
  const loadOf = (d) => dayLoad((week.data || []).filter((x) => x.hall_id === hall.id && x.date === d));
  const dayLevel = dayLoad(taken);

  let from = 7 * 60;
  let to = 20 * 60;
  taken.forEach((x) => {
    from = Math.min(from, Math.floor(toMin(x.start_time) / 60) * 60);
    to = Math.max(to, Math.ceil(toMin(x.end_time) / 60) * 60);
  });
  const slots = [];
  for (let m = from; m < to; m += SLOT) slots.push(m);
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const hit = (m) => taken.find((x) => toMin(x.start_time) < m + SLOT && toMin(x.end_time) > m);
  const past = (m) => day === today && m + SLOT <= nowMin;
  const busyBetween = (a, b) => taken.some((x) => toMin(x.start_time) < b && toMin(x.end_time) > a);

  const chooseDay = (d) => {
    setDay(d);
    setSel(null);
    setAnchor(null);
    setError('');
  };
  const pick = (m) => {
    setError('');
    if (anchor !== null && m > anchor && !busyBetween(anchor, m + SLOT)) {
      setSel({ a: anchor, b: m + SLOT });
      setAnchor(null);
    } else {
      setAnchor(m); // first click, or start over
      setSel({ a: m, b: m + SLOT });
    }
  };
  const inSel = (m) => sel && m + SLOT > sel.a && m < sel.b;
  const setFrom = (v) => {
    if (!v) return setSel(null);
    const a = toMin(v);
    setAnchor(null);
    setSel({ a, b: sel && sel.b > a ? sel.b : a + 60 });
  };
  const setTo = (v) => {
    if (!v) return;
    const b = toMin(v);
    setAnchor(null);
    setSel({ a: sel ? sel.a : Math.max(b - 60, 0), b });
  };
  const mins = sel ? sel.b - sel.a : 0;
  const lenText = `${Math.floor(mins / 60) ? `${Math.floor(mins / 60)} hr ` : ''}${mins % 60 ? `${mins % 60} min` : ''}`.trim();

  // seven days at a time
  const strip = Array.from({ length: 7 }, (_, i) => addDays(first, i)).filter((d) => d <= lastDay);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e) => {
    e.preventDefault();
    if (!sel) return setError('Enter the From and To time, or pick them from the slots on the left.');
    if (sel.b <= sel.a) return setError('The end time must be after the start time.');
    if (day === today && sel.a < nowMin) return setError('The start time has already passed.');
    if (busyBetween(sel.a, sel.b)) return setError('That time overlaps a booking (shown in yellow). Choose a free time.');
    setBusy(true);
    setError('');
    try {
      const b = await api('/api/bookings', {
        method: 'POST',
        json: {
          hall_id: hall.id,
          date: day,
          start_time: fmtMin(sel.a),
          end_time: fmtMin(sel.b),
          purpose: f.purpose,
          attendees: Number(f.attendees),
          recurrence: f.recurrence,
          repeat_until: repeats ? f.repeat_until : null,
        },
      });
      const what = b.series_count > 1 ? `${b.series_count} dates (${repeatLabel(f.recurrence)})` : 'your booking';
      onDone(hallManagement
        ? `${hall.name}: requested ${what}. You will get an email once the admin approves or rejects it.`
        : `${hall.name}: booked ${what}. It is confirmed.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal book-modal" onSubmit={submit}>
        <div className="row spread">
          <div>
            <h2 style={{ margin: 0 }}>{hall.name}</h2>
            <div className="muted small">
              👥 {hall.capacity} seats{hall.location ? ` · 📍 ${hall.location}` : ''}
              {hall.facilities.length > 0 ? ` · ${hall.facilities.join(', ')}` : ''}
            </div>
          </div>
          <button type="button" className="secondary sm" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="book-split">
          <div className="bk-left">
            <div className="bk-strip">
              <button type="button" className="secondary sm" disabled={first <= today} onClick={() => setFirst(addDays(first, -7) < today ? today : addDays(first, -7))} aria-label="Earlier days">
                ‹
              </button>
              <div className="bk-days">
                {strip.map((d) => {
                  const p = dayParts(d);
                  const ld = loadOf(d);
                  return (
                    <button type="button" key={d} className={`bk-day lvl-${ld.level} ${d === day ? 'on' : ''}`} onClick={() => chooseDay(d)} title={ld.pct ? `${ld.pct}% booked` : 'Fully available'}>
                      <span>{d === today ? 'Today' : p.wd}</span>
                      <b>{p.dd}</b>
                      <span>{ld.level === 'full' ? 'Full' : p.mon}</span>
                    </button>
                  );
                })}
              </div>
              <button type="button" className="secondary sm" disabled={addDays(first, 7) > lastDay} onClick={() => setFirst(addDays(first, 7))} aria-label="Later days">
                ›
              </button>
              <input
                type="date"
                className="bk-jump"
                min={today}
                max={lastDay}
                value={day}
                onChange={(e) => {
                  if (!e.target.value) return;
                  chooseDay(e.target.value);
                  setFirst(e.target.value);
                }}
                aria-label="Pick another date"
              />
            </div>

            <div className="bk-title">
              {longDay(day)}
              <span className="bk-key">
                <i className="k-av" /> Available <i className="k-sel" /> Selected <i className="k-bk" /> Booked <i className="k-full" /> Day full
                {hallManagement && (
                  <>
                    <i className="k-pd" /> Awaiting approval
                  </>
                )}
              </span>
            </div>

            <div className={`load-bar ${dayLevel.level}`} style={{ margin: '0 0 12px' }}>
              <div className="load-track">
                <i style={{ width: `${dayLevel.pct}%` }} />
              </div>
              <span>{dayLevel.level === 'full' ? 'Fully booked' : dayLevel.pct === 0 ? 'Fully available' : `${dayLevel.pct}% booked`}</span>
            </div>
            <ErrorBox error={sched.error} />
            <div className={`bk-slots day-${dayLevel.level}`}>
              {slots.map((m) => {
                const h = hit(m);
                const off = past(m);
                const cls = h ? (h.status === 'pending' ? 'pending' : 'booked') : off ? 'past' : inSel(m) ? 'sel' : 'free';
                return (
                  <button
                    type="button"
                    key={m}
                    className={`bk-slot ${cls}`}
                    disabled={!!h || off}
                    onClick={() => pick(m)}
                    title={h ? `${hhmm(h.start_time)}–${hhmm(h.end_time)} · ${h.requested_by_name} (${h.department})\n${h.purpose}` : off ? 'Already passed' : ''}
                  >
                    <b>{fmtMin(m)}</b>
                    <small>{h ? (h.status === 'pending' ? 'Pending' : 'Booked') : off ? '' : inSel(m) ? '✓' : 'Free'}</small>
                  </button>
                );
              })}
            </div>
            <div className="muted small" style={{ marginTop: 8 }}>
              Type the From and To time on the right, or click a start time and then an end time here. Yellow = booked; red = the whole day is booked.
            </div>

            {taken.length > 0 && (
              <div className="bk-taken">
                <b>Already booked on {fmtDay(day)}</b>
                {taken.map((x) => (
                  <div key={x.booking_id}>
                    {hhmm(x.start_time)}–{hhmm(x.end_time)} · {x.requested_by_name} ({x.department}) · {x.purpose}
                    {x.status === 'pending' && <span className="muted"> · awaiting approval</span>}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bk-right">
            <h3 style={{ margin: '0 0 10px' }}>Your booking</h3>
            <ErrorBox error={error} />
            <div className={`bk-summary ${sel ? 'on' : ''}`}>
              {sel ? (
                <>
                  <b>{fmtDay(day)}</b>
                  <div className="bk-time">
                    {fmtMin(sel.a)} – {fmtMin(sel.b)}
                  </div>
                  <span>{lenText}</span>
                </>
              ) : (
                <span>No time picked yet</span>
              )}
            </div>
            <div className="grid2">
              <div className="field">
                <label>From *</label>
                <input type="time" step={300} value={sel ? fmtMin(sel.a) : ''} onChange={(e) => setFrom(e.target.value)} required />
              </div>
              <div className="field">
                <label>To *</label>
                <input type="time" step={300} value={sel ? fmtMin(sel.b) : ''} onChange={(e) => setTo(e.target.value)} required />
              </div>
            </div>
            <div className="field">
              <label>Purpose</label>
              <input value={f.purpose} onChange={set('purpose')} required minLength={3} maxLength={300} placeholder="e.g. Production review meeting" />
            </div>
            <div className="field">
              <label>Number of attendees (max {hall.capacity})</label>
              <input type="number" min={1} max={hall.capacity} value={f.attendees} onChange={set('attendees')} required />
            </div>
            <div className="field">
              <label>Repeat</label>
              <Select value={f.recurrence} onChange={set('recurrence')}>
                {REPEATS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </div>
            {repeats && (
              <div className="field">
                <label>Repeat until *</label>
                <input type="date" min={day} max={lastDay} value={f.repeat_until} onChange={set('repeat_until')} required />
                <div className="muted small" style={{ marginTop: 4 }}>
                  {hallManagement ? 'One request covers every date; the admin approves them together.' : 'One booking covers every date.'}
                </div>
              </div>
            )}
            <button disabled={busy} style={{ width: '100%' }}>
              {busy ? 'Saving…' : hallManagement ? 'Request booking' : 'Book hall'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ my bookings */
const BK_STATUSES = [
  { value: '', label: 'All statuses' },
  { value: 'pending',   label: 'Pending' },
  { value: 'approved',  label: 'Approved' },
  { value: 'rejected',  label: 'Rejected' },
  { value: 'cancelled', label: 'Cancelled' },
];

function MyTab() {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo,   setDateTo]   = useState('');
  const [status,   setStatus]   = useState('');

  function mineUrl() {
    const q = new URLSearchParams();
    if (dateFrom) q.set('date_from', dateFrom);
    if (dateTo)   q.set('date_to',   dateTo);
    if (status)   q.set('status',    status);
    const qs = q.toString();
    return `/api/bookings/mine${qs ? `?${qs}` : ''}`;
  }

  const { data, error, loading, reload } = useFetch(() => api(mineUrl()), [dateFrom, dateTo, status]);
  const [err, setErr] = useState('');

  const hasFilter = dateFrom || dateTo || status;

  const cancel = async (b) => {
    const many = b.series_count > 1;
    if (!window.confirm(many
      ? `Cancel all upcoming dates of this repeating booking (${b.series_count} dates)?`
      : 'Cancel this booking?')) return;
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
      {/* filter bar */}
      <div style={{
        display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end',
        background: 'var(--card,#fff)', border: '1px solid var(--border)',
        borderRadius: 'var(--radius)', padding: '10px 14px', marginBottom: 12,
      }}>
        <div>
          <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, marginBottom: 3, color: 'var(--muted)' }}>From</label>
          <input type="date" value={dateFrom} max={dateTo || undefined}
            style={{ fontSize: 'var(--text-sm)' }}
            onChange={(e) => setDateFrom(e.target.value)} />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, marginBottom: 3, color: 'var(--muted)' }}>To</label>
          <input type="date" value={dateTo} min={dateFrom || undefined}
            style={{ fontSize: 'var(--text-sm)' }}
            onChange={(e) => setDateTo(e.target.value)} />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, marginBottom: 3, color: 'var(--muted)' }}>Status</label>
          <select value={status} style={{ fontSize: 'var(--text-sm)' }}
            onChange={(e) => setStatus(e.target.value)}>
            {BK_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <button type="button" className="secondary" style={{ whiteSpace: 'nowrap' }}
          onClick={() => { setDateFrom(''); setDateTo(todayStr()); setStatus(''); }}>
          Up to today
        </button>
        <button type="button" className="secondary" style={{ whiteSpace: 'nowrap' }}
          onClick={() => { const y = new Date().getFullYear(); setDateFrom(`${y}-01-01`); setDateTo(`${y}-12-31`); setStatus(''); }}>
          This year
        </button>
        {hasFilter && (
          <button type="button" className="secondary" style={{ whiteSpace: 'nowrap', marginLeft: 'auto' }}
            onClick={() => { setDateFrom(''); setDateTo(''); setStatus(''); }}>
            ✕ Clear
          </button>
        )}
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

/* ------------------------------------------------------------ who booked */
function WhoTab({ date, setDate }) {
  const [span, setSpan] = useState('day');
  const to = span === 'day' ? date : addDays(date, 6);
  const { data, error, loading } = useFetch(() => api('/api/bookings/schedule' + qs({ date_from: date, date_to: to })), [date, to]);

  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 14 }}>
        <DateField value={date} onChange={setDate} />
        <Select value={span} onChange={(e) => setSpan(e.target.value)} style={{ width: 'auto' }}>
          <option value="day">One day</option>
          <option value="week">Seven days</option>
        </Select>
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
