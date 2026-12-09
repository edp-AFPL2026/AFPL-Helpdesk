import { Link } from 'react-router-dom';

const DAYS  = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export default function DashboardHero({ name, line, stats, cta }) {
  const now  = new Date();
  const hour = now.getHours();
  const first = (name || '').split(' ')[0];

  let greeting, gradClass, icon;
  if (hour < 12) {
    greeting = 'Good morning';  gradClass = 'hero-morning';   icon = '🌤️';
  } else if (hour < 17) {
    greeting = 'Good afternoon'; gradClass = 'hero-afternoon'; icon = '☀️';
  } else {
    greeting = 'Good evening';   gradClass = 'hero-evening';   icon = '🌙';
  }

  const dateLabel = `${DAYS[now.getDay()]} · ${now.getDate()} ${MONTHS[now.getMonth()]}`;

  return (
    <div className={`dash-hero ${gradClass}`} role="region" aria-label="Welcome banner">
      <span className="dash-hero-orb dash-hero-orb1" aria-hidden="true" />
      <span className="dash-hero-orb dash-hero-orb2" aria-hidden="true" />

      <div className="dash-hero-badge" aria-hidden="true">
        <span className="dash-hero-icon">{icon}</span>
      </div>

      <div className="dash-hero-text">
        <b>{greeting}{first ? `, ${first}` : ''}!</b>
        <span>{line}</span>
      </div>

      {/* right side — always visible */}
      <div className="dash-hero-actions">
        {/* extra stat chips when caller provides them */}
        {stats?.map((s, i) =>
          s.to
            ? <Link key={i} className="dash-hero-chip" to={s.to}>{s.label}</Link>
            : <span key={i} className="dash-hero-chip">{s.label}</span>
        )}

        {/* today's date pill — always shown */}
        <span className="dash-hero-chip dash-hero-date" role="img" aria-label={`Today is ${dateLabel}`}>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{marginRight:5,opacity:.85}}>
            <rect x="1" y="3" width="14" height="12" rx="2" stroke="currentColor" strokeWidth="1.5"/>
            <path d="M1 7h14" stroke="currentColor" strokeWidth="1.5"/>
            <path d="M5 1v3M11 1v3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
          {dateLabel}
        </span>

        {/* optional caller-supplied CTA only */}
        {cta && (
          <Link to={cta.to} className="dash-hero-cta" style={{ textDecoration: 'none' }}>
            {cta.label}
          </Link>
        )}
      </div>
    </div>
  );
}
