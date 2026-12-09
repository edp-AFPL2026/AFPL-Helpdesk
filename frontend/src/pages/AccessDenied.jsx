import { useNavigate } from 'react-router-dom';
import { homePathFor, useAuth } from '../auth.jsx';
import Icon from '../components/icons.jsx';

/**
 * Shown instead of a restricted record when someone follows (or types) a direct URL they don't have
 * permission for - a HOD opening another department's asset, an employee opening an admin page, and so
 * on. Deliberately not a silent redirect: the person should see why the page didn't load, not just land
 * somewhere else with no explanation.
 */
export default function AccessDenied() {
  const { user } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="card" style={{ maxWidth: 520, margin: '48px auto', textAlign: 'center', padding: '40px 32px' }}>
      <span
        className="nav-ic"
        style={{ width: 56, height: 56, margin: '0 auto 18px', background: 'linear-gradient(135deg, #f87171, #e04848)' }}
      >
        <Icon name="lock" size={26} />
      </span>
      <h2 style={{ marginBottom: 8 }}>Access denied</h2>
      <p className="muted" style={{ marginBottom: 24 }}>
        You don't have permission to view this page. If you think this is a mistake, contact an administrator.
      </p>
      <button type="button" className="secondary" onClick={() => navigate(user ? homePathFor(user.role) : '/login')}>
        Back to my dashboard
      </button>
    </div>
  );
}
