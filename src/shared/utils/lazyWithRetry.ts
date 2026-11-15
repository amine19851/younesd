import React, { lazy } from 'react';

/**
 * Wraps React.lazy with automatic reload & cache invalidation when a dynamic import fails
 * (e.g. after a new build when chunk hashes change).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  chunkName?: string
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory();
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      const isChunkError =
        msg.includes('Failed to fetch dynamically imported module') ||
        msg.includes('Importing a module script failed') ||
        msg.includes('error loading dynamically imported module');

      if (isChunkError && typeof window !== 'undefined') {
        const key = `superpos_lazy_reload_${chunkName || 'chunk'}`;
        const last = sessionStorage.getItem(key);
        const now = Date.now();

        // Prevent infinite reload loops: allow max 1 auto-reload per 10 seconds per chunk
        if (!last || now - parseInt(last, 10) > 10000) {
          sessionStorage.setItem(key, String(now));

          // Unregister legacy service workers and clear cache storage before refreshing
          if ('serviceWorker' in navigator) {
            try {
              const regs = await navigator.serviceWorker.getRegistrations();
              await Promise.all(regs.map(r => r.unregister()));
            } catch {
              // Ignore
            }
          }
          if (typeof caches !== 'undefined') {
            try {
              const keys = await caches.keys();
              await Promise.all(keys.map(k => caches.delete(k)));
            } catch {
              // Ignore
            }
          }

          window.location.reload();
          // Return a hanging promise so Suspense shows fallback while page reloads
          return new Promise<{ default: T }>(() => {});
        }
      }
      throw error;
    }
  });
}
