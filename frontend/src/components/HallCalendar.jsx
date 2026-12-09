import { useEffect, useRef, useState } from 'react';
import { api, qs } from '../api.js';
import { ErrorBox, hhmm, useFetch, useSettings } from './ui.jsx';

const SLOT = 30; // minutes per row
const ROW_H = 26; // px per row
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => d.toLocaleDateString('en-CA');
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fmtMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const HUES = [
  ['#3a609c', '#5b82c4'],
  ['#7b4fa3', '#a173c9'],
  ['#c2570c', '#e8873c'],
  ['#0f8a8a', '#3cb5b5'],
  ['#b0366b', '#d5628f'],
  ['#4d7c0f', '#76a82f'],
];
const hueFor = (name = '') => HUES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length];
const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const mondayOf = (s) => {
  const d = new Date(`${s}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
};
const plus = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/**
 * Week calendar for one hall. Booked times are shown with who booked them (and their department);
 * click a free slot (or drag over several) to start a booking for that time.
 * onPick(dateString, 'HH:MM', 'HH:MM') opens the booking form.
 */
export default function HallCalendar({ hall, startDate, onPick, onClose, embedded = false, selected = null }) {
  const { hallManagement } = useSettings();
  const today = iso(new Date());
  const [monday, setMonday] = useState(() => mondayOf(startDate));
  const days = Array.from({ length: 7 }, (_, i) => plus(monday, i));
  const from = iso(days[0]);
  const to = iso(days[6]);
  useEffect(() => {
    if (embedded && startDate && (startDate < from || startDate > to)) setMonday(mondayOf(startDate));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate]);
  const sched = useFetch(() => api('/api/bookings/schedule' + qs({ date_from: from, date_to: to })), [from, to]);
  const mine = (sched.data || []).filter((s) => s.hall_id === hall.id);

  // visible hours: 07:00-20:00, widened if something is booked outside that
  let dayStart = 7 * 60;
  let dayEnd = 20 * 60;
  mine.forEach((s) => {
    dayStart = Math.min(dayStart, Math.floor(toMin(s.start_time) / 60) * 60);
    dayEnd = Math.max(dayEnd, Math.ceil(toMin(s.end_time) / 60) * 60);
  });
  const rows = (dayEnd - dayStart) / SLOT;

  const [drag, setDrag] = useState(null); // {day, a, b} in minutes
  const [hint, setHint] = useState('');
  const [ghost, setGhost] = useState(null); // free slot under the pointer: {day, m}
  const colRefs = useRef({});

  useEffect(() => {
    if (embedded) return undefined; // the booking form around it handles Escape
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const slotAt = (day, clientY) => {
    const el = colRefs.current[day];
    const y = clientY - el.getBoundingClientRect().top;
    const idx = Math.min(rows - 1, Math.max(0, Math.floor(y / ROW_H)));
    return dayStart + idx * SLOT;
  };

  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const isPast = (day, m) => day < today || (day === today && m + SLOT <= nowMin);
  const overlaps = (day, a, b) => mine.some((s) => s.date === day && toMin(s.start_time) < b && toMin(s.end_time) > a);

  const finish = (day, a, b) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b) + SLOT;
    if (isPast(day, lo)) return setHint('That time has already passed.');
    if (overlaps(day, lo, hi)) return setHint('That time overlaps an existing booking. Pick a free slot.');
    setHint('');
    // a single click books one hour (or the rest of the day if less is left)
    const end = hi - lo === SLOT ? Math.min(lo + 60, dayEnd) : hi;
    onPick(day, fmtMin(lo), fmtMin(Math.max(end, lo + SLOT)));
  };

  const down = (day) => (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const m = slotAt(day, e.clientY);
    setDrag({ day, a: m, b: m });
  };
  const move = (day) => (e) => {
    if (drag) return drag.day === day && setDrag({ ...drag, b: slotAt(day, e.clientY) });
    const m = slotAt(day, e.clientY);
    setGhost(isPast(day, m) || overlaps(day, m, m + SLOT) ? null : { day, m });
  };
  const up = (day) => (e) => {
    if (!drag || drag.day !== day) return setDrag(null);
    const m = slotAt(day, e.clientY);
    const d = { ...drag };
    setDrag(null);
    finish(day, d.a, m);
  };

  const weekLabel = `${days[0].toLocaleDateString([], { day: 'numeric', month: 'short' })} – ${days[6].toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const hours = [];
  for (let m = dayStart; m < dayEnd; m += 60) hours.push(m);

  return (
    <div className={embedded ? 'hcal-embedded' : 'modal-back'} onMouseDown={(e) => !embedded && e.target === e.currentTarget && onClose()}>
      <div className={embedded ? '' : 'modal hcal-modal'} onMouseUp={() => setDrag(null)}>
        {embedded ? (
          <h3 style={{ margin: '0 0 2px' }}>When is {hall.name} free?</h3>
        ) : (
          <div className="row spread">
            <div>
              <h2 style={{ margin: 0 }}>{hall.name}</h2>
              <div className="muted small">
                {hall.capacity} seats{hall.location ? ` · ${hall.location}` : ''} · click a free time, or drag over several, to book
              </div>
            </div>
            <button type="button" className="secondary sm" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
        )}
        {embedded && <div className="muted small">Coloured blocks are booked (one colour per person). Click a free time, or drag over several, to fill the form.</div>}

        <div className="row hcal-nav">
          <button type="button" className="secondary sm" onClick={() => setMonday(plus(monday, -7))} aria-label="Previous week">
            ‹
          </button>
          <b className="hcal-week">{weekLabel}</b>
          <button type="button" className="secondary sm" onClick={() => setMonday(plus(monday, 7))} aria-label="Next week">
            ›
          </button>
          <button type="button" className="secondary sm" onClick={() => setMonday(mondayOf(today))}>
            Today
          </button>
          <input
            type="date"
            className="hcal-jump"
            value={from}
            onChange={(e) => e.target.value && setMonday(mondayOf(e.target.value))}
            aria-label="Jump to date"
          />
          <span className="hcal-key">
            <i className="k-free" /> Free <i className="k-booked" /> Booked (colour = person) {hallManagement && (<><i className="k-pending" /> Awaiting approval</>)}
          </span>
        </div>

        <ErrorBox error={sched.error} />
        {hint && <div className="alert error">{hint}</div>}

        <div className="hcal-scroll">
          <div className="hcal">
            <div className="hcal-head">
              <div className="hcal-corner" />
              {days.map((d) => (
                <div key={iso(d)} className={`hcal-dayhead ${iso(d) === today ? 'today' : ''}`}>
                  <span>{d.toLocaleDateString([], { weekday: 'short' })}</span>
                  <b>{d.getDate()}</b>
                </div>
              ))}
            </div>
            <div className="hcal-body">
              <div className="hcal-times" style={{ height: rows * ROW_H }}>
                {hours.map((m) => (
                  <div key={m} style={{ top: ((m - dayStart) / SLOT) * ROW_H }}>
                    {fmtMin(m)}
                  </div>
                ))}
              </div>
              {days.map((d) => {
                const day = iso(d);
                const events = mine.filter((s) => s.date === day);
                return (
                  <div
                    key={day}
                    ref={(el) => (colRefs.current[day] = el)}
                    className={`hcal-col ${day === today ? 'today' : ''}`}
                    style={{ height: rows * ROW_H, backgroundSize: `100% ${ROW_H * 2}px` }}
                    onPointerDown={down(day)}
                    onPointerMove={move(day)}
                    onPointerUp={up(day)}
                    onPointerLeave={() => setGhost(null)}
                  >
                    {day < today && <div className="hcal-past" style={{ height: '100%' }} />}
                    {day === today && nowMin > dayStart && nowMin < dayEnd && (
                      <>
                        <div className="hcal-past" style={{ height: ((nowMin - dayStart) / SLOT) * ROW_H }} />
                        <div className="hcal-now" style={{ top: ((nowMin - dayStart) / SLOT) * ROW_H }} />
                      </>
                    )}
                    {events.map((s) => {
                      const top = ((toMin(s.start_time) - dayStart) / SLOT) * ROW_H;
                      const h = ((toMin(s.end_time) - toMin(s.start_time)) / SLOT) * ROW_H;
                      const [c1, c2] = hueFor(s.requested_by_name);
                      return (
                        <div
                          key={s.booking_id}
                          className={`hcal-ev ${s.status}`}
                          style={{ top, height: h - 2, ...(s.status === 'pending' ? {} : { background: `linear-gradient(160deg, ${c2}, ${c1})`, borderLeftColor: c1 }) }}
                          title={`${hhmm(s.start_time)}–${hhmm(s.end_time)} · ${s.requested_by_name} (${s.department})\n${s.purpose}${s.status === 'pending' ? '\nAwaiting approval' : ''}`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onPointerUp={(e) => e.stopPropagation()}
                        >
                          <b>
                            {hhmm(s.start_time)}–{hhmm(s.end_time)}
                          </b>
                          <span>
                            <i className="hcal-av">{initials(s.requested_by_name)}</i>
                            {s.requested_by_name}
                          </span>
                          {h >= ROW_H * 2.5 && <small>{s.department}</small>}
                          {h >= ROW_H * 3.5 && <small>{s.purpose}</small>}
                        </div>
                      );
                    })}
                    {selected && !drag && selected.date === day && selected.start && selected.end && toMin(selected.end) > dayStart && (
                      <div
                        className="hcal-sel"
                        style={{
                          top: ((Math.max(toMin(selected.start), dayStart) - dayStart) / SLOT) * ROW_H,
                          height: ((toMin(selected.end) - Math.max(toMin(selected.start), dayStart)) / SLOT) * ROW_H - 2,
                        }}
                      >
                        {selected.start}–{selected.end}
                      </div>
                    )}
                    {ghost && !drag && ghost.day === day && (
                      <div className="hcal-ghost" style={{ top: ((ghost.m - dayStart) / SLOT) * ROW_H, height: ROW_H - 2 }}>
                        + {fmtMin(ghost.m)}
                      </div>
                    )}
                    {drag && drag.day === day && (
                      <div
                        className="hcal-sel"
                        style={{
                          top: ((Math.min(drag.a, drag.b) - dayStart) / SLOT) * ROW_H,
                          height: ((Math.abs(drag.a - drag.b) + SLOT) / SLOT) * ROW_H - 2,
                        }}
                      >
                        {fmtMin(Math.min(drag.a, drag.b))}–{fmtMin(Math.max(drag.a, drag.b) + SLOT)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
