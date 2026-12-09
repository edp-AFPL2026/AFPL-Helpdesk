import { Children, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './icons.jsx';

/**
 * A searchable drop-down that works like a normal <select> (same props, same <option> children,
 * onChange gets { target: { value } }) but lets you TYPE to filter the list.
 *
 * Keyboard: type to search, ↑ ↓ to move, Enter to choose, Esc to close, Tab to leave.
 * The list is drawn above everything else (a portal), so it is never clipped by a card, table or dialog.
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

export default function Select({
  value, onChange, children, disabled, required, id, className = '', style, name,
  placeholder = 'Search…', 'aria-label': ariaLabel,
}) {
  const options = useMemo(() => collect(children), [children]);
  const current = options.find((o) => o.value === String(value ?? ''));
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
    setPos({ left: r.left, width: Math.max(r.width, 180), top: up ? undefined : r.bottom + 4, bottom: up ? window.innerHeight - r.top + 4 : undefined, max: Math.min(280, (up ? r.top : below) - 12) });
  };

  const openList = () => {
    if (disabled) return;
    place();
    setQuery('');
    const i = options.findIndex((o) => o.value === String(value ?? ''));
    setHi(i < 0 ? 0 : i);
    setOpen(true);
  };
  const close = () => { setOpen(false); setQuery(''); };
  const choose = (o) => {
    if (!o || o.disabled) return;
    close();
    if (o.value !== String(value ?? '')) onChange?.({ target: { value: o.value, name }, currentTarget: { value: o.value, name } });
  };

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!wrap.current?.contains(e.target) && !listRef.current?.contains(e.target)) close(); };
    const move = (e) => { if (!listRef.current?.contains(e.target)) close(); }; // scrolling the page closes it; scrolling the list does not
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
      if (open) { e.preventDefault(); choose(shown[hi]); }
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); e.stopPropagation(); close(); }
    } else if (e.key === 'Tab') {
      close();
    } else if (e.key === ' ' && !open && !query) {
      e.preventDefault();
      openList();
    }
  };

  const text = open ? query : current ? current.label : '';
  const isPlaceholder = !open && (!current || current.value === '');
  const listId = `${uid}-list`;

  return (
    <div ref={wrap} className={`ss ${open ? 'open' : ''} ${className}`} style={style} data-value={value == null ? '' : String(value)}>
      <input
        ref={input}
        id={id}
        className={`ss-input ${isPlaceholder ? 'ss-empty' : ''}`}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[hi] ? `${uid}-${hi}` : undefined}
        aria-label={ariaLabel}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={text}
        placeholder={open ? placeholder : ''}
        onFocus={(e) => { if (!open) { openList(); e.target.select(); } }}
        onClick={() => { if (!open) openList(); }}
        onChange={(e) => { setQuery(e.target.value); setHi(0); if (!open) { place(); setOpen(true); } }}
        onKeyDown={onKey}
      />
      <span className="ss-caret" aria-hidden="true" onMouseDown={(e) => { e.preventDefault(); if (open) close(); else { input.current?.focus(); openList(); } }}>
        <Icon name="chevron" size={14} />
      </span>
      {required && <input className="ss-req" tabIndex={-1} aria-hidden="true" required value={String(value ?? '')} onChange={() => {}} />}
      {open && pos && createPortal(
        <ul ref={listRef} id={listId} role="listbox" className="ss-list" style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }}>
          {shown.length === 0 && <li className="ss-none">No match</li>}
          {shown.map((o, i) => (
            <li
              key={`${o.value}-${i}`}
              id={`${uid}-${i}`}
              role="option"
              aria-selected={o.value === String(value ?? '')}
              aria-disabled={o.disabled || undefined}
              data-hi={i === hi}
              className={`ss-opt ${i === hi ? 'hi' : ''} ${o.value === String(value ?? '') ? 'sel' : ''} ${o.disabled ? 'dis' : ''}`}
              onMouseEnter={() => setHi(i)}
              onMouseDown={(e) => { e.preventDefault(); choose(o); }}
            >
              {o.label || ' '}
              {o.description && <div className="ss-desc">{o.description}</div>}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
}
