import { useState } from 'react';
import { api } from '../api.js';
import MasterList from '../components/MasterList.jsx';
import { useFetch } from '../components/ui.jsx';

export default function AdminDepartments() {
  const { data, error, loading, reload } = useFetch(() => api('/api/departments/manage'), []);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [busy, setBusy] = useState(false);

  const run = async (fn, ok) => {
    setMsg({ error: '', ok: '' });
    setBusy(true);
    try {
      await fn();
      setMsg({ error: '', ok });
      reload();
      return true;
    } catch (e) {
      setMsg({ error: e.message, ok: '' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <MasterList
      title="Departments"
      subtitle="The list people choose from when they sign up"
      icon="building"
      noun="department"
      placeholder="e.g. Quality, Dispatch, Design"
      hint="Anyone signing up, or changing their department, picks from this list."
      items={data}
      loading={loading}
      error={error}
      msg={msg}
      busy={busy}
      onAdd={(name) => run(() => api('/api/departments', { method: 'POST', json: { name } }), `"${name}" added. People can now pick it when they sign up.`)}
      onRename={(d, name) => run(() => api(`/api/departments/${d.id}`, { method: 'PATCH', json: { name } }), `Renamed to "${name}". People and their tickets follow the new name.`)}
      onToggle={(d) => {
        if (d.is_active) {
          const who = d.user_count > 0 ? ` The ${d.user_count} ${d.user_count === 1 ? 'person' : 'people'} already in it will stay in it.` : '';
          if (!window.confirm(`Disable the department "${d.name}"?\n\nIt will no longer appear in the sign-up list or the department drop-downs.${who}`)) return undefined;
        }
        return run(
          () => api(`/api/departments/${d.id}`, { method: 'PATCH', json: { is_active: !d.is_active } }),
          d.is_active ? `"${d.name}" is disabled. It no longer appears in the sign-up list; people already in it stay in it.` : `"${d.name}" is enabled again.`
        );
      }}
    />
  );
}
