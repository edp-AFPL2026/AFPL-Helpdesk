// How full is a hall on one day? Booked time (approved + waiting) against the 07:00-20:00 working day.
export const DAY_FROM = 7 * 60;
export const DAY_TO = 20 * 60;
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** entries: bookings of ONE hall on ONE day. Returns {pct, level}: level ok (< 70%), high (70-99%), full (100%). */
export function dayLoad(entries) {
  const spans = entries
    .map((e) => [Math.max(toMin(e.start_time), DAY_FROM), Math.min(toMin(e.end_time), DAY_TO)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let booked = 0;
  let end = DAY_FROM;
  spans.forEach(([a, b]) => {
    const from = Math.max(a, end);
    if (b > from) booked += b - from;
    end = Math.max(end, b);
  });
  const pct = Math.min(100, Math.round((booked / (DAY_TO - DAY_FROM)) * 100));
  return { pct, level: pct >= 100 ? 'full' : pct >= 70 ? 'high' : 'ok' };
}
