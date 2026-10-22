import { hhmm } from './ui.jsx';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** month: 'YYYY-MM'. entries: [{date:'YYYY-MM-DD', start_time, end_time, purpose, status}] */
export default function MonthCalendar({ month, entries, onPrev, onNext }) {
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7; // Monday first
  const today = new Date().toLocaleDateString('en-CA');

  const byDay = {};
  entries.forEach((e) => {
    (byDay[e.date] = byDay[e.date] || []).push(e);
  });

  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(<div key={`b${i}`} className="day blank" />);
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${month}-${String(d).padStart(2, '0')}`;
    cells.push(
      <div key={key} className={`day ${key === today ? 'today' : ''}`}>
        <span className="num">{d}</span>
        {(byDay[key] || []).map((e, i) => (
          <div
            key={i}
            className={`ev ${e.status === 'pending' ? 'pending' : ''}`}
            title={`${hhmm(e.start_time)}-${hhmm(e.end_time)} ${e.purpose} (${e.requested_by_name}, ${e.status})`}
          >
            {hhmm(e.start_time)}-{hhmm(e.end_time)} {e.purpose}
          </div>
        ))}
      </div>
    );
  }

  const title = new Date(y, m - 1, 1).toLocaleDateString([], { month: 'long', year: 'numeric' });
  return (
    <div>
      <div className="row spread" style={{ marginBottom: 8 }}>
        <button className="secondary sm" onClick={onPrev}>
          ‹ Prev
        </button>
        <b>{title}</b>
        <button className="secondary sm" onClick={onNext}>
          Next ›
        </button>
      </div>
      <div className="cal">
        {DOW.map((d) => (
          <div key={d} className="dow">
            {d}
          </div>
        ))}
        {cells}
      </div>
    </div>
  );
}
