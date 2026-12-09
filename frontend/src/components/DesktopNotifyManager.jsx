import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';

const SEEN_KEY    = 'dn_seen_ids';
const NOTICE_KEY  = 'dn_seen_notices';
const BLOCK_HIDE  = 'dn_block_hidden';

const ss = {
  get(k) { try { return new Set((sessionStorage.getItem(k) || '').split(',').filter(Boolean).map(Number)); } catch { return new Set(); } },
  add(k, id) { try { const s = ss.get(k); s.add(id); sessionStorage.setItem(k, [...s].join(',')); } catch {} },
};

const SEV_ICON = { critical: '🚨', warning: '⚠️', info: 'ℹ️', success: '✅' };

/* ── Sound: two-tone chime via Web Audio (no asset file needed) ──── */
let audioCtx = null;
function playChime() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    [880, 1174.66].forEach((freq, i) => {
      const t = now + i * 0.14;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(t); osc.stop(t + 0.4);
    });
  } catch {}
}

/* ── Tab title flashing (works even when tab is in background) ───── */
let flashTimer = null;
let baseTitle = null;
function startTitleFlash(msg) {
  stopTitleFlash();
  baseTitle = document.title;
  let on = false;
  flashTimer = setInterval(() => {
    document.title = on ? baseTitle : msg;
    on = !on;
  }, 1100);
}
function stopTitleFlash() {
  if (flashTimer) { clearInterval(flashTimer); flashTimer = null; }
  if (baseTitle) { document.title = baseTitle; baseTitle = null; }
}

/* ── Clipboard that works on HTTP (execCommand fallback) ─────────── */
function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text); return true; }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

/* ── Web Push: delivers notifications while the browser is CLOSED ─────
   Needs HTTPS and a VAPID key pair configured on the backend. */
function urlB64ToUint8Array(base64) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function registerPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  if (!window.isSecureContext) return;            // Web Push is HTTPS-only
  if (Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;

    const { public_key: key, enabled } = await api('/api/push/vapid-key');
    if (!enabled || !key) return;                 // backend has no VAPID keys set

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(key),
      });
    }
    const j = sub.toJSON();
    await api('/api/push/subscribe', {
      method: 'POST',
      json: { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } },
    });
  } catch {
    // Push unavailable — the in-app poll, chime and title flash still cover it.
  }
}

function fireDesktop(title, body, link, navigate) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  try {
    const n = new Notification(title, {
      body: body || '', icon: '/favicon.png', badge: '/favicon.png',
      requireInteraction: true, tag: `hd-${Date.now()}`,
    });
    if (link) n.onclick = () => { window.focus(); navigate(link); n.close(); };
    return true;
  } catch { return false; }
}

/* ── Blocked-permission banner with fix instructions ─────────────── */
function BlockedBanner({ onClose }) {
  const [copied, setCopied] = useState(false);
  const settingsUrl = `chrome://settings/content/siteDetails?site=${encodeURIComponent(window.location.origin)}`;

  return (
    <div style={{
      position: 'fixed', bottom: 20, right: 20, zIndex: 9400, maxWidth: 400,
      background: '#fff', borderRadius: 16, overflow: 'hidden',
      boxShadow: '0 12px 44px rgba(0,0,0,0.26)', border: '1px solid #e5e7eb',
      animation: 'dnUp .3s ease',
    }}>
      <style>{`@keyframes dnUp{from{transform:translateY(16px);opacity:0}to{transform:translateY(0);opacity:1}}`}</style>

      <div style={{ background: 'linear-gradient(135deg,#b45309,#f59e0b)', color: '#fff', padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 22 }}>🔕</span>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 800, fontSize: 14 }}>Desktop notifications are blocked</div>
          <div style={{ fontSize: 11, opacity: 0.9 }}>Enable them in 3 quick steps</div>
        </div>
        <button onClick={onClose} style={{ background: 'rgba(255,255,255,.2)', border: 'none', color: '#fff', borderRadius: 7, width: 26, height: 26, cursor: 'pointer', fontSize: 14 }}>✕</button>
      </div>

      <div style={{ padding: '14px 18px' }}>
        {[
          <>Copy the settings link below and paste it into a <b>new Chrome tab</b></>,
          <>Find <b>Notifications</b> and change it to <b>Allow</b></>,
          <>Come back here and click <b>Recheck</b></>,
        ].map((t, i) => (
          <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 9 }}>
            <span style={{ width: 20, height: 20, borderRadius: '50%', background: '#f59e0b', color: '#fff', fontSize: 11, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1 }}>{i + 1}</span>
            <span style={{ fontSize: 12.5, color: '#374151', lineHeight: 1.5 }}>{t}</span>
          </div>
        ))}

        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 9, padding: '9px 11px', marginTop: 12, fontSize: 10.5, color: '#475569', wordBreak: 'break-all', fontFamily: 'monospace' }}>
          {settingsUrl}
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button
            onClick={() => { setCopied(copyText(settingsUrl)); setTimeout(() => setCopied(false), 2200); }}
            style={{ flex: 1, background: copied ? '#16a34a' : '#1e293b', color: '#fff', border: 'none', borderRadius: 9, padding: '10px', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>
            {copied ? '✓ Copied!' : 'Copy settings link'}
          </button>
          <button
            onClick={() => window.location.reload()}
            style={{ background: '#3b82f6', color: '#fff', border: 'none', borderRadius: 9, padding: '10px 16px', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>
            Recheck
          </button>
        </div>

        <div style={{ marginTop: 11, padding: '9px 11px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 9, fontSize: 11, color: '#1e40af', lineHeight: 1.5 }}>
          Meanwhile you'll still get a <b>sound alert</b> and a <b>flashing tab title</b> for every new update.
        </div>
      </div>
    </div>
  );
}

/* ── Ask-permission modal (button click = user gesture) ──────────── */
function AskPermModal({ onAllow, onSkip }) {
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 9500, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ background: '#fff', borderRadius: 20, maxWidth: 420, width: '100%', overflow: 'hidden', boxShadow: '0 24px 64px rgba(0,0,0,.35)', animation: 'dnPop .25s cubic-bezier(.34,1.56,.64,1)' }}>
        <style>{`@keyframes dnPop{from{transform:scale(.88);opacity:0}to{transform:scale(1);opacity:1}}`}</style>
        <div style={{ background: 'linear-gradient(135deg,#1e3a8a,#3b82f6)', padding: '26px 24px 20px', textAlign: 'center', color: '#fff' }}>
          <div style={{ fontSize: 44, marginBottom: 8 }}>🔔</div>
          <div style={{ fontWeight: 800, fontSize: 19 }}>Turn on desktop alerts</div>
          <div style={{ fontSize: 12.5, opacity: .85, marginTop: 5, lineHeight: 1.5 }}>Never miss a ticket update or system outage notice</div>
        </div>
        <div style={{ padding: '18px 24px 6px' }}>
          {[['🎫', 'New ticket assigned to you'], ['💬', 'Someone replies to your ticket'], ['⚠️', 'System alerts (SAP down, etc.)'], ['✅', 'Your ticket is resolved']].map(([ic, tx]) => (
            <div key={tx} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '7px 0', borderBottom: '1px solid #f1f5f9' }}>
              <span style={{ fontSize: 18, width: 24, textAlign: 'center' }}>{ic}</span>
              <span style={{ fontSize: 12.5, color: '#374151' }}>{tx}</span>
            </div>
          ))}
        </div>
        <div style={{ padding: '18px 24px 22px' }}>
          <button onClick={onAllow} style={{ width: '100%', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: 12, padding: '13px', fontWeight: 800, fontSize: 14.5, cursor: 'pointer', boxShadow: '0 4px 14px rgba(59,130,246,.4)' }}>
            Allow notifications
          </button>
          <button onClick={onSkip} style={{ width: '100%', background: 'none', color: '#9ca3af', border: 'none', padding: '9px', fontSize: 12.5, cursor: 'pointer', marginTop: 6 }}>
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── In-app toast stack (always works, no permission needed) ─────── */
function ToastStack({ toasts, onDismiss, onOpen }) {
  if (!toasts.length) return null;
  return (
    <div style={{ position: 'fixed', top: 18, right: 18, zIndex: 9600, display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 360 }}>
      <style>{`@keyframes dnSlide{from{transform:translateX(100%);opacity:0}to{transform:translateX(0);opacity:1}}`}</style>
      {toasts.map((t) => (
        <div key={t.key} onClick={() => onOpen(t)}
          style={{
            background: '#1e293b', color: '#f8fafc', borderRadius: 13, padding: '13px 15px',
            boxShadow: '0 10px 34px rgba(0,0,0,.34)', display: 'flex', gap: 11,
            cursor: t.link ? 'pointer' : 'default', animation: 'dnSlide .3s ease',
            borderLeft: '4px solid #3b82f6',
          }}>
          <span style={{ fontSize: 19, flexShrink: 0 }}>🔔</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 13, lineHeight: 1.35 }}>{t.title}</div>
            {t.message && <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 3, lineHeight: 1.45 }}>{t.message}</div>}
          </div>
          <button onClick={(e) => { e.stopPropagation(); onDismiss(t.key); }}
            style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 15, alignSelf: 'flex-start', lineHeight: 1 }}>✕</button>
        </div>
      ))}
    </div>
  );
}

/* ── Login-time system notice modal ──────────────────────────────── */
function NoticeModal({ notices, onClose }) {
  const [idx, setIdx] = useState(0);
  const n = notices[idx];
  if (!n) return null;
  const SEV = {
    warning:  { bg: '#fff7ed', border: '#f59e0b', text: '#92400e', btn: '#f59e0b' },
    critical: { bg: '#fff1f2', border: '#f43f5e', text: '#881337', btn: '#f43f5e' },
    info:     { bg: '#eff6ff', border: '#3b82f6', text: '#1e3a8a', btn: '#3b82f6' },
    success:  { bg: '#f0fdf4', border: '#22c55e', text: '#14532d', btn: '#22c55e' },
  };
  const s = SEV[n.severity] || SEV.warning;
  const isLast = idx === notices.length - 1;
  const next = () => { ss.add(NOTICE_KEY, n.id); if (isLast) onClose(); else setIdx(idx + 1); };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.55)', zIndex: 9300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ background: '#fff', borderRadius: 16, maxWidth: 520, width: '100%', boxShadow: '0 20px 60px rgba(0,0,0,.25)', overflow: 'hidden' }}>
        <div style={{ background: s.bg, borderBottom: `3px solid ${s.border}`, padding: '20px 24px 16px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 28 }}>{SEV_ICON[n.severity] || '⚠️'}</span>
          <div>
            <div style={{ fontWeight: 800, fontSize: 17, color: s.text }}>{n.title}</div>
            <div style={{ fontSize: 12, color: s.text, opacity: .7, marginTop: 2 }}>System Notice · Posted by {n.created_by_name || 'IT Support'}</div>
          </div>
        </div>
        <div style={{ padding: '18px 24px' }}>
          <p style={{ margin: '0 0 14px', lineHeight: 1.6, color: '#374151' }}>{n.message}</p>
          {(n.eta || n.end_date) && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
              {n.eta && <span style={{ fontSize: 13, background: s.bg, border: `1px solid ${s.border}`, borderRadius: 6, padding: '4px 12px', color: s.text, fontWeight: 600 }}>⏱ {n.eta}</span>}
              {n.end_date && <span style={{ fontSize: 13, background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 6, padding: '4px 12px', color: '#374151' }}>🗓 Until: {new Date(n.end_date).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            {notices.length > 1 && <span style={{ fontSize: 13, color: '#9ca3af' }}>{idx + 1} of {notices.length}</span>}
            <button onClick={next} style={{ marginLeft: 'auto', background: s.btn, color: '#fff', border: 'none', borderRadius: 8, padding: '10px 24px', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              {isLast ? 'Got it' : 'Next →'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Main manager ────────────────────────────────────────────────── */
export default function DesktopNotifyManager() {
  const navigate = useNavigate();
  const [perm, setPerm]             = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const [askOpen, setAskOpen]       = useState(false);
  const [blockedOpen, setBlocked]   = useState(false);
  const [noticeModal, setNotice]    = useState(null);
  const [toasts, setToasts]         = useState([]);
  const seeded                      = useRef(false);

  /* Track permission changes live — auto-detects when user fixes it in Chrome settings */
  useEffect(() => {
    let status;
    const sync = () => {
      if (!('Notification' in window)) return;
      setPerm(Notification.permission);
    };
    navigator.permissions?.query({ name: 'notifications' })
      .then((st) => { status = st; st.onchange = sync; })
      .catch(() => {});
    window.addEventListener('focus', sync);
    return () => { if (status) status.onchange = null; window.removeEventListener('focus', sync); };
  }, []);

  /* Once allowed, register the service worker so pushes arrive with the browser closed */
  useEffect(() => {
    if (perm === 'granted') registerPush();
  }, [perm]);

  /* Decide which prompt to show based on permission state */
  useEffect(() => {
    if (perm === 'granted' || perm === 'unsupported') { setAskOpen(false); setBlocked(false); return; }
    if (perm === 'default') {
      const t = setTimeout(() => setAskOpen(true), 1500);
      return () => clearTimeout(t);
    }
    if (perm === 'denied' && !sessionStorage.getItem(BLOCK_HIDE)) {
      const t = setTimeout(() => setBlocked(true), 2500);
      return () => clearTimeout(t);
    }
  }, [perm]);

  const handleAllow = async () => {
    setAskOpen(false);
    try {
      const res = await Notification.requestPermission();
      setPerm(res);
      if (res === 'granted') {
        new Notification('Notifications enabled ✓', {
          body: 'You will now get alerts for tickets, replies and system notices.',
          icon: '/favicon.png',
        });
      }
    } catch { setPerm('denied'); }
  };

  const hideBlocked = () => { setBlocked(false); try { sessionStorage.setItem(BLOCK_HIDE, '1'); } catch {} };

  /* Stop title flashing as soon as the user looks at the tab */
  useEffect(() => {
    const onFocus = () => stopTitleFlash();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) stopTitleFlash(); });
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  /* Fire every available alert channel for a new item */
  const alertUser = useCallback((n) => {
    fireDesktop(n.title, n.message, n.link, navigate);   // OS notification (if allowed)
    playChime();                                          // sound — always works
    if (document.hidden) startTitleFlash(`🔔 ${n.title}`); // flashing tab title
    const key = `${n.id}-${Date.now()}`;
    setToasts((t) => [...t, { ...n, key }].slice(-4));
    setTimeout(() => setToasts((t) => t.filter((x) => x.key !== key)), 9000);
  }, [navigate]);

  /* Login-time system notices */
  useEffect(() => {
    let alive = true;
    api('/api/notices/active').then((list) => {
      if (!alive) return;
      const unseen = (list || []).filter((n) => !ss.get(NOTICE_KEY).has(n.id));
      if (unseen.length) setNotice(unseen);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  /* Poll notifications every 30s (runs even when tab is hidden) */
  const poll = useCallback(() => {
    api('/api/notifications').then((data) => {
      const unread = (data?.items || []).filter((n) => !n.read);
      if (!seeded.current) {
        seeded.current = true;
        unread.forEach((n) => ss.add(SEEN_KEY, n.id)); // don't re-alert pre-existing items
        return;
      }
      const seen = ss.get(SEEN_KEY);
      unread.forEach((n) => {
        if (!seen.has(n.id)) { ss.add(SEEN_KEY, n.id); alertUser(n); }
      });
    }).catch(() => {});
  }, [alertUser]);

  useEffect(() => {
    poll();
    const t = setInterval(poll, 30000);
    return () => clearInterval(t);
  }, [poll]);

  const openToast = (t) => {
    setToasts((x) => x.filter((i) => i.key !== t.key));
    if (t.link) navigate(t.link);
  };

  return (
    <>
      <ToastStack toasts={toasts} onDismiss={(k) => setToasts((t) => t.filter((x) => x.key !== k))} onOpen={openToast} />
      {askOpen && <AskPermModal onAllow={handleAllow} onSkip={() => setAskOpen(false)} />}
      {blockedOpen && <BlockedBanner onClose={hideBlocked} />}
      {noticeModal && <NoticeModal notices={noticeModal} onClose={() => setNotice(null)} />}
    </>
  );
}
