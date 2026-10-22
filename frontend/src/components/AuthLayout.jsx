import { useState } from 'react';
import logo from '../assets/logo.png';
import Icon from './icons.jsx';

const POINTS = [
  ['tickets', 'Raise an IT ticket', 'Describe the problem, attach a screenshot, and it goes straight to the right support person.'],
  ['hall', 'Book a conference hall', 'See which halls are free and request a slot, once or on repeat.'],
  ['monitor', 'Get help on your screen', 'Support can connect to your PC, but only after you say yes.'],
];

/** Split-screen frame shared by the sign-in and sign-up pages. */
export default function AuthLayout({ children }) {
  return (
    <div className="auth-split">
      <section className="auth-brand">
        <div className="auth-logo">
          <img src={logo} alt="Aakar Foundry" />
          <div>
            <b>Aakar Foundry</b>
            <span>IT Support &amp; Facility Management</span>
          </div>
        </div>
        <div className="auth-pitch">
          <h2>Something broken? Tell us here.</h2>
          <p>One place for IT problems and meeting rooms, for everyone at Aakar Foundry.</p>
          <ul className="auth-points">
            {POINTS.map(([icon, title, text]) => (
              <li key={title}>
                <span className="ico">
                  <Icon name={icon} />
                </span>
                <div>
                  <b>{title}</b>
                  <span>{text}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="auth-copy">© Aakar Foundry Pvt Ltd</div>
      </section>
      <section className="auth-form-side">{children}</section>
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
