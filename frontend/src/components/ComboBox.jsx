import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * A free-text input with a searchable suggestion dropdown.
 * Unlike Select, the user may type ANY value — the list is suggestions only.
 * onChange fires like a normal input: { target: { value } }.
 *
 * Props:
 *   value       – controlled string value
 *   onChange    – (e) => void, e.target.value is the new string
 *   options     – string[] of suggestions
 *   placeholder – input placeholder
 *   maxLength   – forwarded to <input>
 *   disabled    – forwarded to <input>
 *   id          – forwarded to <input>
 *   className / style – applied to the wrapper div
 */
export default function ComboBox({
  value = '', onChange, options = [], placeholder, maxLength, disabled, id,
  className = '', style,
}) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState(null);
  const wrap = useRef(null);
  const input = useRef(null);
  const listRef = useRef(null);
  const uid = useId();

  const q = (value || '').toLowerCase();
  const shown = options.filter((o) => !q || o.toLowerCase().includes(q));

  const place = () => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    const up = below < 200 && r.top > below;
    setPos({
      left: r.left,
      width: Math.max(r.width, 160),
      top: up ? undefined : r.bottom + 3,
      bottom: up ? window.innerHeight - r.top + 3 : undefined,
      max: Math.min(260, (up ? r.top : below) - 12),
    });
  };

  const openList = () => {
    if (disabled) return;
    place();
    setHi(0);
    setOpen(true);
  };

  const close = () => setOpen(false);

  const pick = (opt) => {
    close();
    if (opt !== value) onChange?.({ target: { value: opt } });
  };

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => {
      if (!wrap.current?.contains(e.target) && !listRef.current?.contains(e.target)) close();
    };
    const scroll = (e) => { if (!listRef.current?.contains(e.target)) close(); };
    document.addEventListener('mousedown', away);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open) listRef.current?.querySelector('[data-hi="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [hi, open]);

  const onKey = (e) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return openList();
      if (!shown.length) return;
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      setHi((h) => (h + dir + shown.length) % shown.length);
    } else if (e.key === 'Enter') {
      if (open && shown[hi] !== undefined) { e.preventDefault(); pick(shown[hi]); }
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); e.stopPropagation(); close(); }
    } else if (e.key === 'Tab') {
      close();
    }
  };

  const listId = `${uid}-list`;

  return (
    <div ref={wrap} className={`cb ${open ? 'open' : ''} ${className}`} style={style}>
      <input
        ref={input}
        id={id}
        className="cb-input"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[hi] !== undefined ? `${uid}-${hi}` : undefined}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        onFocus={() => { if (!open) openList(); }}
        onClick={() => { if (!open) openList(); }}
        onChange={(e) => {
          onChange?.(e);
          setHi(0);
          if (!open) { place(); setOpen(true); }
        }}
        onKeyDown={onKey}
      />
      {open && pos && shown.length > 0 && createPortal(
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="ss-list"
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }}
        >
          {shown.map((opt, i) => (
            <li
              key={opt}
              id={`${uid}-${i}`}
              role="option"
              aria-selected={opt === value}
              data-hi={i === hi}
              className={`ss-opt ${i === hi ? 'hi' : ''} ${opt === value ? 'sel' : ''}`}
              onMouseEnter={() => setHi(i)}
              onMouseDown={(e) => { e.preventDefault(); pick(opt); }}
            >
              {opt}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
}
