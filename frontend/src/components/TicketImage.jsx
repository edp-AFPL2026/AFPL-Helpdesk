import { useEffect, useState } from 'react';
import { api } from '../api.js';

/**
 * Ticket screenshot.
 * - URLs starting with /api/ (Google Drive storage) need the login token, which an <img> tag cannot send,
 *   so the picture is fetched with the token and shown from a temporary blob URL.
 * - Any other URL (local /media) is used directly.
 */
export default function TicketImage({ url }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    if (!url.startsWith('/api/')) {
      setSrc(url);
      return undefined;
    }
    let cancelled = false;
    let objectUrl = '';
    setSrc('');
    api(url, { blob: true })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  if (error) return <div className="alert error">Could not load the screenshot: {error}</div>;
  if (!src) return <div className="muted small">Loading screenshot…</div>;
  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img className="shot" src={src} alt="Attached screenshot" />
    </a>
  );
}
