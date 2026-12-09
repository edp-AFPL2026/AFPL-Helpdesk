import { useSearchParams } from 'react-router-dom';
import { parseDate } from '../components/ui.jsx';
import LogTable from '../components/LogTable.jsx';

const TABS = [
  ['audit', 'Audit log'],
  ['service', 'Service log'],
];

function auditTone(action) {
  if (/failed|deactivated|deleted|ended|declined/.test(action)) return /deleted|failed|deactivated/.test(action) ? 'bad' : 'warn';
  if (/login|created|consent|requested|changed|reset/.test(action)) return /login$/.test(action) ? 'good' : '';
  return '';
}
const levelTone = (level) => (level === 'error' ? 'bad' : level === 'warn' ? 'warn' : 'good');

export default function AdminLogs() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'audit';
  const setTab = (k) => setParams(k === 'audit' ? {} : { tab: k });

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Logs</h1>
          <span className="muted">
            {tab === 'audit'
              ? 'Who signed in, changed accounts or settings, and opened remote sessions. Every deletion is itself recorded.'
              : 'What the backend itself did in the background: mail read from your mailboxes, accounts auto-approved, old records cleaned up. Routine runs that did nothing are not logged.'}
          </span>
        </div>
      </div>

      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'audit' ? (
        <LogTable
          key="audit"
          endpoint="/api/admin/audit"
          deleteEndpoint="/api/admin/audit/delete"
          searchPlaceholder="Search name, action, detail or IP"
          deleteNote="The deletion itself is recorded in the log."
          filters={[{ param: 'action', allLabel: 'All actions', optionsKey: 'actions' }]}
          columns={[
            { key: 'at', label: 'Date & time', render: (r) => parseDate(r.at).toLocaleString() },
            { key: 'actor', label: 'Who', render: (r) => r.actor || '-' },
            { key: 'action', label: 'Action', render: (r) => <span className={`pill ${auditTone(r.action)}`}>{r.action}</span> },
            { key: 'detail', label: 'Detail', className: 'wrap', render: (r) => r.detail || '-' },
            { key: 'ip', label: 'IP address', className: 'mono', render: (r) => r.ip || '-' },
          ]}
        />
      ) : (
        <LogTable
          key="service"
          endpoint="/api/admin/service-log"
          deleteEndpoint="/api/admin/service-log/delete"
          searchPlaceholder="Search source, message or detail"
          deleteNote="The deletion is recorded in the Audit log, since deleting is a person's action."
          filters={[
            { param: 'source', allLabel: 'All sources', optionsKey: 'sources' },
            { param: 'level', allLabel: 'All levels', options: ['info', 'warn', 'error'] },
          ]}
          columns={[
            { key: 'at', label: 'Date & time', render: (r) => parseDate(r.at).toLocaleString() },
            { key: 'level', label: 'Level', render: (r) => <span className={`pill ${levelTone(r.level)}`}>{r.level}</span> },
            { key: 'source', label: 'Source', render: (r) => r.source },
            { key: 'message', label: 'Message', className: 'wrap', render: (r) => r.message || '-' },
            { key: 'detail', label: 'Detail', className: 'wrap', render: (r) => r.detail || '-' },
          ]}
        />
      )}
    </div>
  );
}
