import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from './icons.jsx';
import { Badge, PriorityBadge, StatusBadge } from './ui.jsx';

/**
 * One search box for every role. Type a ticket number (1001 or AF-1001), a title, a name, a category,
 * a priority or a status and matching tickets appear at once. Admins also see matching people. Anyone with
 * IT-asset access also gets matching assets, AMC contracts and vendors; everyone else gets only their own
 * assigned assets and the AMC covering them.
 */
export default function GlobalSearch() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const hasAssetAccess = user && (user.role === 'admin' || user.is_asset_manager || user.can_create_assets || user.can_create_amc);
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef(null);

  useEffect(() => {
    const text = q.trim();
    if (!text) {
      setRes(null);
      return undefined;
    }
    let cancelled = false;
    setBusy(true);
    const t = setTimeout(() => {
      api('/api/search' + qs({ q: text }))
        .then((r) => !cancelled && setRes(r))
        .catch(() => !cancelled && setRes({ tickets: [], users: [], assets: [], amc: [], vendors: [] }))
        .finally(() => !cancelled && setBusy(false));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  useEffect(() => {
    const away = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, []);

  const go = (path) => {
    setOpen(false);
    setQ('');
    setRes(null);
    navigate(path);
  };
  const empty =
    res &&
    res.tickets.length === 0 &&
    res.users.length === 0 &&
    (res.assets || []).length === 0 &&
    (res.amc || []).length === 0 &&
    (res.vendors || []).length === 0;

  return (
    <div className="gs" ref={box}>
      <span className="gs-icon">
        <Icon name="search" size={16} />
      </span>
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          if (e.key === 'Enter' && res && res.tickets[0]) go(`/tickets/${res.tickets[0].id}`);
        }}
        placeholder="Search tickets, assets, contracts, vendors…"
        aria-label="Search"
      />
      {open && q.trim() && (
        <div className="gs-panel">
          {busy && !res && <div className="gs-empty">Searching…</div>}
          {empty && <div className="gs-empty">Nothing found for “{q.trim()}”.</div>}
          {res && res.tickets.length > 0 && (
            <>
              <div className="gs-head">Tickets</div>
              {res.tickets.map((t) => (
                <button type="button" key={t.id} className="gs-row" onClick={() => go(`/tickets/${t.id}`)}>
                  <b className="gs-code">{t.code}</b>
                  <span className="gs-main">
                    <span className="gs-title">{t.title}</span>
                    <span className="gs-sub">
                      {t.category} · raised by {t.raised_by_name} ({t.department}) · {t.assigned_to_name ? `assigned to ${t.assigned_to_name}` : 'unassigned'}
                    </span>
                  </span>
                  <span className="gs-tags">
                    <PriorityBadge priority={t.priority} />
                    <StatusBadge status={t.status} />
                  </span>
                </button>
              ))}
            </>
          )}
          {res && (res.assets || []).length > 0 && (
            <>
              <div className="gs-head">Company Assets</div>
              {res.assets.map((a) => (
                <button
                  type="button"
                  key={a.id}
                  className="gs-row"
                  onClick={() => go(hasAssetAccess ? `/admin/assets/${a.id}` : '/my-assets')}
                >
                  <b className="gs-code">{a.tag}</b>
                  <span className="gs-main">
                    <span className="gs-title">
                      {a.type}
                      {a.brand ? ` · ${a.brand}${a.model ? ' ' + a.model : ''}` : ''}
                    </span>
                  </span>
                  <span className="gs-tags">
                    <Badge kind="bk-pending">{a.status.replace('_', ' ')}</Badge>
                  </span>
                </button>
              ))}
            </>
          )}
          {res && (res.amc || []).length > 0 && (
            <>
              <div className="gs-head">AMC Contracts</div>
              {res.amc.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  className="gs-row"
                  onClick={() => go(hasAssetAccess ? `/admin/amc/${c.id}` : '/my-assets/amc')}
                >
                  <b className="gs-code">{c.code}</b>
                  <span className="gs-main">
                    <span className="gs-title">{c.title}</span>
                    <span className="gs-sub">
                      {c.vendor_name} · ends {c.end_date}
                    </span>
                  </span>
                </button>
              ))}
            </>
          )}
          {res && (res.vendors || []).length > 0 && (
            <>
              <div className="gs-head">Vendors</div>
              {res.vendors.map((v) => (
                <button type="button" key={v.id} className="gs-row" onClick={() => go(`/admin/vendors/${v.id}`)}>
                  <b className="gs-code">{v.code}</b>
                  <span className="gs-main">
                    <span className="gs-title">{v.name}</span>
                    {v.sap_code && <span className="gs-sub">SAP: {v.sap_code}</span>}
                  </span>
                </button>
              ))}
            </>
          )}
          {res && res.users.length > 0 && user.role === 'admin' && (
            <>
              <div className="gs-head">People</div>
              {res.users.map((u) => (
                <button type="button" key={u.id} className="gs-row" onClick={() => go('/admin/users?tab=all')}>
                  <b className="gs-code">{u.role}</b>
                  <span className="gs-main">
                    <span className="gs-title">{u.name}</span>
                    <span className="gs-sub">
                      {u.username} · {u.department}
                    </span>
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
