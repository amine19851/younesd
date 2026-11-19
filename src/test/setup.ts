import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const dir = fs.mkdtempSync(
  path.join(os.tmpdir(), `superpos-test-${process.env.VITEST_WORKER_ID ?? '0'}-`)
);
process.env.DATABASE_DIR = dir;
console.log(
  `[HARNESS] worker=${process.env.VITEST_WORKER_ID ?? '0'} env=${process.env.NODE_ENV} dbDir=${dir}`
);
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';
delete process.env.BACKUP_COPY_DIR;
delete process.env.GEMINI_API_KEY;
import { beforeEach, afterEach, afterAll } from 'vitest';

let expectedErrorCount = 0;

export function expectConsoleError() {
  expectedErrorCount++;
}

const originalConsoleError = console.error;

// Replace console.error globally, permanently for the worker
console.error = (...args) => {
  if (expectedErrorCount > 0) {
    expectedErrorCount--;
    return;
  }
  const msg = args
    .map(a => {
      if (a instanceof Error) return a.stack || a.message;
      return typeof a === 'object' && a !== null ? JSON.stringify(a) : String(a);
    })
    .join(' ');

  originalConsoleError(...args);
  throw new Error(`Unexpected console.error: ${msg}`);
};

export const unhandledRejections: unknown[] = [];
export const uncaughtExceptions: unknown[] = [];

const handleRejection = (reason: unknown) => unhandledRejections.push(reason);
const handleException = (err: unknown) => uncaughtExceptions.push(err);

process.on('unhandledRejection', handleRejection);
process.on('uncaughtException', handleException);

beforeEach(() => {
  expectedErrorCount = 0;

  if (unhandledRejections.length > 0) {
    const reason = unhandledRejections.pop();
    throw new Error(
      `Unhandled Rejection leaked from previous test: ${reason instanceof Error ? reason.stack || reason.message : JSON.stringify(reason)}`
    );
  }
  if (uncaughtExceptions.length > 0) {
    const err = uncaughtExceptions.pop();
    throw new Error(
      `Uncaught Exception leaked from previous test: ${err instanceof Error ? err.stack || err.message : JSON.stringify(err)}`
    );
  }

  unhandledRejections.length = 0;
  uncaughtExceptions.length = 0;
});

afterEach(() => {
  if (unhandledRejections.length > 0) {
    const reason = unhandledRejections.pop();
    throw new Error(
      `Unhandled Rejection during test: ${reason instanceof Error ? reason.stack || reason.message : JSON.stringify(reason)}`
    );
  }
  if (uncaughtExceptions.length > 0) {
    const err = uncaughtExceptions.pop();
    throw new Error(
      `Uncaught Exception during test: ${err instanceof Error ? err.stack || err.message : JSON.stringify(err)}`
    );
  }
  if (expectedErrorCount > 0) {
    throw new Error(`Test expected a console.error but none was logged.`);
  }
});

afterAll(() => {
  if (unhandledRejections.length > 0) {
    const reason = unhandledRejections.pop();
    throw new Error(
      `Unhandled Rejection leaked from final test: ${reason instanceof Error ? reason.stack || reason.message : JSON.stringify(reason)}`
    );
  }
  if (uncaughtExceptions.length > 0) {
    const err = uncaughtExceptions.pop();
    throw new Error(
      `Uncaught Exception leaked from final test: ${err instanceof Error ? err.stack || err.message : JSON.stringify(err)}`
    );
  }
});
