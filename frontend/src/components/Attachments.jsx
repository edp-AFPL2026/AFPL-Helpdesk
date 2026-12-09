import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { ErrorBox, fmtDateTime } from './ui.jsx';

const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * PDF / image files that support or admin attach to explain why a problem happens.
 * Everyone who can see the ticket can open them; only support (assigned) and admin can add them.
 * Files need the login token, so they are fetched as a blob and then opened in a new tab.
 */
const MAX_FILES_PER_SEND = 10;

export default function Attachments({ ticket, canAdd, canView, user, onChanged }) {
  const [files, setFiles] = useState([]); // File[]
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  const base = `/api/tickets/${ticket.id}/attachments`;

  if (!canAdd && !canView && ticket.attachments.length === 0) return null;

  const open = async (a) => {
    setError('');
    try {
      const blob = await api(`${base}/${a.id}`, { blob: true });
      const url = URL.createObjectURL(blob);
      if (!window.open(url, '_blank')) {
        const el = document.createElement('a');
        el.href = url;
        el.download = a.filename;
        el.click();
      }
    } catch (e) {
      setError(e.message);
    }
  };

  const pickFiles = (e) => {
    const picked = Array.from(e.target.files || []);
    if (picked.length > MAX_FILES_PER_SEND) {
      setError(`Up to ${MAX_FILES_PER_SEND} files can be sent at once - the first ${MAX_FILES_PER_SEND} were kept.`);
    } else {
      setError('');
    }
    setFiles(picked.slice(0, MAX_FILES_PER_SEND));
  };

  const upload = async (e) => {
    e.preventDefault();
    if (files.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      files.forEach((f) => form.append('files', f));
      if (note.trim()) form.append('note', note.trim());
      await api(base, { method: 'POST', form });
      setFiles([]);
      setNote('');
      if (input.current) input.current.value = '';
      await onChanged(files.length === 1 ? 'File sent. The requester has been emailed.' : `${files.length} files sent. The requester has been emailed.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a) => {
    if (!window.confirm(`Remove "${a.filename}" from this ticket?`)) return;
    setError('');
    try {
      await api(`${base}/${a.id}`, { method: 'DELETE' });
      await onChanged('File removed');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="card">
      <h2>Files ({ticket.attachments.length})</h2>
      <div className="muted small" style={{ marginBottom: 8 }}>
        Pictures and PDFs sent with the request by email, or by support to explain why the problem happens.
      </div>
      <ErrorBox error={error} />
      {ticket.attachments.map((a) => (
        <div className="comment" key={a.id}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
            <div>
              <b>{a.content_type === 'application/pdf' ? '📄' : '🖼️'} {a.filename}</b>{' '}
              <span className="muted small">
                {sizeText(a.size)} · {a.uploaded_by_name} · {fmtDateTime(a.created_at)}
              </span>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <button type="button" className="secondary sm" onClick={() => open(a)}>
                Open
              </button>
              {canAdd && (user.role === 'admin' || a.uploaded_by_id === user.id) && (
                <button type="button" className="secondary sm" onClick={() => remove(a)}>
                  Remove
                </button>
              )}
            </div>
          </div>
          {a.content_type.startsWith('image/') && <Thumb url={`${base}/${a.id}`} alt={a.filename} onOpen={() => open(a)} />}
          {a.note && <p>{a.note}</p>}
        </div>
      ))}
      {canAdd && (
        <form onSubmit={upload} style={{ marginTop: 12 }}>
          <input
            ref={input}
            type="file"
            multiple
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={pickFiles}
          />
          {files.length > 0 && (
            <ul className="muted small" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              {files.map((f, i) => (
                <li key={i}>
                  {f.name} <span>({sizeText(f.size)})</span>
                </li>
              ))}
            </ul>
          )}
          <textarea
            style={{ minHeight: 56, marginTop: 8 }}
            placeholder="Short note for the requester (optional)…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
          />
          <button style={{ marginTop: 8 }} disabled={busy || files.length === 0}>
            {busy ? 'Sending…' : files.length > 1 ? `Send ${files.length} files` : 'Send file'}
          </button>
          <span className="muted small" style={{ marginLeft: 10 }}>
            PDF, JPG, PNG or WebP · up to 10 MB each · up to {MAX_FILES_PER_SEND} at once
          </span>
        </form>
      )}
    </div>
  );
}

/** A small preview of an image file (loaded with the login token, like the Open button). */
function Thumb({ url, alt, onOpen }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let made = null;
    let stop = false;
    api(url, { blob: true })
      .then((blob) => {
        if (stop) return;
        made = URL.createObjectURL(blob);
        setSrc(made);
      })
      .catch(() => {});
    return () => {
      stop = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url]);
  if (!src) return null;
  return (
    <button type="button" className="thumb-btn" onClick={onOpen} title="Open full size">
      <img src={src} alt={alt} />
    </button>
  );
}
