/**
 * Lightweight navigation guard for unsaved changes.
 *
 * The app uses BrowserRouter (no data router), so react-router's
 * useBlocker isn't available. Pages with pending local edits register a
 * guard here; sidebar links in DashboardLayout route through
 * `guardedNavigate`, which lets the guard intercept the click and ask
 * the user before leaving.
 */

/** Returns true when it intercepts the navigation (and takes over from there). */
export type LeaveGuard = (proceed: () => void) => boolean;

let guard: LeaveGuard | null = null;

export function setLeaveGuard(g: LeaveGuard | null) {
  guard = g;
}

/** Navigates unless the registered guard intercepts. Returns whether it went through. */
export function guardedNavigate(proceed: () => void): boolean {
  if (guard && guard(proceed)) return false;
  proceed();
  return true;
}