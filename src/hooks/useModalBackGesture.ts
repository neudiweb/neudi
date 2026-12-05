import * as React from 'react';

/**
 * Makes the system "back" gesture (Android back button / iOS edge swipe)
 * close the modal instead of navigating away from the app:
 *
 * - While open, the modal registers an entry in the browser history
 *   (pushState) and listens for popstate.
 * - When the user swipes back, the TOPMOST registered modal is closed
 *   instead of letting the browser navigate.
 * - When the modal is closed from the UI (X, backdrop, buttons), the
 *   registered history entry is popped so the back stack stays in sync
 *   (no "dead" back press, no jumping to a stale URL).
 *
 * Supports stacked modals (e.g. RescheduleModal over AppointmentModal):
 * only the topmost one reacts to the gesture, and a modal that didn't
 * push its own entry never pops the one below it.
 *
 * Usage: call unconditionally at the top of the modal component:
 *   useModalBackGesture(true, onClose);
 * or for conditionally-rendered inline modals:
 *   useModalBackGesture(isOpen, closeFn);
 */

interface StackEntry {
  id: symbol;
  close: () => void;
}

let stack: StackEntry[] = [];
/** popstate events caused by our own history.back() are ignored. */
let internalPops = 0;
/**
 * Pop deferred by a cleanup. Cancelled when the effect re-runs in the
 * same tick — that only happens on a React StrictMode remount, where the
 * new run takes ownership of the entry instead of letting it be popped.
 */
let popTimer: number | null = null;

function handlePopState() {
  if (internalPops > 0) {
    internalPops--;
    return;
  }
  const top = stack[stack.length - 1];
  if (top) top.close();
}

export function useModalBackGesture(isOpen: boolean, onClose: () => void) {
  // Always call the latest onClose without re-running the effect.
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useEffect(() => {
    if (!isOpen) return;

    // Does this run own the current history entry (and therefore owe a
    // pop when it closes)?
    let ownsEntry: boolean;
    if (popTimer !== null) {
      // StrictMode remount: cancel the pending pop and keep the entry.
      window.clearTimeout(popTimer);
      popTimer = null;
      ownsEntry = true;
    } else if (window.history.state?.modalOpen !== true) {
      window.history.pushState({ modalOpen: true }, '');
      ownsEntry = true;
    } else {
      // A modal stacked below already owns the entry.
      ownsEntry = false;
    }

    const entry: StackEntry = { id: Symbol('modal'), close: () => onCloseRef.current() };
    stack.push(entry);
    if (stack.length === 1) {
      window.addEventListener('popstate', handlePopState);
    }

    return () => {
      stack = stack.filter((e) => e.id !== entry.id);
      if (stack.length === 0) {
        window.removeEventListener('popstate', handlePopState);
      }
      // Pop the entry when the modal was closed from the UI (it is still
      // on top). Closed by the back gesture → the browser already popped
      // it. Replaced by a router navigation → nothing of ours on top.
      // Deferred one tick so a StrictMode remount can cancel it.
      if (ownsEntry) {
        popTimer = window.setTimeout(() => {
          popTimer = null;
          if (window.history.state?.modalOpen === true) {
            internalPops++;
            window.history.back();
          }
        }, 0);
      }
    };
  }, [isOpen]);
}