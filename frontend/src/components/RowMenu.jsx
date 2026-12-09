import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * A "⋮ More" button with a small pop-up list. The list is positioned on screen (not inside the table),
 * so a scrolling table never clips it. items = [{ label, onClick, danger?, hidden? }]; use { divider: true } for a line.
 *
 * The popup is rendered via a portal straight onto <body>, not as a child of this button. A
 * `position: fixed` element is normally anchored to the viewport, but any ANCESTOR with a CSS
 * `transform` (e.g. a card's `transform: translateY(-1px)` on :hover) becomes its containing block
 * instead - so a popup left nested inside a hoverable card can jump to a completely wrong spot on
 * screen the moment the card is hovered while it's open. Portaling to <body> keeps it clear of that
 * no matter what hover/transform effects any parent card ever gets.
 */
export default function RowMenu({ items, label = 'More' }) {
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const menu = useRef(null);

  const close = () => setPos(null);
  useEffect(() => {
    if (!pos) return undefined;
    const away = (e) => !menu.current?.contains(e.target) && !btn.current?.contains(e.target) && close();
    const esc = (e) => e.key === 'Escape' && (close(), btn.current?.focus());
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [pos]);

  const toggle = () => {
    if (pos) return close();
    const r = btn.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    setPos({ right: window.innerWidth - r.right, ...(below < 260 ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  };

  const shown = items.filter((i) => !i.hidden);
  return (
    <>
      <button ref={btn} type="button" className="secondary sm more-btn" onClick={toggle} aria-haspopup="menu" aria-expanded={!!pos}>
        {label} <span aria-hidden>▾</span>
      </button>
      {pos &&
        createPortal(
          <div ref={menu} className="row-menu" role="menu" style={pos}>
            {shown.map((i, n) =>
              i.divider ? (
                <div key={n} className="row-menu-sep" />
              ) : (
                <button
                  key={n}
                  type="button"
                  role="menuitem"
                  className={i.danger ? 'danger-item' : ''}
                  onClick={() => {
                    close();
                    i.onClick();
                  }}
                >
                  {i.label}
                </button>
              )
            )}
          </div>,
          document.body
        )}
    </>
  );
}
