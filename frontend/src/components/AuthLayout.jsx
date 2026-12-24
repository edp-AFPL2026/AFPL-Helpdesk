import { useState } from 'react';
import logo from '../assets/logo.png';
import Icon from './icons.jsx';

const logoSrc = '/api/settings/logo';

export const COMPANY = 'Aakar Foundry Pvt. Ltd.';

// What the left panel sells, in one glance: three things this app actually does, each with a plain
// benefit line rather than a feature name - a quick "here's why you're here" for anyone signing in.
const FEATURES = [
  { icon: 'tickets', title: 'IT support tickets', text: 'Report a problem in a minute — it reaches the right engineer.' },
  { icon: 'monitor', title: 'Assets & AMC tracking', text: "See what's yours, and when its cover is due." },
  { icon: 'hall', title: 'Conference hall booking', text: 'See what’s free and reserve a slot, once or on repeat.' },
];

/** Sign-in scene — a full-bleed, dark navy panel on the left carrying the brand, a one-line "why
 * this app" eyebrow + headline, and three feature cards; a plain light panel on the right holding
 * just an elevated white card with the form. A thin warm stripe runs across the very top of both. */
export default function AuthLayout({ children }) {
  const year = new Date().getFullYear();
  return (
    <div className="lg">
      <div className="lg-topbar" aria-hidden="true" />
      <div className="lg-grid">
        <aside className="lg-side" aria-hidden="true">
          <div className="lg-side-glow" aria-hidden="true" />

          <div className="lg-side-top">
            <div className="lg-brand">
              <span className="lg-badge"><img src={logoSrc} alt="Aakar Foundry" onError={(e) => { e.target.onerror = null; e.target.src = logo; }} /></span>
              <span className="lg-brand-text">
                <b>Aakar Foundry Pvt. Ltd.</b>
                <span>IT Helpdesk</span>
              </span>
            </div>

            <div className="lg-eyebrow"><i aria-hidden="true" /> Employee self-service portal</div>
            <p className="lg-marketing">
              IT support and
              <br />
              facilities, in one place.
            </p>
            <p className="lg-about">
              Raise tickets, track your assets and AMC, and book conference halls — from any
              device on the company network.
            </p>

            <ul className="lg-features">
              {FEATURES.map((f) => (
                <li key={f.title}>
                  <span className="lg-feature-icon" aria-hidden="true"><Icon name={f.icon} size={16} /></span>
                  <span>
                    <b>{f.title}</b>
                    <span>{f.text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg-side-foot">
            <span>© {year} {COMPANY}</span>
            <span>Accessible from the company network only</span>
          </div>
        </aside>

        <main className="lg-main">
          <div className="lg-card">
            <h1 className="lg-heading">Sign in</h1>
            {children}
          </div>
          <p className="lg-trust">
            <Icon name="lock" size={13} /> Authorized employees only · sign-in activity is recorded
          </p>
        </main>
      </div>
    </div>
  );
}

/** Password box with a show / hide button. */
export function PasswordInput({ value, onChange, ...rest }) {
  const [show, setShow] = useState(false);
  return (
    <div className="pw-wrap">
      <input type={show ? 'text' : 'password'} value={value} onChange={onChange} {...rest} />
      <button type="button" className="pw-toggle" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>
        <Icon name={show ? 'eyeoff' : 'eye'} />
      </button>
    </div>
  );
}
