// A small router over the History API: real addresses, so back, refresh and shared links work.
import { useSyncExternalStore } from 'react';

const listeners = new Set();

function subscribe(listener) {
  listeners.add(listener);
  addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    removeEventListener('popstate', listener);
  };
}

/** `replace` leaves no way back to the address being left, as a redirect should. */
export function navigate(to, { replace = false, state = null } = {}) {
  if (replace) history.replaceState(state, '', to);
  else if (to !== location.pathname) history.pushState(state, '', to);
  scrollTo(0, 0);
  listeners.forEach((listener) => listener());
}

export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname);

/** A real link, so it can be opened in a new tab or copied; plain clicks stay in the app. */
export function Link({ to, onClick = undefined, ...props }) {
  return (
    <a href={to} {...props} onClick={(event) => {
      onClick?.(event);
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(to);
    }} />
  );
}
