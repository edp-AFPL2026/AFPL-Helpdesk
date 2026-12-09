import { Fragment, useState } from 'react';
import { api } from '../api.js';
import { Badge, ErrorBox, fmtDay, hhmm } from './ui.jsx';

/** Has this booking's end time passed (browser clock)? */
export const isOver = (b) => new Date(`${b.date}T${b.end_time}`) <= new Date();
const shownStatus = (b) => (b.status === 'approved' && isOver(b) ? 'completed' : b.status);

const REPEAT_TEXT = { daily: 'every day', weekdays: 'every weekday', weekly: 'every week', monthly: 'every month' };

/** Every date of a repeating booking, each with its own Cancel button. */
function SeriesDates({ seriesId, onChanged, colSpan }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const load = () =>
    api(`/api/bookings/series/${seriesId}`)
      .then(setRows)
      .catch((e) => setErr(e.message));
  if (rows === null && !err) load();

  const cancelOne = async (b) => {
    if (!window.confirm(`Cancel only ${fmtDay(b.date)}?`)) return;
    try {
      await api(`/api/bookings/${b.id}/cancel`, { method: 'PATCH' });
      await load();
      onChanged && onChanged();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <tr>
      <td colSpan={colSpan} style={{ background: '#f7f9fc' }}>
        <ErrorBox error={err} />
        {!rows ? (
          <span className="muted small">Loading dates…</span>
        ) : (
          <div className="chips" style={{ gap: 8 }}>
            {rows.map((b) => (
              <span className="chip" key={b.id} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', opacity: b.status === 'cancelled' || b.status === 'rejected' ? 0.55 : 1 }}>
                {fmtDay(b.date)} <Badge kind={`bk-${shownStatus(b)}`}>{shownStatus(b)}</Badge>
                {(b.status === 'pending' || b.status === 'approved') && !isOver(b) && (
                  <button type="button" className="danger sm" style={{ padding: '0 6px' }} onClick={() => cancelOne(b)}>
                    ✕
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
      </td>
    </tr>
  );
}

/** actions: (booking) => ReactNode.  onChanged: called after a single date of a repeat was cancelled. */
export default function BookingTable({ items, showRequester = false, actions, onChanged }) {
  const [open, setOpen] = useState({});
  if (!items.length) return <div className="empty">No bookings found.</div>;
  const cols = 6 + (showRequester ? 1 : 0) + (actions ? 1 : 0);
  return (
    <div className="table-wrap tt-scroll">
      <table>
        <thead>
          <tr>
            <th>Hall</th>
            <th>Date</th>
            <th>Time</th>
            {showRequester && <th>Requested by</th>}
            <th>Purpose</th>
            <th>People</th>
            <th>Status</th>
            {actions && <th />}
          </tr>
        </thead>
        <tbody>
          {items.map((b) => {
            const repeats = b.series_count > 1;
            return (
              <Fragment key={b.id}>
                <tr>
                  <td>{b.hall_name}</td>
                  <td>
                    {fmtDay(b.date)}
                    {repeats && (
                      <div className="muted small">
                        Repeats {REPEAT_TEXT[b.recurrence] || b.recurrence} until {fmtDay(b.repeat_until)}
                        <br />
                        {b.series_count} dates ·{' '}
                        <a href="#dates" onClick={(e) => { e.preventDefault(); setOpen({ ...open, [b.id]: !open[b.id] }); }}>
                          {open[b.id] ? 'hide dates' : 'show dates'}
                        </a>
                      </div>
                    )}
                  </td>
                  <td>
                    {hhmm(b.start_time)} - {hhmm(b.end_time)}
                  </td>
                  {showRequester && (
                    <td>
                      {b.requested_by_name}
                      {b.requested_by_department && <div className="muted small">{b.requested_by_department}</div>}
                    </td>
                  )}
                  <td>
                    {b.purpose}
                    {b.admin_remarks && <div className="muted small">Admin: {b.admin_remarks}</div>}
                  </td>
                  <td>{b.attendees}</td>
                  <td>
                    <Badge kind={`bk-${shownStatus(b)}`}>{shownStatus(b)}</Badge>
                  </td>
                  {actions && <td>{actions(b)}</td>}
                </tr>
                {repeats && open[b.id] && <SeriesDates seriesId={b.series_id} onChanged={onChanged} colSpan={cols} />}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
