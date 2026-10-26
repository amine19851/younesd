import type { Table } from 'dexie';
import { logger } from '../../shared/utils/logger';

export {
  reconcileTable,
  reconcileProducts,
  reconcileCustomers,
  isValidEntityId,
  isValidEntityRow,
} from '../reconcile';
export type { ReconcileOptions, ReconcileResult } from '../reconcile';

export const safeClearAndBulkPut = async <T, Key>(
  table: Table<T, Key>,
  items: T[],
  context: string
): Promise<void> => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dexieInstance = (table as any).db;
    if (dexieInstance && typeof dexieInstance.transaction === 'function') {
      await dexieInstance.transaction('rw', table, async () => {
        await table.clear();
        await table.bulkPut(items);
      });
    } else {
      await table.clear();
      await table.bulkPut(items);
    }
  } catch (error) {
    logger.error(`Error in ${context}:`, error);
  }
};

export const safeBulkPut = async <T, Key>(
  table: Table<T, Key>,
  items: T[],
  context: string
): Promise<void> => {
  try {
    await table.bulkPut(items);
  } catch (error) {
    logger.error(`Error in ${context}:`, error);
  }
};

export const safePut = async <T, Key>(
  table: Table<T, Key>,
  item: T,
  context: string
): Promise<void> => {
  try {
    await table.put(item);
  } catch (error) {
    logger.error(`Error in ${context}:`, error);
  }
};

export const safeDelete = async <T, Key>(
  table: Table<T, Key>,
  key: Key,
  context: string
): Promise<void> => {
  try {
    await table.delete(key);
  } catch (error) {
    logger.error(`Error in ${context}:`, error);
  }
};
