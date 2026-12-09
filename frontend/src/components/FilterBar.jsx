import { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';

const PHONE = '(max-width: 640px)';

/** True on phone-sized screens; follows the screen when it is turned or resized. */
export function useIsPhone() {
  const get = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia(PHONE).matches;
  const [phone, setPhone] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const m = window.matchMedia(PHONE);
    const on = () => setPhone(m.matches);
    m.addEventListener ? m.addEventListener('change', on) : m.addListener(on);
    return () => (m.removeEventListener ? m.removeEventListener('change', on) : m.removeListener(on));
  }, []);
  return phone;
}

/**
 * The row of filters on a list or dashboard. On a computer or tablet it is shown as before;
 * on a phone it folds into one "Filters" button (with how many are set), so the list itself is on the first screen.
 */
export default function FilterBar({ as: Tag = 'div', className = '', style, children, ...rest }) {
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  const [setCount, setSetCount] = useState(0);
  const box = useRef(null);

  // how many filters have a value (selects that are not "All", typed search, dates, ticked boxes)
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const count = () => {
      let n = 0;
      el.querySelectorAll('input:not(.ss-input), select').forEach((f) => {
        if (f.type === 'checkbox' || f.type === 'radio') n += f.checked ? 1 : 0;
        else if (f.type !== 'hidden' && f.value) n += 1;
      });
      el.querySelectorAll('[data-value]').forEach((f) => (n += f.getAttribute('data-value') ? 1 : 0));
      setSetCount(n);
    };
    count();
    el.addEventListener('input', count);
    el.addEventListener('change', count);
    const obs = new MutationObserver(count);
    obs.observe(el, { subtree: true, attributes: true, attributeFilter: ['data-value', 'value'] });
    return () => {
      el.removeEventListener('input', count);
      el.removeEventListener('change', count);
      obs.disconnect();
    };
  }, []);

  return (
    <>
      {phone && (
        <button type="button" className={`filter-toggle ${open ? 'open' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
          <Icon name="filter" size={16} />
          <span>Filters</span>
          {setCount > 0 && <span className="filter-count">{setCount}</span>}
          <span className="ft-chev">
            <Icon name="chevron" size={16} />
          </span>
        </button>
      )}
      <Tag ref={box} className={`inline-filters ${className} ${phone && !open ? 'folded' : ''}`} style={style} {...rest}>
        {children}
      </Tag>
    </>
  );
}
