import { useSyncExternalStore } from 'react';

/** Whether a media query matches, now and after the window changes. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', changed);
      return () => list.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches,
  );
}

export const STILL = '(prefers-reduced-motion: reduce)';
