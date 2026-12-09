import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, copyText, ErrorBox, fmtDateTime, parseDate, useFetch, useSettings } from './ui.jsx';

// UltraViewer / AnyDesk are no longer offered; their names stay only so old sessions still read correctly
const TOOL_NAMES = { rustdesk: 'RustDesk', quickassist: 'Quick Assist', ultraviewer: 'UltraViewer', anydesk: 'AnyDesk' };
const TOOLS = ['rustdesk', 'quickassist'];
const VISIBLE = 5; // sessions shown before the list scrolls
// the 'ended by the other side' notes are only useful for a short while
const recent = (when) => Boolean(when) && Date.now() - parseDate(when).getTime() < 15 * 60 * 1000;

// RustDesk can be started from a link in the browser and connects by itself
const rustdeskLink = (id, pwd) => {
  const clean = String(id || '').replace(/\s+/g, '');
  if (!clean) return null;
  return `rustdesk://connection/new/${encodeURIComponent(clean)}${pwd ? `?password=${encodeURIComponent(pwd)}` : ''}`;
};

// Quick Assist (built into Windows 10/11) opens from this link. It cannot be handed the code, so the code is put on the
// clipboard first: the person only presses Ctrl+V in Quick Assist.
const QUICK_ASSIST_LINK = 'ms-quick-assist://';
// Each launch opens ANOTHER Quick Assist window, so it is opened only once per session (remembered in this tab)
const qaKey = (id) => `qa-opened-${id}`;
const qaOpened = (id) => {
  try {
    return Boolean(sessionStorage.getItem(qaKey(id)));
  } catch {
    return false;
  }
};
async function openQuickAssist(code, sessionId) {
  const copied = code ? await copyText(code) : false; // before Quick Assist takes the focus away from the browser
  window.location.href = QUICK_ASSIST_LINK;
  try {
    sessionStorage.setItem(qaKey(sessionId), '1');
  } catch {
    /* storage blocked */
  }
  return copied;
}

function CopyButton({ text, label }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    if (await copyText(text)) {
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } else {
      window.prompt('Copy this:', text);
    }
  };
  return (
    <button type="button" className="secondary sm" onClick={copy}>
      {done ? 'Copied' : label}
    </button>
  );
}

// A pop-up from Windows itself, so support sees it even while the RustDesk window covers the browser
function desktopAlert(title, body) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body });
  } catch {
    /* not supported: the page banner still shows */
  }
}

/**
 * Remote assistance with RustDesk or Microsoft Quick Assist.
 * The user must consent to EVERY session; connection details only reach support after consent.
 */
export default function RemotePanel({ ticket, user }) {
  const [showPw, setShowPw] = useState(false);
  const { setUser } = useAuth();
  const { settings } = useSettings();
  const isOwner = ticket.raised_by.id === user.id;
  const isHelper =
    user.role === 'admin' ||
    ((user.role === 'support' || (user.role === 'hod' && user.is_support)) && ticket.assigned_to?.id === user.id);
  const sessions = useFetch(() => api(`/api/tickets/${ticket.id}/remote`), [ticket.id, ticket.status]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const list = sessions.data || [];
  const active = list.find((s) => s.status === 'requested' || s.status === 'consented');

  // keep both sides up to date: every 4 s while a session is open, at once when the person comes back to this tab
  const waiting = Boolean(active);
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) sessions.reload();
    }, waiting ? 4000 : 60000);
    const back = () => {
      if (!document.hidden) sessions.reload();
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [sessions.reload, waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  // while a session is open, check even when the tab is hidden, so an "ended" can raise a Windows pop-up
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(() => {
      if (document.hidden) sessions.reload();
    }, 10000);
    return () => clearInterval(t);
  }, [sessions.reload, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  // the other side ended the session: say so loudly
  const seen = useRef({});
  useEffect(() => {
    for (const s of list) {
      const before = seen.current[s.id];
      if (before && before !== 'ended' && s.status === 'ended' && s.ended_by_name && s.ended_by_name !== user.name) {
        desktopAlert(
          `${s.ended_by_name} ended the remote session`,
          isHelper ? `Disconnect from ${TOOL_NAMES[s.tool] || 'the remote tool'} now (ticket ${ticket.code}).` : 'Nothing more to do.'
        );
      }
      seen.current[s.id] = s.status;
    }
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  // As soon as the user allows a RustDesk session, open RustDesk on the support PC and connect (once per session)
  const ready = list.find((x) => x.status === 'consented' && x.tool === 'rustdesk' && x.remote_id);
  useEffect(() => {
    if (!isHelper || !ready) return;
    const link = rustdeskLink(ready.remote_id, ready.one_time_password);
    if (!link) return;
    try {
      if (sessionStorage.getItem(`remote-launched-${ready.id}`)) return;
      sessionStorage.setItem(`remote-launched-${ready.id}`, '1');
    } catch {
      /* storage blocked: the Reconnect button still works */
    }
    window.location.href = link;
  }, [isHelper, ready && ready.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // show exactly VISIBLE sessions, whatever their height; the rest scroll inside the card
  const boxRef = useRef(null);
  const [maxH, setMaxH] = useState(null);
  useLayoutEffect(() => {
    const measure = () => {
      const box = boxRef.current;
      if (!box || box.children.length <= VISIBLE) {
        setMaxH(null);
        return;
      }
      const last = box.children[VISIBLE - 1];
      const h = last.offsetTop + last.offsetHeight - box.children[0].offsetTop + 2;
      setMaxH((old) => (old === h ? old : h));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  });

  const canStart = isHelper && !isOwner && !active && ticket.status !== 'Closed';
  const tool = TOOLS.includes(settings?.remote_tool) ? settings.remote_tool : 'rustdesk'; // the one tool the admin chose

  const act = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await sessions.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const start = (tool) => {
    try {
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    } catch {
      /* ignore */
    }
    if (tool === 'quickassist') window.location.href = QUICK_ASSIST_LINK; // support makes the code in Quick Assist right away
    act(() => api(`/api/tickets/${ticket.id}/remote`, { method: 'POST', json: { tool } }));
  };
  const end = (s) => act(() => api(`/api/remote/${s.id}/end`, { method: 'PATCH' }));

  if (!isOwner && !isHelper) return null;
  if (!canStart && list.length === 0 && !active) return null;
  const newest = list[list.length - 1];

  return (
    <div className="card">
      <div className="row spread">
        <h2>Remote assistance</h2>
        {canStart && (
          <button disabled={busy || !settings} onClick={() => start(tool)}>
            Start with {TOOL_NAMES[tool]}
          </button>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        Support connects to the user's computer with {TOOL_NAMES[tool]}. The user must give consent every time.
      </p>
      <ErrorBox error={error} />

      {list.length === 0 && <div className="muted small">No remote sessions yet.</div>}
      {list.length > VISIBLE && (
        <div className="muted small" style={{ marginBottom: 6 }}>
          {list.length} sessions. Newest first; scroll for older ones.
        </div>
      )}

      <div ref={boxRef} className={list.length > VISIBLE ? 'session-list scroll' : 'session-list'} style={maxH ? { maxHeight: maxH } : undefined}>
        {[...list].reverse().map((s) => (
          <div key={s.id} className="session">
            <div className="row spread">
              <div>
                <b>{s.support_name}</b> → {s.end_user_name} <span className="muted small">via {TOOL_NAMES[s.tool] || s.tool}</span>
              </div>
              <Badge kind={`rs-${s.status}`}>{s.status}</Badge>
            </div>
            <div className="muted small">
              Requested {fmtDateTime(s.requested_at)}
              {s.consent_at && ` · consent ${fmtDateTime(s.consent_at)}`}
              {s.ended_at && ` · ended ${fmtDateTime(s.ended_at)}`}
              {s.ended_by_name && ` by ${s.ended_by_name}`}
            </div>

            {/* the other side ended it: tell this side what is left to do */}
            {s === newest && s.status === 'ended' && s.ended_by_name && s.ended_by_name !== user.name && recent(s.ended_at) && (
              <div className={`alert ${isHelper ? 'error' : 'info'}`} style={{ marginTop: 8 }}>
                {isHelper
                  ? `${s.ended_by_name} ended this session. Disconnect now: close the ${TOOL_NAMES[s.tool] || 'remote'} window on this PC.`
                  : `${s.ended_by_name} ended this session. Nothing more to do.`}
              </div>
            )}
            {s === newest && s.status === 'ended' && isOwner && s.ended_by_name === user.name && s.tool === 'rustdesk' && recent(s.ended_at) && (
              <div className="alert info" style={{ marginTop: 8 }}>
                Session ended and support has been told. If RustDesk still shows a connection, click <b>Disconnect</b> in the small
                RustDesk window on your screen.
              </div>
            )}

            {s.status === 'requested' && isOwner && (
              s.tool === 'quickassist' ? (
                !s.share_code ? (
                  <div className="connbox">
                    <span className="lg-spin dark" aria-hidden="true" /> <b>{s.support_name}</b> is preparing a <b>Quick Assist</b> session for you.
                    <div className="muted small" style={{ marginTop: 4 }}>
                      Nothing to do yet — in a few seconds an <b>Allow</b> button appears here. One click then opens Quick Assist with the code
                      already copied.
                    </div>
                  </div>
                ) : (
                  <div className="connbox">
                    <b>{s.support_name}</b> wants to help you with <b>Quick Assist</b> (built into Windows). Only allow this if you expect it.
                    <div className="row" style={{ marginTop: 10 }}>
                      <button
                        className="ok sm"
                        disabled={busy}
                        onClick={async () => {
                          await openQuickAssist(s.share_code, s.id);
                          act(() => api(`/api/remote/${s.id}/consent`, { method: 'PATCH', json: {} }));
                        }}
                      >
                        Allow and open Quick Assist
                      </button>
                      <button className="danger sm" disabled={busy} onClick={() => act(() => api(`/api/remote/${s.id}/decline`, { method: 'PATCH' }))}>
                        Decline
                      </button>
                    </div>
                    <div className="muted small" style={{ marginTop: 8 }}>
                      Then, in Quick Assist: click in the code box, press <b>Ctrl + V</b>, <b>Submit</b>, and <b>Allow</b>. When asked to let
                      support take control, click <b>Allow</b> again.
                    </div>
                  </div>
                )
              ) : (
                <ConsentForm
                  session={s}
                  user={user}
                  busy={busy}
                  onConsent={(body) =>
                    act(async () => {
                      await api(`/api/remote/${s.id}/consent`, { method: 'PATCH', json: body });
                      if (body.save_to_profile) setUser(await api('/api/auth/me')); // the form now knows the saved password
                    })
                  }
                  onDecline={() => act(() => api(`/api/remote/${s.id}/decline`, { method: 'PATCH' }))}
                />
              )
            )}

            {/* Quick Assist, support side: make a code in Quick Assist and type it here */}
            {s.tool === 'quickassist' && isHelper && (s.status === 'requested' || s.status === 'consented') && (
              <QuickAssistCode session={s} busy={busy} onSave={(code) => act(() => api(`/api/remote/${s.id}/code`, { method: 'PATCH', json: { code } }))} />
            )}

            {s.status === 'requested' && isHelper && (
              <div className="row" style={{ marginTop: 8 }}>
                <span className="muted small">
                  Waiting for the user to click Allow.
                  {s.tool === 'rustdesk' && ' RustDesk then opens and connects by itself.'}
                </span>
                <button className="secondary sm" disabled={busy} onClick={() => end(s)}>
                  Cancel request
                </button>
              </div>
            )}

            {s.status === 'consented' && (
              <div style={{ marginTop: 8 }}>
                {isHelper && s.tool === 'rustdesk' && s.remote_id && (
                  <div className="connbox">
                    <b>RustDesk</b> was opened on this PC for ID <b className="mono">{s.remote_id}</b>.
                    <span className="muted small"> The portal cannot see inside RustDesk, so if it did not connect, use Reconnect.</span>
                    <br />
                    Details
                    {s.one_time_password && (
                      <>
                        {' '}
                        and password <b className="mono">{showPw ? s.one_time_password : '••••••••'}</b>{' '}
                        <button type="button" className="btn sm ghost" onClick={() => setShowPw(!showPw)}>
                          {showPw ? 'Hide' : 'Show'}
                        </button>
                      </>
                    )}
                    <div className="row" style={{ marginTop: 8, gap: 8 }}>
                      {rustdeskLink(s.remote_id, s.one_time_password) && (
                        <a className="btn sm" href={rustdeskLink(s.remote_id, s.one_time_password)}>
                          Reconnect
                        </a>
                      )}
                      <CopyButton text={String(s.remote_id).replace(/\s+/g, '')} label="Copy ID" />
                      {s.one_time_password && <CopyButton text={s.one_time_password} label="Copy password" />}
                    </div>
                  </div>
                )}
                {isOwner && s.tool === 'quickassist' && <QuickAssistUserSteps session={s} />}
                {isOwner && s.tool !== 'quickassist' && <div className="alert info">You allowed this session. You can end it at any time.</div>}
                <button className="danger sm" style={{ marginTop: 8 }} disabled={busy} onClick={() => end(s)}>
                  End session
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function QuickAssistCode({ session, busy, onSave }) {
  const [code, setCode] = useState('');
  const clean = code.replace(/\s+/g, '').toUpperCase();
  return (
    <div className="connbox">
      <b>Quick Assist</b> opened on this PC: choose <b>Help someone</b> (sign in if asked) and type the security code it shows here.
      {!session.share_code && <b> The user is asked only after you send the code.</b>} When they click Allow, Quick Assist opens on their PC with
      the code ready to paste.{' '}
      <a href={QUICK_ASSIST_LINK} className="small">
        Open Quick Assist again
      </a>
      {session.share_code && (
        <div style={{ marginTop: 6 }}>
          Code sent to the user: <b className="mono">{session.share_code}</b>
        </div>
      )}
      <div className="row" style={{ marginTop: 8, gap: 8 }}>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder={session.share_code ? 'New code (it expires after 10 minutes)' : 'Security code, e.g. AB12CD'}
          maxLength={16}
          style={{ maxWidth: 260 }}
        />
        <button
          className="sm"
          disabled={busy || !/^[A-Z0-9]{4,12}$/.test(clean)}
          onClick={async () => {
            await onSave(clean);
            setCode('');
          }}
        >
          {session.share_code ? 'Update code' : 'Send code'}
        </button>
      </div>
      <div className="qa-hint">
        <b>To control the PC:</b> once the user's screen appears, click <b>Request control</b> in the Quick Assist toolbar at the top. The user
        clicks <b>Allow</b>. If you see a black or paused screen, an admin (UAC) prompt is open on their PC — ask them to click <b>Yes</b>.
      </div>
    </div>
  );
}

function QuickAssistUserSteps({ session }) {
  const [copied, setCopied] = useState(false);
  const [reopen, setReopen] = useState(false);
  const opened = qaOpened(session.id); // Quick Assist is already open: only copy, never open a second window
  if (!session.share_code) {
    return (
      <div className="alert info">
        You allowed this session. Waiting for {session.support_name} to send the Quick Assist code. It appears here by itself.
      </div>
    );
  }
  return (
    <div className="connbox">
      <div className="small">Your code from {session.support_name}:</div>
      <div className="row" style={{ gap: 10, margin: '6px 0' }}>
        <b className="mono" style={{ fontSize: '1.6rem', letterSpacing: 3 }}>{session.share_code}</b>
        {opened ? (
          <button type="button" className="sm" onClick={async () => setCopied(await copyText(session.share_code))}>
            {copied ? 'Copied' : 'Copy code'}
          </button>
        ) : (
          <button type="button" className="sm" onClick={async () => setCopied(await openQuickAssist(session.share_code, session.id))}>
            {copied ? 'Copied, Quick Assist opened' : 'Copy code and open Quick Assist'}
          </button>
        )}
      </div>
      <ol className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
        <li>
          In Quick Assist, click in <b>Security code from assistant</b>, press <b>Ctrl + V</b> and click <b>Submit</b>.
        </li>
        <li>
          Click <b>Allow</b> to share your screen. When {session.support_name} asks to <b>take control</b>, click <b>Allow</b> again so they can
          use the mouse and keyboard.
        </li>
      </ol>
      <div className="muted small" style={{ marginTop: 6 }}>
        {opened ? (
          <>
            Quick Assist is already open: switch to it (Alt + Tab).{' '}
            {reopen ? (
              <span>Reopened.</span>
            ) : (
              <a
                href={QUICK_ASSIST_LINK}
                onClick={() => {
                  setReopen(true);
                  copyText(session.share_code);
                }}
              >
                Closed it by mistake? Open again
              </a>
            )}
          </>
        ) : (
          <>
            If Quick Assist did not open, press <b>Ctrl + Windows + Q</b>. The first time, the browser asks to open Quick Assist:
            tick <b>Always allow</b> and click <b>Open</b>.
          </>
        )}
      </div>
    </div>
  );
}

function ConsentForm({ user, busy, onConsent, onDecline, session }) {
  const [remoteId, setRemoteId] = useState(user.remote_id || '');
  const [pwd, setPwd] = useState('');
  const [keep, setKeep] = useState(true);
  const saved = Boolean(user.has_remote_password) && !pwd;
  const name = TOOL_NAMES[session.tool] || 'remote tool';
  return (
    <div className="connbox">
      <b>{session.support_name}</b> asks to connect to your computer. Only allow this if you expect it.
      <div className="grid2" style={{ marginTop: 10 }}>
        <div>
          <label>Your {name} ID *</label>
          <input value={remoteId} onChange={(e) => setRemoteId(e.target.value)} placeholder="e.g. 123 456 789" />
        </div>
        <div>
          <label>{user.has_remote_password ? `${name} password (saved in your profile, nothing to type)` : `${name} password *`}</label>
          <input
            value={pwd}
            onChange={(e) => setPwd(e.target.value)}
            placeholder={user.has_remote_password ? 'Using the password saved in your profile' : 'The permanent password you set in RustDesk'}
          />
        </div>
      </div>
      <label className="row" style={{ marginTop: 10, gap: 6, fontWeight: 'normal' }}>
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} style={{ width: 'auto' }} />
        <span className="small">Remember this ID and password in my profile (stored encrypted), so I do not type them again</span>
      </label>
      <div className="row" style={{ marginTop: 10 }}>
        <button
          className="ok sm"
          disabled={busy || remoteId.trim().length < 3 || (!pwd.trim() && !user.has_remote_password)}
          onClick={() => onConsent({ remote_id: remoteId.trim(), one_time_password: pwd || null, use_saved_password: saved, save_to_profile: keep })}
        >
          Allow this session
        </button>
        <button className="danger sm" disabled={busy} onClick={onDecline}>
          Decline
        </button>
      </div>
    </div>
  );
}
