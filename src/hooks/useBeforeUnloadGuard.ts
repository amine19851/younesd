import { useEffect } from 'react';

/**
 * Registers a window 'beforeunload' event listener to prevent data loss
 * when there are unsent items in the outbox.
 * The handler is registered ONLY when unsentCount > 0 and removed otherwise.
 */
export function useBeforeUnloadGuard(unsentCount: number): void {
  useEffect(() => {
    if (unsentCount <= 0) {
      return;
    }

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Standard confirmation trigger for modern browsers
      e.returnValue = '';
      return '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [unsentCount]);
}
