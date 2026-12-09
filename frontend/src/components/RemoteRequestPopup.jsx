import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api.js';

const TOOL_NAMES = { rustdesk: 'RustDesk', quickassist: 'Quick Assist' };
const CHECK_EVERY = 8000; // ms, only while the tab is on screen
const LATER_KEY = 'remote-popup-later';

const laterIds = () => {
  try {
    return JSON.parse(sessionStorage.getItem(LATER_KEY) || '[]');
  } catch {
    return [];
  }
};

/**
 * On every page: when a support member asks to connect to this person's computer, a pop-up appears at once.
 * While the portal tab is in the background, the tab title blinks so the request is not missed.
 */
export default function RemoteRequestPopup() {
  const [pending, setPending] = useState([]);
  const [later, setLater] = useState(laterIds);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const title = useRef(document.title);

  useEffect(() => {
    let stop = false;
    const check = async () => {
      try {
        const rows = await api('/api/remote/pending');
        if (!stop) setPending(rows);
      } catch {
        /* signed out or offline: try again next time */
      }
    };
    check();
    const t = setInterval(() => {
      if (!document.hidden) check();
    }, CHECK_EVERY);
    const slow = setInterval(() => {
      if (document.hidden) check();
    }, 20000); // in the background a little slower, so the blinking title can still start
    const back = () => !document.hidden && check();
    document.addEventListener('visibilitychange', back);
    return () => {
      stop = true;
      clearInterval(t);
      clearInterval(slow);
      document.removeEventListener('visibilitychange', back);
    };
  }, []);

  const open = pending.filter((p) => !later.includes(p.id));
  const req = open[0];
  // already on that ticket: the ticket page itself shows the Allow / Decline box
  const onItsTicket = req && location.pathname === `/tickets/${req.ticket_id}`;

  // blink the tab title while a request waits and the tab is not being looked at
  useEffect(() => {
    if (!pending.length) {
      document.title = title.current;
      return undefined;
    }
    let on = false;
    const t = setInterval(() => {
      if (document.hidden) {
        on = !on;
        document.title = on ? `🔔 ${pending[0].support_name} wants to connect` : title.current;
      } else if (document.title !== title.current) {
        document.title = title.current;
      }
    }, 1200);
    return () => {
      clearInterval(t);
      document.title = title.current;
    };
  }, [pending]);

  if (!req || onItsTicket) return null;

  const remindLater = () => {
    const ids = [...later, req.id];
    setLater(ids);
    try {
      sessionStorage.setItem(LATER_KEY, JSON.stringify(ids));
    } catch {
      /* ignore */
    }
  };
  const decline = async () => {
    setBusy(true);
    try {
      await api(`/api/remote/${req.id}/decline`, { method: 'PATCH' });
      setPending((p) => p.filter((x) => x.id !== req.id));
    } catch {
      /* already handled elsewhere */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back remote-pop-back">
      <div className="modal remote-pop" role="alertdialog" aria-labelledby="remote-pop-title">
        <div className="remote-pop-icon" aria-hidden="true">🖥️</div>
        <h2 id="remote-pop-title" style={{ marginTop: 0 }}>Remote assistance request</h2>
        <p>
          <b>{req.support_name}</b> wants to connect to your computer with <b>{TOOL_NAMES[req.tool] || req.tool}</b> to help with ticket{' '}
          <b>{req.ticket_code}</b>
          {req.ticket_title ? `: ${req.ticket_title}` : ''}.
        </p>
        <p className="muted small">Only allow this if you expect it. Nothing happens until you click Allow on the ticket.</p>
        <div className="row" style={{ gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          <button className="ok" disabled={busy} onClick={() => navigate(`/tickets/${req.ticket_id}`)}>
            Open ticket to allow
          </button>
          <button className="danger" disabled={busy} onClick={decline}>
            Decline
          </button>
          <button className="secondary" disabled={busy} onClick={remindLater}>
            Later
          </button>
        </div>
        {open.length > 1 && <div className="muted small" style={{ marginTop: 10 }}>{open.length - 1} more request(s) waiting.</div>}
      </div>
    </div>
  );
}
