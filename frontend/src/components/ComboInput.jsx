import { useEffect, useRef, useState } from 'react';

/**
 * A text input with a dropdown of suggestions that opens automatically on focus/click, narrows as you
 * type, and - unlike a native <datalist> (unreliable across browsers, especially mobile) - always shows
 * every option up front and lets you commit ANY typed text, not only one of the listed options.
 */
export default function ComboInput({ value, onChange, options, placeholder = 'Pick or type…', required, id, className }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => {
      if (!wrap.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const shown = value.trim() ? options.filter((o) => o.toLowerCase().includes(value.trim().toLowerCase())) : options;

  return (
    <div ref={wrap} className={`combo-input${className ? ` ${className}` : ''}`} style={{ position: 'relative' }}>
      <input
        id={id}
        value={value}
        required={required}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
      />
      {open && shown.length > 0 && (
        <div
          className="table-wrap tt-scroll"
          style={{
            position: 'absolute', zIndex: 20, left: 0, right: 0, top: '100%', marginTop: 4, maxHeight: 220,
            background: 'var(--card-bg, #fff)', border: '1px solid var(--border)', borderRadius: 8, padding: 6,
            boxShadow: '0 8px 24px rgba(0,0,0,.12)',
          }}
        >
          {shown.map((o) => (
            <div
              key={o}
              onClick={() => {
                onChange(o);
                setOpen(false);
              }}
              className="row"
              style={{ padding: '6px 8px', cursor: 'pointer', borderRadius: 6 }}
              onMouseDown={(e) => e.preventDefault()}
            >
              {o}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
