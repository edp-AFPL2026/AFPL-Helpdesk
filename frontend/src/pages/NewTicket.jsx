import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorBox, PRIORITIES, catLabel, useCategories } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import SolutionCards from '../components/SolutionCards.jsx';

const MAX_ATTACH_MB = 10;
const MAX_ATTACHMENTS = 10;
const ATTACH_TYPES = /^(image\/(jpeg|png|webp)|application\/pdf)$/;
const SAVED = 'af_pc_details';
// A space between the two values, not "|": a caret-escaped pipe (^|) only survives the clipboard when copied with
// the Copy button below. Typed or hand-selected (Ctrl+C) from the page, the caret is easy to drop, which leaves two
// REAL pipes in cmd and makes it try to run the computer name as its own command ('IT04' is not recognized ...).
// A plain space needs no escaping at all, so this works the same way no matter how it reaches the black window.
const FIND_CMD = 'echo %COMPUTERNAME% %USERNAME%|clip';

/** Phone / tablet = the two PC questions are optional. Anything else is treated as a PC. */
const isMobileDevice = () => {
  const ua = navigator.userAgent || '';
  return navigator.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua);
};
const loadSaved = () => {
  try {
    return JSON.parse(localStorage.getItem(SAVED) || '{}');
  } catch {
    return {};
  }
};

/**
 * navigator.clipboard.writeText only exists in a "secure context" (HTTPS, or localhost). A helpdesk reached over
 * plain HTTP on the office LAN is neither, so on many people's PCs `navigator.clipboard` is simply undefined and
 * the modern copy silently does nothing - no error, no "Copied", nothing on the clipboard. Fall back to the older
 * execCommand('copy') (via a hidden textarea), which works over plain HTTP too.
 */
async function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // falls through to the fallback below (e.g. permission denied)
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function NewTicket() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // "Report an issue" / "Request return or replacement" on My Assets land here with the asset's reference
  // already filled in, via ?title=&description= - a plain prefill, not a hidden link to the asset record.
  const [params] = useSearchParams();
  const [f, setF] = useState({
    title: params.get('title') || '', description: params.get('description') || '',
    category: '', priority: 'Medium',
  });
  const { names: categories, items: categoryItems } = useCategories();
  const category = f.category || categories[0] || '';
  const selectedCat = categoryItems.find((c) => c.name === category);
  const requiresApproval = selectedCat?.requires_approval || false;

  // Auto-calculate target date from category's default_resolution_days
  const resolutionDays = selectedCat ? (selectedCat.default_resolution_days || 0) : 0;
  let autoTargetDate = '';
  if (resolutionDays) {
    const td = new Date();
    td.setDate(td.getDate() + resolutionDays);
    autoTargetDate = td.toISOString().split('T')[0];
  }
  const mobile = isMobileDevice();
  const [pc, setPc] = useState(() => ({ computer_name: '', os_username: '', ...loadSaved() }));
  const [paste, setPaste] = useState('');
  const [copied, setCopied] = useState(false);
  const [attachments, setAttachments] = useState([]); // File[] - one combined field for images and PDFs
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // "raise this ticket for someone else" - support and admin only. who === 'own' | 'behalf'
  const canRaiseForOthers = user.role === 'support' || user.role === 'admin';
  const [who, setWho] = useState('own');
  const [raiseQuery, setRaiseQuery] = useState('');
  const [raiseHits, setRaiseHits] = useState([]);
  const [raiseFor, setRaiseFor] = useState(null); // {id, name, department} once chosen
  useEffect(() => {
    if (!canRaiseForOthers || who !== 'behalf' || raiseQuery.trim().length < 2) return setRaiseHits([]);
    const t = setTimeout(() => {
      api(`/api/tickets/lookup/users${qs({ q: raiseQuery.trim() })}`)
        .then(setRaiseHits)
        .catch(() => setRaiseHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [raiseQuery, who, canRaiseForOthers]);

  // "Have we solved this before?" - once there is enough text, quietly ask the server for already-solved
  // look-alikes (after a pause in typing, never on every keystroke) and show their solutions right here,
  // so the answer can reach the person before they even submit. Purely advisory: any failure just hides it.
  const [suggestions, setSuggestions] = useState([]);
  const [overrideSuggest, setOverrideSuggest] = useState(false);
  useEffect(() => {
    const title = f.title.trim();
    const description = f.description.trim();
    if (title.length < 3 || title.length + description.length < 6) return setSuggestions([]);
    let stale = false;
    const timer = setTimeout(() => {
      api('/api/tickets/suggest', { method: 'POST', json: { title, description, category } })
        .then((rows) => {
          if (stale) return;
          setSuggestions(rows);
          if (rows.length > 0) setOverrideSuggest(false); // fresh results reset the gate
        })
        .catch(() => !stale && setSuggestions([]));
    }, 700);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [f.title, f.description, category]);

  const pickAttachments = (e) => {
    const picked = Array.from(e.target.files || []);
    setError('');
    if (picked.length === 0) return;
    if (attachments.length + picked.length > MAX_ATTACHMENTS) {
      e.target.value = '';
      return setError(`Up to ${MAX_ATTACHMENTS} attachments can be added to a ticket`);
    }
    for (const p of picked) {
      if (!ATTACH_TYPES.test(p.type)) {
        e.target.value = '';
        return setError(`${p.name}: only JPEG, PNG, WebP or PDF files are allowed`);
      }
      if (p.size > MAX_ATTACH_MB * 1024 * 1024) {
        e.target.value = '';
        return setError(`${p.name}: must be smaller than ${MAX_ATTACH_MB} MB`);
      }
    }
    setAttachments([...attachments, ...picked]);
    e.target.value = '';
  };
  const removeAttachment = (i) => setAttachments(attachments.filter((_, idx) => idx !== i));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (who === 'behalf' && !raiseFor) return setError('Choose who this ticket is for, or switch back to "Raise for myself"');
    setBusy(true);
    try {
      const form = new FormData();
      Object.entries({ ...f, category, computer_name: pc.computer_name.trim(), os_username: pc.os_username.trim() }).forEach(([k, v]) => form.append(k, v));
      if (autoTargetDate) form.append('target_date', autoTargetDate);
      if (who === 'behalf' && raiseFor) form.append('raised_for_id', raiseFor.id);
      attachments.forEach((a) => form.append('attachments', a));
      const ticket = await api('/api/tickets', { method: 'POST', form });
      try {
        if (pc.computer_name || pc.os_username) localStorage.setItem(SAVED, JSON.stringify(pc)); // remembered for next time
      } catch { /* storage may be blocked */ }
      navigate(`/tickets/${ticket.id}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="nt-page">
      <div className="page-head">
        <div>
          <h1>Raise a Ticket</h1>
          <span className="muted">Describe the problem. It is routed automatically to the right support team.</span>
        </div>
      </div>
      <div className="nt-layout">
      <form className="card nt-form" onSubmit={submit}>
        <ErrorBox error={error} />
        {canRaiseForOthers && (
          <div className="field">
            <label>Who is this ticket for? *</label>
            <div className="radio-row" role="radiogroup" aria-label="Who is this ticket for">
              <label>
                <input
                  type="radio"
                  name="who"
                  checked={who === 'own'}
                  onChange={() => { setWho('own'); setRaiseFor(null); setRaiseQuery(''); }}
                />
                Myself
              </label>
              <label>
                <input type="radio" name="who" checked={who === 'behalf'} onChange={() => setWho('behalf')} />
                On behalf of someone else
              </label>
            </div>
            {who === 'behalf' && (
              <div style={{ marginTop: 8 }}>
                {raiseFor ? (
                  <div className="row">
                    <span className="chip">{raiseFor.name} · {raiseFor.department}</span>
                    <button type="button" className="secondary sm" onClick={() => { setRaiseFor(null); setRaiseQuery(''); }}>
                      Choose someone else
                    </button>
                  </div>
                ) : (
                  <>
                    <input
                      value={raiseQuery}
                      onChange={(e) => setRaiseQuery(e.target.value)}
                      placeholder="Search by name, username or department…"
                      autoFocus
                    />
                    {raiseQuery.trim().length >= 2 && (
                      <div className="card" style={{ marginTop: 6, padding: 8 }}>
                        {raiseHits.length === 0 ? (
                          <div className="muted small" style={{ padding: 4 }}>No match yet — keep typing.</div>
                        ) : (
                          raiseHits.map((h) => (
                            <div
                              key={h.id}
                              className="row"
                              style={{ justifyContent: 'space-between', padding: '4px 2px', cursor: 'pointer' }}
                              onClick={() => { setRaiseFor(h); setRaiseQuery(''); setRaiseHits([]); }}
                            >
                              <span>
                                <b>{h.name}</b> <span className="muted small">@{h.username} · {h.department}</span>
                              </span>
                              <button type="button" className="secondary sm">Select</button>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
        <div className="grid2">
          <div className="field">
            <label htmlFor="nt-raised-by">Raised by</label>
            <input id="nt-raised-by" value={who === 'behalf' && raiseFor ? raiseFor.name : user.name} disabled />
          </div>
          <div className="field">
            <label htmlFor="nt-dept">Department</label>
            <input id="nt-dept" value={who === 'behalf' && raiseFor ? raiseFor.department : user.department} disabled />
          </div>
        </div>
        <div className="field">
          <label htmlFor="nt-title">Title *</label>
          <input id="nt-title" value={f.title} onChange={set('title')} required minLength={3} maxLength={200} placeholder="Short summary of the problem" />
        </div>
        {/* ── Department group picker → then category ── */}
        {(() => {
          // Build dept → categories map from items
          const deptMap = {};
          for (const item of categoryItems) {
            const dept = item.department || 'Other';
            if (!deptMap[dept]) deptMap[dept] = [];
            deptMap[dept].push(item);
          }
          const depts = Object.keys(deptMap).sort();
          const selectedDept = category ? (categoryItems.find((c) => c.name === category)?.department || depts[0]) : '';
          const deptCats = selectedDept ? deptMap[selectedDept] || [] : [];

          const DEPT_ICON = { IT: '💻', HR: '🧑‍💼', Accounts: '📊', Finance: '💰', Admin: '🏢', Maintenance: '🔧', Security: '🔒' };

          return (
            <div className="field">
              <label>Category *</label>
              {/* Step 1 — department group cards */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                {depts.map((dept) => {
                  const active = selectedDept === dept;
                  return (
                    <button
                      key={dept}
                      type="button"
                      onClick={() => {
                        const first = deptMap[dept]?.[0]?.name || '';
                        setF((prev) => ({ ...prev, category: first }));
                      }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 7,
                        padding: '8px 16px', borderRadius: 20,
                        border: active ? '2px solid var(--primary, #3a609c)' : '1.5px solid var(--border, #d0d7e2)',
                        background: active ? 'rgba(58,96,156,.1)' : 'var(--card-bg, #fff)',
                        color: active ? 'var(--primary, #3a609c)' : 'var(--text)',
                        fontWeight: active ? 700 : 500,
                        fontSize: '.9rem', cursor: 'pointer', transition: 'all .15s',
                      }}
                    >
                      <span>{DEPT_ICON[dept] || '📋'}</span>
                      {dept}
                      <span style={{ fontSize: '.75rem', opacity: .6, marginLeft: 2 }}>({deptMap[dept].length})</span>
                    </button>
                  );
                })}
              </div>

              {/* Step 2 — categories within selected dept */}
              {selectedDept && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {deptCats.map((item) => {
                    const active = category === item.name;
                    return (
                      <button
                        key={item.name}
                        type="button"
                        onClick={() => setF((prev) => ({ ...prev, category: item.name }))}
                        style={{
                          padding: '7px 15px', borderRadius: 8, fontSize: '.88rem',
                          border: active ? '2px solid var(--primary, #3a609c)' : '1.5px solid var(--border, #d0d7e2)',
                          background: active ? 'var(--primary, #3a609c)' : 'var(--card-bg, #fff)',
                          color: active ? '#fff' : 'var(--text)',
                          fontWeight: active ? 700 : 400,
                          cursor: 'pointer', transition: 'all .15s',
                        }}
                      >
                        {item.name}
                        {item.requires_approval && (
                          <span title="Requires HOD approval" style={{ marginLeft: 5, fontSize: '.75rem', opacity: .8 }}>🔒</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
              {/* Hidden input keeps the value in form state */}
              <input type="hidden" value={category} required />
            </div>
          );
        })()}
        <div className="field" style={{ maxWidth: 220 }}>
          <label htmlFor="nt-priority">Priority *</label>
          <Select id="nt-priority" value={f.priority} onChange={set('priority')}>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </Select>
        </div>
        {requiresApproval && (
          <div style={{ padding: '10px 14px', borderRadius: 8, background: 'rgba(58,96,156,.07)', border: '1.5px solid var(--primary, #3a609c)', borderLeft: '4px solid var(--primary, #3a609c)', marginBottom: 4 }}>
            <b style={{ color: 'var(--primary, #3a609c)', fontSize: '.9rem' }}>HOD approval required</b>
            <div className="muted small" style={{ marginTop: 3 }}>
              This category requires your department head to approve the ticket before it is assigned to support. Your HOD will be notified immediately.
            </div>
          </div>
        )}
        {autoTargetDate && (
          <div style={{ padding: '8px 12px', borderRadius: 8, background: 'rgba(58,96,156,.06)', border: '1px solid rgba(58,96,156,.18)', fontSize: '.88rem', color: 'var(--primary,#3a609c)' }}>
            Target date auto-set to <b>{autoTargetDate}</b> ({resolutionDays} days from today)
          </div>
        )}
        <div className="field">
          <label htmlFor="nt-desc">Description *</label>
          <textarea id="nt-desc" value={f.description} onChange={set('description')} required minLength={3} maxLength={2000} placeholder="What happened? Any error message? Since when?" />
        </div>
        {suggestions.length > 0 && !overrideSuggest && (
          <div className="sol-panel" role="region" aria-label="Solutions to similar problems" style={{ border: '1.5px solid #b7e2c9', borderLeft: '4px solid var(--ok)' }}>
            <div className="sol-panel-head" style={{ marginBottom: 12 }}>
              <span className="sol-bulb" aria-hidden="true">💡</span>
              <div style={{ flex: 1 }}>
                <b style={{ fontSize: '1rem' }}>Similar issues already solved</b>
                <div className="muted small" style={{ marginTop: 2 }}>
                  We found {suggestions.length} resolved ticket{suggestions.length > 1 ? 's' : ''} that match your issue — the fix might be right here.
                </div>
              </div>
              <span className="chip" style={{ background: 'rgba(22,163,74,.12)', color: '#16603a', fontWeight: 700, fontSize: 12 }}>
                {suggestions.length} match{suggestions.length > 1 ? 'es' : ''}
              </span>
            </div>

            <SolutionCards matches={suggestions} tone="success" />

            <div style={{ marginTop: 14, padding: '12px 14px', background: 'rgba(22,163,74,.05)', borderRadius: 8, border: '1px dashed #b7e2c9' }}>
              <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8, color: '#1a4731' }}>
                Did this fix your problem?
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  style={{ background: 'var(--ok, #16a34a)', color: '#fff', border: 'none', borderRadius: 7, padding: '8px 18px', fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
                  onClick={() => navigate('/tickets')}
                >
                  ✓ Yes, that fixed it — no ticket needed
                </button>
                <button
                  type="button"
                  style={{ background: 'transparent', color: 'var(--danger, #c0392b)', border: '1.5px solid var(--danger, #c0392b)', borderRadius: 7, padding: '8px 18px', fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
                  onClick={() => setOverrideSuggest(true)}
                >
                  ✗ No, still not solved — raise a ticket
                </button>
              </div>
            </div>
          </div>
        )}

        {suggestions.length > 0 && overrideSuggest && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: 'rgba(217,48,41,.05)', border: '1px solid rgba(217,48,41,.2)', borderRadius: 8, marginBottom: 2 }}>
            <span style={{ fontSize: '1.1rem' }}>💡</span>
            <span className="muted small" style={{ flex: 1 }}>
              Reviewed {suggestions.length} similar solved ticket{suggestions.length > 1 ? 's' : ''} — none helped. Your ticket will go to support.
            </span>
            <button type="button" className="secondary sm" onClick={() => setOverrideSuggest(false)} style={{ fontSize: 12 }}>
              Show again
            </button>
          </div>
        )}
        <div className="field">
          <label htmlFor="nt-files">Attachments (optional)</label>
          <input id="nt-files" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple onChange={pickAttachments} />
          <span className="muted small">
            JPEG / PNG / WebP / PDF, up to {MAX_ATTACH_MB} MB each, up to {MAX_ATTACHMENTS} files. The image is compressed automatically.
          </span>
          {attachments.length > 0 && (
            <ul style={{ marginTop: 8, paddingLeft: 18 }}>
              {attachments.map((a, i) => (
                <li key={i} className="small">
                  {a.name} <span className="muted">({(a.size / 1024 / 1024).toFixed(1)} MB)</span>{' '}
                  <button type="button" className="secondary sm" onClick={() => removeAttachment(i)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="pc-box">
          <div className="pc-head">
            <b>{mobile ? 'Your device' : 'Your computer'}</b>
            <span className="muted small"> · optional, but it helps support find and fix the problem faster</span>
          </div>
          <div className="grid2">
            <div className="field">
              <label htmlFor="nt-pcname">Computer name</label>
              <input id="nt-pcname" value={pc.computer_name} onChange={(e) => setPc({ ...pc, computer_name: e.target.value })} maxLength={100} placeholder="e.g. AF-PC-07" />
            </div>
            <div className="field">
              <label htmlFor="nt-pcuser">Windows username</label>
              <input id="nt-pcuser" value={pc.os_username} onChange={(e) => setPc({ ...pc, os_username: e.target.value })} maxLength={100} placeholder="e.g. ravi.patil" />
            </div>
          </div>
          <details className="pc-help">
            <summary>How do I find these?</summary>
            <ol>
              <li>
                Press <b>Win + R</b>, type <b>cmd</b> and press Enter.
              </li>
              <li>
                Copy this line, paste it into the black window and press Enter:
                <div className="row" style={{ margin: '4px 0' }}>
                  <code>{FIND_CMD}</code>
                  <button
                    type="button"
                    className="secondary sm"
                    onClick={async () => {
                      const ok = await copyToClipboard(FIND_CMD);
                      setCopied(ok ? 'yes' : 'no');
                      setTimeout(() => setCopied(false), 2000);
                    }}
                  >
                    {copied === 'yes' ? 'Copied' : copied === 'no' ? "Couldn't copy - select the line above" : 'Copy'}
                  </button>
                </div>
              </li>
              <li>Paste here (Ctrl + V). It fills both boxes:</li>
            </ol>
            <input
              value={paste}
              onChange={(e) => {
                const v = e.target.value;
                setPaste(v);
                const [n, u] = v.trim().split(/\s+/);
                if (n && u) setPc({ computer_name: n, os_username: u });
              }}
              placeholder="Paste the result here, e.g. AF-PC-07 ravi.patil"
            />
            <div className="muted small" style={{ marginTop: 6 }}>
              Or open Settings → System → About: "Device name" is your computer name.
            </div>
          </details>
          <div className="muted small">Your IP address is recorded automatically.</div>
        </div>
        <div className="nt-actions">
          {suggestions.length > 0 && !overrideSuggest ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
              <button
                type="button"
                disabled
                style={{ opacity: 0.45, cursor: 'not-allowed', pointerEvents: 'none' }}
                title="Review the suggestions above before raising a ticket"
              >
                Submit ticket
              </button>
              <span className="muted small" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ color: 'var(--ok, #16a34a)', fontWeight: 700 }}>↑</span>
                Check the suggestions above — tap <b style={{ margin: '0 3px' }}>"No, still not solved"</b> to unlock.
              </span>
            </div>
          ) : (
            <button disabled={busy}>{busy ? 'Submitting…' : 'Submit ticket'}</button>
          )}
        </div>
      </form>

      <aside className="nt-aside">
        <div className="card">
          <h2>Before you submit</h2>
          <ul className="nt-list">
            <li>Restart the program or the PC once — it fixes many problems.</li>
            <li>Write the exact error message, or add a screenshot.</li>
            <li>One problem per ticket, so each reaches the right person.</li>
          </ul>
        </div>
        <div className="card">
          <h2>What happens next</h2>
          <ol className="nt-steps">
            <li>
              <b>Routed</b>
              <span>It goes to a support member of the category you chose.</span>
            </li>
            <li>
              <b>You are kept informed</b>
              <span>Every update reaches you by email and in the bell.</span>
            </li>
            <li>
              <b>Track it</b>
              <span>Follow it and reply under My Tickets.</span>
            </li>
          </ol>
        </div>
      </aside>
      </div>
    </div>
  );
}
