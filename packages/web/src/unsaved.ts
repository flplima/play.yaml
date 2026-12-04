/**
 * unsaved.ts: ask before work that was never saved is thrown away.
 */
import { useEffect } from 'react';

/** True when it is fine to replace the score: nothing unsaved, or the user says so. */
export function confirmDiscard(dirty: boolean): boolean {
  return !dirty || window.confirm('Your changes are not saved. Discard them?');
}

/** While `active`, the browser asks before the tab is closed or reloaded. */
export function useUnloadGuard(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ''; // older browsers ask only when this is set
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [active]);
}
