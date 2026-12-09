const KEY = 'app-nav-stack';
const MAX = 60;

function read() {
  try { return JSON.parse(sessionStorage.getItem(KEY) || '[]'); }
  catch { return []; }
}

function write(stack) {
  try { sessionStorage.setItem(KEY, JSON.stringify(stack.slice(-MAX))); }
  catch {}
}

/** Record a navigation — called by NavTracker on every route change. */
export function pushPath(full) {
  const stack = read();
  if (stack[stack.length - 1] === full) return; // same path, ignore
  stack.push(full);
  write(stack);
}

/** Remove the top entry (current page) so we "move back" in the stack. */
export function popPath() {
  const stack = read();
  stack.pop();
  write(stack);
}

/** The page just before the current one, or null when there is none. */
export function previousPath() {
  const stack = read();
  return stack.length >= 2 ? stack[stack.length - 2] : null;
}

/** Clear the whole stack (used on logout so stale paths don't leak). */
export function clearStack() {
  try { sessionStorage.removeItem(KEY); } catch {}
}
