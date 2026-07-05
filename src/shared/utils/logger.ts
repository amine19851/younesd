import { db } from '../../db/database';

export const logger = {
  debug: (...args: unknown[]) => {
    if (import.meta.env.DEV) {
      console.log(...args);
    }
  },
  info: (...args: unknown[]) => {
    console.info(...args);
  },
  warn: (...args: unknown[]) => {
    console.warn(...args);
  },
  error: (...args: unknown[]) => {
    console.error(...args);

    // Attempt to persist the error
    try {
      const message = args
        .map(a => {
          if (a instanceof Error) return a.stack || a.message;
          if (typeof a === 'object') return JSON.stringify(a);
          return String(a);
        })
        .join(' ');

      db.errorLog
        .put({
          timestamp: Date.now(),
          message,
        })
        .catch((e: unknown) => console.error('Failed to write to errorLog:', e));
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (e) {
      // Ignore
    }
  },
};
