/** A small circular progress ring (pure CSS conic-gradient, no chart library) with a big percentage in
 * the middle and a label underneath - the "at a glance" health number a fintech-style dashboard leads
 * with, here reused for things like ticket resolution rate or asset/AMC health. `pct` is 0-100. */
export default function StatRing({ pct, label, sublabel, color = 'var(--primary)', track = '#e7ebf3' }) {
  const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
  const style = {
    background: `conic-gradient(${color} ${p * 3.6}deg, ${track} 0deg)`,
  };
  return (
    <div className="stat-ring">
      <div className="stat-ring-dial" style={style}>
        <div className="stat-ring-hole">
          <b>{p}%</b>
        </div>
      </div>
      <div className="stat-ring-text">
        <span className="stat-ring-label">{label}</span>
        {sublabel && <span className="stat-ring-sub">{sublabel}</span>}
      </div>
    </div>
  );
}
