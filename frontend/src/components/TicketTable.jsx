import { Link } from 'react-router-dom';
import { PriorityBadge, StatusBadge, catLabel, fmtDateTime } from './ui.jsx';

export default function TicketTable({ items, showRequester = false, showAssignee = true }) {
  if (!items.length) return <div className="empty">No tickets found.</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Ticket</th>
            <th>Title</th>
            <th>Category</th>
            <th>Priority</th>
            <th>Status</th>
            {showRequester && <th>Raised by</th>}
            {showAssignee && <th>Assigned to</th>}
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {items.map((t) => (
            <tr key={t.id}>
              <td>
                <Link to={`/tickets/${t.id}`}>
                  <b>{t.code}</b>
                </Link>
                {t.is_archived && <span className="badge bk-cancelled" style={{ marginLeft: 6 }}>archived</span>}
              </td>
              <td>
                <Link to={`/tickets/${t.id}`}>{t.title}</Link>
              </td>
              <td>{catLabel(t.category)}</td>
              <td>
                <PriorityBadge priority={t.priority} />
              </td>
              <td>
                <StatusBadge status={t.status} />
              </td>
              {showRequester && (
                <td>
                  {t.raised_by_name}
                  <div className="muted small">{t.department}</div>
                </td>
              )}
              {showAssignee && <td>{t.assigned_to ? t.assigned_to.name : <span className="muted">Unassigned</span>}</td>}
              <td className="small">{fmtDateTime(t.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StatCards({ counters, onPick }) {
  if (!counters) return null;
  const cards = [
    ['Open', counters.open, 'open'],
    ['In Progress', counters.in_progress, 'prog'],
    ['Closed', counters.closed, 'closed'],
    ['Total', counters.total, ''],
  ];
  return (
    <div className="grid4" style={{ marginBottom: 18 }}>
      {cards.map(([label, n, cls]) => (
        <div
          key={label}
          className={`stat ${cls} ${onPick && label !== 'Total' ? 'click' : ''}`}
          onClick={() => onPick && label !== 'Total' && onPick(label)}
        >
          <b>{n}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}
