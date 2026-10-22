import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { CATEGORIES, ErrorBox, PRIORITIES, catLabel } from '../components/ui.jsx';

const MAX_MB = 5;

export default function NewTicket() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [f, setF] = useState({ title: '', description: '', category: 'Software', priority: 'Medium' });
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    if (!file) return setPreview('');
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pickFile = (e) => {
    const picked = e.target.files[0];
    setError('');
    if (!picked) return setFile(null);
    if (!/^image\/(jpeg|png|webp)$/.test(picked.type)) {
      e.target.value = '';
      return setError('Only JPEG, PNG or WebP images are allowed');
    }
    if (picked.size > MAX_MB * 1024 * 1024) {
      e.target.value = '';
      return setError(`Image must be smaller than ${MAX_MB} MB`);
    }
    setFile(picked);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const form = new FormData();
      Object.entries(f).forEach(([k, v]) => form.append(k, v));
      if (file) form.append('image', file); // optional
      const ticket = await api('/api/tickets', { method: 'POST', form });
      navigate(`/tickets/${ticket.id}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 720 }}>
      <div className="page-head">
        <div>
          <h1>Raise a Ticket</h1>
          <span className="muted">Describe the problem. It is routed automatically to the right support team.</span>
        </div>
      </div>
      <form className="card" onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="grid2">
          <div className="field">
            <label>Raised by</label>
            <input value={user.name} disabled />
          </div>
          <div className="field">
            <label>Department</label>
            <input value={user.department} disabled />
          </div>
        </div>
        <div className="field">
          <label>Title *</label>
          <input value={f.title} onChange={set('title')} required minLength={3} maxLength={200} placeholder="Short summary of the problem" />
        </div>
        <div className="grid2">
          <div className="field">
            <label>Category *</label>
            <select value={f.category} onChange={set('category')}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {catLabel(c)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Priority *</label>
            <select value={f.priority} onChange={set('priority')}>
              {PRIORITIES.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label>Description *</label>
          <textarea value={f.description} onChange={set('description')} required minLength={3} placeholder="What happened? Any error message? Since when?" />
        </div>
        <div className="field">
          <label>Screenshot (optional)</label>
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={pickFile} />
          <span className="muted small">JPEG / PNG / WebP up to {MAX_MB} MB. The image is compressed automatically.</span>
          {preview && (
            <div style={{ marginTop: 8 }}>
              <img src={preview} alt="preview" className="shot" style={{ maxHeight: 180 }} />
            </div>
          )}
        </div>
        <button disabled={busy}>{busy ? 'Submitting…' : 'Submit ticket'}</button>
      </form>
    </div>
  );
}
