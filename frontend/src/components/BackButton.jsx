import { useNavigate } from 'react-router-dom';
import { previousPath, popPath } from '../navStack.js';

/** Back button that uses the app's own session navigation stack so it always goes to the real
 *  previous page — even after a hard refresh.  Falls back to `window.history` and then to the
 *  hardcoded `fallback` when neither source has a previous entry. */
export default function BackButton({ fallback = '/', children = 'Back', className = 'secondary', ...rest }) {
  const navigate = useNavigate();
  const go = () => {
    const prev = previousPath();
    if (prev) {
      popPath(); // remove current page so the stack is correct after the navigate
      navigate(prev);
    } else if (window.history.state && window.history.state.idx > 0) {
      navigate(-1);
    } else {
      navigate(fallback);
    }
  };
  return (
    <button type="button" className={className} onClick={go} {...rest}>
      {children}
    </button>
  );
}
