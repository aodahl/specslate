// Copy on first access at the original browser origin. Keep the old value for rollback.
export function readPreference(key: string) {
  const current = localStorage.getItem(key);
  if (current !== null) return current;
  const previous = localStorage.getItem(key.replace(/^specslate\./, "autospec."));
  if (previous !== null) {
    try { localStorage.setItem(key, previous); } catch { /* Storage may be full. */ }
  }
  return previous;
}
