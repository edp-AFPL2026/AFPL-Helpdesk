import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { homePathFor, useAuth } from '../auth.jsx';

export default function NotFound() {
  const { user } = useAuth();
  useEffect(() => {
    document.title = 'Page not found · Aakar Foundry IT Helpdesk';
  }, []);
  return (
    <div style={{ textAlign: 'center', padding: '80px 24px', maxWidth: 480, margin: '0 auto' }}>
      <div style={{ fontSize: '5rem', fontWeight: 800, color: 'var(--accent,#3a609c)', lineHeight: 1 }}>404</div>
      <h1 style={{ marginTop: 12 }}>Page not found</h1>
      <p className="muted" style={{ marginBottom: 24 }}>
        The address you typed doesn't exist. It may have moved or been removed.
      </p>
      <Link to={user ? homePathFor(user.role) : '/login'}>
        ← {user ? 'Back to your dashboard' : 'Go to sign in'}
      </Link>
    </div>
  );
}
