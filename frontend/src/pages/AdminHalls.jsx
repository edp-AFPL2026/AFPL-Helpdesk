import { useState } from 'react';
import { api } from '../api.js';
import { Badge, ErrorBox, Loading, Success, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

const EMPTY = { name: '', location: '', capacity: 10, facilities: '', status: 'active' };

export default function AdminHalls() {
  const { data, error, loading, reload } = useFetch(() => api('/api/halls?include_inactive=true'), []);
  const [f, setF] = useState(EMPTY);
  const [editId, setEditId] = useState(null);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const edit = (h) => {
    setEditId(h.id);
    setF({ name: h.name, location: h.location || '', capacity: h.capacity, facilities: h.facilities.join(', '), status: h.status });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const reset = () => {
    setEditId(null);
    setF(EMPTY);
  };

  const save = async (e) => {
    e.preventDefault();
    setMsg({ error: '', ok: '' });
    const payload = {
      name: f.name,
      location: f.location || null,
      capacity: Number(f.capacity),
      facilities: f.facilities.split(',').map((s) => s.trim()).filter(Boolean),
      status: f.status,
    };
    try {
      if (editId) await api(`/api/halls/${editId}`, { method: 'PATCH', json: payload });
      else await api('/api/halls', { method: 'POST', json: payload });
      setMsg({ error: '', ok: editId ? 'Hall updated' : 'Hall added' });
      reset();
      reload();
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Manage Halls</h1>
          <span className="muted">Add and edit conference halls</span>
        </div>
      </div>

      <form className="card" onSubmit={save}>
        <h2>{editId ? 'Edit hall' : 'Add a hall'}</h2>
        <ErrorBox error={msg.error} />
        <Success message={msg.ok} />
        <div className="grid3">
          <div className="field">
            <label>Name *</label>
            <input value={f.name} onChange={set('name')} required minLength={2} />
          </div>
          <div className="field">
            <label>Location</label>
            <input value={f.location} onChange={set('location')} placeholder="Block / floor" />
          </div>
          <div className="field">
            <label>Capacity *</label>
            <input type="number" min={1} value={f.capacity} onChange={set('capacity')} required />
          </div>
        </div>
        <div className="grid2">
          <div className="field">
            <label>Facilities (comma separated)</label>
            <input value={f.facilities} onChange={set('facilities')} placeholder="Projector, Whiteboard, Video conferencing" />
          </div>
          <div className="field">
            <label>Status</label>
            <Select value={f.status} onChange={set('status')}>
              <option value="active">Active</option>
              <option value="inactive">Inactive (hidden from booking)</option>
            </Select>
          </div>
        </div>
        <div className="row">
          <button>{editId ? 'Save changes' : 'Add hall'}</button>
          {editId && (
            <button type="button" className="secondary" onClick={reset}>
              Cancel edit
            </button>
          )}
        </div>
      </form>

      <div className="card">
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : data && data.length === 0 ? (
          <div className="empty">No halls yet.</div>
        ) : (
          data && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Location</th>
                    <th>Capacity</th>
                    <th>Facilities</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.map((h) => (
                    <tr key={h.id}>
                      <td>
                        <b>{h.name}</b>
                      </td>
                      <td>{h.location || '-'}</td>
                      <td>{h.capacity}</td>
                      <td>{h.facilities.join(', ') || '-'}</td>
                      <td>
                        <Badge kind={h.status === 'active' ? 'bk-approved' : 'bk-cancelled'}>{h.status}</Badge>
                      </td>
                      <td>
                        <button className="secondary sm" onClick={() => edit(h)}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </div>
  );
}
