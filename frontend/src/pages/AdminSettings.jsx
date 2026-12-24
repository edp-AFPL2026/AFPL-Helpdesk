import { useRef, useState } from 'react';
import { api } from '../api.js';
import { ErrorBox, Success, useSettings } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import defaultLogo from '../assets/logo.png';

function Switch({ on, onClick, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={`switch ${on ? 'on' : ''}`} onClick={onClick} disabled={disabled}>
      <span className="knob" />
      <span className="switch-label">{on ? 'ON' : 'OFF'}</span>
    </button>
  );
}

function Row({ title, children, control }) {
  return (
    <div className="setting-row">
      <div>
        <h3 style={{ margin: 0 }}>{title}</h3>
        <div className="muted small" style={{ maxWidth: 580, marginTop: 4 }}>{children}</div>
      </div>
      <div>{control}</div>
    </div>
  );
}

function LogoUpload({ currentUrl, onUploaded }) {
  const inputRef = useRef(null);
  const [preview, setPreview] = useState(null);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ ok: '', error: '' });

  const onPick = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    setFile(f);
    setPreview(URL.createObjectURL(f));
    setMsg({ ok: '', error: '' });
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setMsg({ ok: '', error: '' });
    try {
      const form = new FormData();
      form.append('file', file);
      const data = await api('/api/settings/logo', { method: 'POST', form });
      setMsg({ ok: 'Logo updated — it now appears everywhere in the portal.', error: '' });
      setFile(null);
      setPreview(null);
      window.dispatchEvent(new Event('settings-changed'));
      onUploaded?.(data.logo_url);
    } catch (e) {
      setMsg({ ok: '', error: e.message });
    } finally {
      setBusy(false);
    }
  };

  const displaySrc = preview || currentUrl || defaultLogo;

  return (
    <div>
      {msg.error && <ErrorBox error={msg.error} />}
      {msg.ok && <Success message={msg.ok} />}
      <div style={{ display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
        <div style={{
          width: 120, height: 80, border: '2px dashed var(--border)', borderRadius: 8,
          display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface)',
          overflow: 'hidden', flexShrink: 0,
        }}>
          <img
            src={displaySrc}
            alt="Company logo"
            onError={(e) => { e.target.onerror = null; e.target.src = defaultLogo; }}
            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
          />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" style={{ display: 'none' }} onChange={onPick} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="secondary sm" onClick={() => inputRef.current?.click()}>
              Choose image
            </button>
            {file && (
              <button type="button" className="sm" disabled={busy} onClick={upload}>
                {busy ? 'Uploading…' : 'Save logo'}
              </button>
            )}
          </div>
          <span className="muted small">PNG, JPEG, WebP or SVG · max 2 MB · recommended: square, min 128 × 128 px</span>
          {file && <span className="muted small" style={{ color: 'var(--primary)' }}>Selected: {file.name}</span>}
        </div>
      </div>
    </div>
  );
}

export default function AdminSettings() {
  const { settings, loaded, logoUrl } = useSettings();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ ok: '', error: '' });
  const [days, setDays] = useState('');
  const [reopenDays, setReopenDays] = useState('');
  const [currentLogoUrl, setCurrentLogoUrl] = useState(null);

  const save = async (patch, ok) => {
    setBusy(true);
    setMsg({ ok: '', error: '' });
    try {
      await api('/api/settings', { method: 'PUT', json: patch });
      window.dispatchEvent(new Event('settings-changed'));
      setMsg({ ok, error: '' });
    } catch (e) {
      setMsg({ ok: '', error: e.message });
    } finally {
      setBusy(false);
    }
  };
  const flip = (key, label) => () =>
    save({ [key]: !settings[key] }, `${label} is now ${!settings[key] ? 'ON' : 'OFF'}.`);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <span className="muted">Switches that change how the portal works. Changes are saved and applied immediately.</span>
        </div>
      </div>
      <ErrorBox error={msg.error} />
      <Success message={msg.ok} />

      <div className="card">
        <h2>Branding</h2>
        <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 16 }}>
          <div>
            <h3 style={{ margin: 0 }}>Company logo</h3>
            <div className="muted small" style={{ maxWidth: 580, marginTop: 4 }}>
              Shown in the sidebar, mobile header, login page, PDFs and email notifications. Upload a new image to replace it everywhere instantly.
            </div>
          </div>
          <LogoUpload
            currentUrl={currentLogoUrl ?? logoUrl}
            onUploaded={(url) => setCurrentLogoUrl(url)}
          />
        </div>
      </div>

      {loaded && (
        <>
          <div className="card">
            <h2>Tickets and support</h2>
            <Row
              title="Reopen ticket window"
              control={
                <form
                  className="row"
                  style={{ flexWrap: 'nowrap' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = Number(reopenDays === '' ? settings.reopen_window_days : reopenDays);
                    save({ reopen_window_days: v }, v === 0 ? 'Reopen window set — users can only reopen on the day the ticket was closed.' : `Reopen window set to the closing day plus ${v} more day${v === 1 ? '' : 's'}.`);
                  }}
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    min={0}
                    max={365}
                    style={{ width: 90 }}
                    value={reopenDays === '' ? settings.reopen_window_days : reopenDays}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === '' || /^\d+$/.test(v)) setReopenDays(v);
                    }}
                  />
                  <span className="muted small">days</span>
                  <button className="sm" disabled={busy}>Save</button>
                </form>
              }
            >
              How many extra days after the day a ticket is closed the requester can still reopen it. <b>0 = only the same day it was closed.</b> 1 = that day plus 1 more day, and so on. Once the window passes, only the admin can reopen.
            </Row>
            <Row
              title="Assign new tickets automatically"
              control={<Switch on={settings.auto_assign} disabled={busy} onClick={flip('auto_assign', 'Automatic assignment')} />}
            >
              <b>ON</b>: a new ticket goes to the least busy available support member of its category.
              <br />
              <b>OFF</b>: new tickets stay unassigned and you assign them yourself from All Tickets.
            </Row>
            <Row
              title="Remote assistance tool"
              control={
                <Select value={settings.remote_tool} disabled={busy} onChange={(e) => save({ remote_tool: e.target.value }, 'Remote assistance tool changed.')}>
                  <option value="rustdesk">RustDesk</option>
                  <option value="quickassist">Quick Assist</option>
                </Select>
              }
            >
              Everyone uses this tool for new sessions. RustDesk connects by itself with the user's saved ID and password. Quick Assist is built
              into Windows: support signs in, the user only types a code.
            </Row>
            <Row
              title="Enable remote assistance"
              control={<Switch on={settings.remote_assist} disabled={busy} onClick={flip('remote_assist', 'Remote assistance')} />}
            >
              <b>ON</b>: support members can start remote-help sessions with users. <b>OFF</b>: stops support members from starting sessions (for example during a security review).
            </Row>
          </div>

          <div className="card">
            <h2>Email</h2>
            <Row
              title="Send email notifications"
              control={<Switch on={settings.email_notifications} disabled={busy} onClick={flip('email_notifications', 'Email notifications')} />}
            >
              <b>OFF</b> stops every email the portal sends (assignments, closures, hall decisions, password resets). The bell notifications inside the portal keep working.
            </Row>
            <Row
              title="Create tickets from emails"
              control={<Switch on={settings.email_to_ticket} disabled={busy} onClick={flip('email_to_ticket', 'Email to ticket')} />}
            >
              <b>ON</b>: the portal reads the helpdesk mailbox every few minutes. Mail from staff who have an account becomes a ticket; everything unclear waits under <b>Email inbox</b> for you to review.
              Add the mailboxes under <b>Mailboxes</b>.
            </Row>
          </div>

          <div className="card">
            <h2>Hall booking</h2>
            <Row
              title="Booking approval"
              control={<Switch on={settings.hall_management} disabled={busy} onClick={flip('hall_management', 'Hall management')} />}
            >
              <b>OFF</b>: a booking is confirmed immediately, no approval needed (a time that is already booked is still refused).
              <br />
              <b>ON</b>: every booking waits under <b>Booking Requests</b> for the admin / hall managers to approve or reject.
            </Row>
            <Row
              title="Booking lead time"
              control={
                <form
                  className="row"
                  style={{ flexWrap: 'nowrap' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    save({ hall_max_days_ahead: Number(days || settings.hall_max_days_ahead) }, 'Booking window saved.');
                  }}
                >
                  <input type="number" min={1} max={730} style={{ width: 90 }} value={days === '' ? settings.hall_max_days_ahead : days} onChange={(e) => setDays(e.target.value)} />
                  <span className="muted small">days</span>
                  <button className="sm" disabled={busy}>Save</button>
                </form>
              }
            >
              People cannot book (or repeat a booking) further ahead than this. 1 to 730 days.
            </Row>
          </div>
        </>
      )}
    </div>
  );
}
