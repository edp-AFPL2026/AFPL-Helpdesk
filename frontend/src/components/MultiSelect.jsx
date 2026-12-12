import { Children, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './icons.jsx';

/**
 * A searchable multi-select: like Select.jsx but `value` is an array and picking an option toggles
 * it in/out instead of closing the list, so several options can be chosen in one go. Selected items
 * show as removable chips above the search box.
 */
function textOf(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf(node.props.children);
  return '';
}

function collect(children, out = []) {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    if (c.type === 'option') {
      const label = textOf(c.props.children);
      out.push({ value: String(c.props.value ?? label), label, description: c.props['data-description'] || '', disabled: !!c.props.disabled });
    } else if (c.props?.children) collect(c.props.children, out);
  });
  return out;
}

export default function MultiSelect({
  value = [], onChange, children, disabled, id, className = '', style,
  placeholder = 'Search…', 'aria-label': ariaLabel,
}) {
  const options = useMemo(() => collect(children), [children]);
  const selected = useMemo(() => new Set(value.map(String)), [value]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState(null);
  const wrap = useRef(null);
  const input = useRef(null);
  const listRef = useRef(null);
  const uid = useId();

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    const words = q.split(/\s+/);
    return options.filter((o) => words.every((w) => o.label.toLowerCase().includes(w)));
  }, [options, query]);

  const place = () => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    const up = below < 240 && r.top > below;
    setPos({ left: r.left, width: Math.max(r.width, 220), top: up ? undefined : r.bottom + 4, bottom: up ? window.innerHeight - r.top + 4 : undefined, max: Math.min(280, (up ? r.top : below) - 12) });
  };

  const openList = () => {
    if (disabled) return;
    place();
    setHi(0);
    setOpen(true);
  };
  const close = () => { setOpen(false); setQuery(''); };

  const toggle = (o) => {
    if (!o || o.disabled) return;
    const next = selected.has(o.value) ? value.filter((v) => String(v) !== o.value) : [...value, o.value];
    onChange?.(next);
  };

  const removeChip = (v) => onChange?.(value.filter((x) => String(x) !== String(v)));

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!wrap.current?.contains(e.target) && !listRef.current?.contains(e.target)) close(); };
    const move = (e) => { if (!listRef.current?.contains(e.target)) close(); };
    document.addEventListener('mousedown', away);
    window.addEventListener('scroll', move, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('scroll', move, true);
      window.removeEventListener('resize', close);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (open) listRef.current?.querySelector('[data-hi="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [hi, open, shown]);

  const onKey = (e) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return openList();
      if (!shown.length) return;
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      let i = hi;
      for (let n = 0; n < shown.length; n += 1) {
        i = (i + dir + shown.length) % shown.length;
        if (!shown[i].disabled) break;
      }
      setHi(i);
    } else if (e.key === 'Enter') {
      if (open) { e.preventDefault(); toggle(shown[hi]); }
      else openList();
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); e.stopPropagation(); close(); }
    } else if (e.key === 'Backspace' && !query && value.length) {
      removeChip(value[value.length - 1]);
    } else if (e.key === 'Tab') {
      close();
    }
  };

  const listId = `${uid}-list`;
  const chipLabel = (v) => options.find((o) => o.value === String(v))?.label || v;

  return (
    <div ref={wrap} className={`ss ms ${open ? 'open' : ''} ${className}`} style={style}>
      {value.length > 0 && (
        <div className="ms-chips">
          {value.map((v) => (
            <span key={v} className="ms-chip">
              {chipLabel(v)}
              <button type="button" className="ms-chip-x" onClick={() => removeChip(v)} aria-label={`Remove ${chipLabel(v)}`}>
                <Icon name="close" size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        ref={input}
        id={id}
        className="ss-input"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={ariaLabel}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={query}
        placeholder={open ? placeholder : (value.length ? 'Add more…' : placeholder)}
        onFocus={(e) => { if (!open) openList(); }}
        onClick={() => { if (!open) openList(); }}
        onChange={(e) => { setQuery(e.target.value); setHi(0); if (!open) { place(); setOpen(true); } }}
        onKeyDown={onKey}
      />
      <span className="ss-caret" aria-hidden="true" onMouseDown={(e) => { e.preventDefault(); if (open) close(); else { input.current?.focus(); openList(); } }}>
        <Icon name="chevron" size={14} />
      </span>
      {open && pos && createPortal(
        <ul ref={listRef} id={listId} role="listbox" aria-multiselectable="true" className="ss-list" style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }}>
          {shown.length === 0 && <li className="ss-none">No match</li>}
          {shown.map((o, i) => (
            <li
              key={o.value}
              id={`${uid}-${i}`}
              role="option"
              aria-selected={selected.has(o.value)}
              aria-disabled={o.disabled || undefined}
              data-hi={i === hi}
              className={`ss-opt ${i === hi ? 'hi' : ''} ${selected.has(o.value) ? 'sel' : ''} ${o.disabled ? 'dis' : ''}`}
              onMouseEnter={() => setHi(i)}
              onMouseDown={(e) => { e.preventDefault(); toggle(o); }}
            >
              <span className="ms-opt-row">
                <input type="checkbox" readOnly checked={selected.has(o.value)} tabIndex={-1} />
                <span>
                  {o.label || ' '}
                  {o.description && <div className="ss-desc">{o.description}</div>}
                </span>
              </span>
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
}
