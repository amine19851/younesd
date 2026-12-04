import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';

/**
 * Live count of permanently quarantined (`deadletter`) items in Dexie Outbox.
 * Safely returns 0 when `db.outbox` is unavailable in isolated component test mocks.
 */
export function useOutboxDeadletterCount(): number {
  return useLiveQuery(
    async () => {
      try {
        if (typeof db?.outbox?.where === 'function') {
          return await db.outbox.where('status').equals('deadletter').count();
        }
      } catch {
        /* ignore uninitialized IndexedDB in isolated unit mocks */
      }
      return 0;
    },
    [],
    0
  );
}
