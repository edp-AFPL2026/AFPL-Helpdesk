import { Link } from 'react-router-dom';
import { OverdueBadge, PriorityBadge, StatusBadge, catLabel, fmtDateTime } from './ui.jsx';

// Sortable column headings: click cycles  none -> first -> reverse -> none
const ARROW = { '': '⇅', asc: '▲', desc: '▼' };
const HINTS = {
  status: ['Open → In Progress → Closed', 'Closed → In Progress → Open'],
  priority: ['Critical → High → Medium → Low', 'Low → Medium → High → Critical'],
  created: ['Newest → Oldest', 'Oldest → Newest'],
};

function ticketDuration(t) {
  if (!t.closed_at) return '—';
  const totalMinutes = Math.floor((new Date(t.closed_at) - new Date(t.created_at)) / 60000);
  if (totalMinutes < 60) {
    const n = Math.max(totalMinutes, 1);
    return `${n} min${n === 1 ? '' : 's'}`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) return `${totalHours} hour${totalHours === 1 ? '' : 's'}`;
  const days = Math.floor(totalHours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

function SortHead({ column, label, sort, onSort }) {
  if (!onSort) return <th>{label}</th>;
  const dir = sort.startsWith(`${column}_`) ? sort.slice(column.length + 1) : '';
  const next = dir === '' ? `${column}_asc` : dir === 'asc' ? `${column}_desc` : '';
  const title = dir === 'asc' ? `${HINTS[column][0]} (click to reverse)` : dir === 'desc' ? `${HINTS[column][1]} (click to clear)` : `Click to sort: ${HINTS[column][0]}`;
  return (
    <th>
      <button type="button" className="sort-btn" onClick={() => onSort(next)} title={title}>
        {label} <span className={dir ? 'on' : ''} aria-hidden="true">{ARROW[dir]}</span>
      </button>
    </th>
  );
}

export default function TicketTable({ items, showRequester = false, showAssignee = true, sort = '', onSort, maxHeight, onReopen, reopenWindow = 0 }) {
  if (!items.length) return <div className="empty">No tickets found.</div>;
  // Always the same box, on every page, whether it holds 3 rows or 15: about 10 rows show at once (fewer
  // if maxHeight is set smaller, for a compact dashboard widget), any more scroll inside it.
  return (
    <div className="table-wrap tt-scroll" style={maxHeight ? { maxHeight } : undefined}>
      <table>
        <thead>
          <tr>
            <th>Ticket</th>
            <th>Title</th>
            <th>Category</th>
            <SortHead column="priority" label="Priority" sort={sort} onSort={onSort} />
            <SortHead column="status" label="Status" sort={sort} onSort={onSort} />
            {showRequester && <th>Raised by</th>}
            {showAssignee && <th>Assigned to</th>}
            <SortHead column="created" label="Created" sort={sort} onSort={onSort} />
            <th>Duration</th>
            {onReopen && <th>Closed</th>}
            {onReopen && <th>Action</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((t) => (
            <tr key={t.id}>
              <td>
                <Link to={`/tickets/${t.id}`}>
                  <b>{t.code}</b>
                </Link>
              </td>
              <td>
                <Link to={`/tickets/${t.id}`}>{t.title}</Link>
              </td>
              <td>{catLabel(t.category)}</td>
              <td>
                <PriorityBadge priority={t.priority} />
              </td>
              <td>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                  <StatusBadge status={t.status} />
                  <OverdueBadge ticket={t} />
                </div>
              </td>
              {showRequester && (
                <td>
                  {t.raised_by_name}
                  <div className="muted small">{t.department}</div>
                </td>
              )}
              {showAssignee && <td>{t.assigned_to ? t.assigned_to.name : <span className="muted">Unassigned</span>}</td>}
              <td className="small">{fmtDateTime(t.created_at)}</td>
              <td className="small">{ticketDuration(t)}</td>
              {onReopen && (
                <td className="small">{t.closed_at ? fmtDateTime(t.closed_at) : '—'}</td>
              )}
              {onReopen && (() => {
                if (t.status !== 'Closed') {
                  return (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span className="chip" style={{ background: 'var(--success-tint, #f0fdf4)', color: 'var(--success, #16a34a)', border: '1px solid var(--success-border, #bbf7d0)', fontWeight: 500 }}>
                        In Progress
                      </span>
                    </td>
                  );
                }
                const withinWindow = !reopenWindow || !t.closed_at || (new Date() <= new Date(new Date(t.closed_at).getTime() + reopenWindow * 86400000));
                return (
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {withinWindow ? (
                      <button
                        type="button"
                        className="secondary sm"
                        style={{ color: 'var(--primary)', borderColor: 'var(--primary)', fontWeight: 600 }}
                        onClick={() => onReopen(t)}
                      >
                        ↩ Re-Open
                      </button>
                    ) : (
                      <span className="chip muted small" title={`Reopen window (${reopenWindow} days) has expired`}>Expired</span>
                    )}
                  </td>
                );
              })()}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StatCards({ counters, onPick }) {
  if (!counters) return null;
  // 'Total' picks the empty status - i.e. "show every ticket, no status filter" - same destination as
  // the list page's own "All" option, so it's just as clickable as Open/In Progress/Closed rather than
  // being the one dead card in the row.
  const cards = [
    ['Open', counters.open, 'open', 'Open', '🔴'],
    ['In Progress', counters.in_progress, 'prog', 'In Progress', '🟠'],
    ['Closed', counters.closed, 'closed', 'Closed', '✅'],
    ['Total', counters.total, '', '', '🎫'],
  ];
  return (
    <div className="grid4" style={{ marginBottom: 18 }}>
      {cards.map(([label, n, cls, value, icon]) => (
        <div
          key={label}
          className={`stat ${cls} ${onPick ? 'click' : ''}`}
          onClick={() => onPick && onPick(value)}
          role={onPick ? 'button' : undefined}
          tabIndex={onPick ? 0 : undefined}
          aria-label={onPick ? `Filter tickets: ${label} — ${n} tickets` : undefined}
          onKeyDown={(e) => { if (onPick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onPick(value); } }}
        >
          <span className="stat-icon" aria-hidden="true">{icon}</span>
          <b>{n}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}
