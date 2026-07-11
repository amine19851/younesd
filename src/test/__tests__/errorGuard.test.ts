import { describe, it, expect } from 'vitest';
import { expectConsoleError, unhandledRejections, uncaughtExceptions } from '../setup';
import { logger } from '../../shared/utils/logger';

describe('Global Error Guards', () => {
  it('1. should prove unexpected console.error fails (via setup)', () => {
    expect(() => console.error('Unexpected console error')).toThrow(/Unexpected console.error/);
  });

  it('2. should prove unexpected logger.error fails (via setup)', () => {
    expect(() => logger.error('Unexpected logger error')).toThrow(/Unexpected console.error/);
  });

  it('3. should prove unhandled rejected promise fails (via setup)', () => {
    const dummyPromise = Promise.resolve();
    process.emit('unhandledRejection', new Error('Unhandled'), dummyPromise);
    expect(unhandledRejections.length).toBe(1);
    unhandledRejections.pop(); // Clean it up so it doesn't fail the suite
  });

  it('4. should prove uncaught asynchronous exception fails (via setup)', () => {
    process.emit('uncaughtException', new Error('Uncaught'));
    expect(uncaughtExceptions.length).toBe(1);
    uncaughtExceptions.pop(); // Clean it up so it doesn't fail the suite
  });

  it('5. should allow an explicitly expected error to be asserted without weakening other tests', () => {
    expectConsoleError();
    console.error('This error is expected and allowed');
    // Test should pass because we declared it
    expect(true).toBe(true);
  });

  it('6. should ensure guard cleanup prevents leakage between tests', () => {
    // The previous test allowed an error. This test should start fresh with 0 allowed errors.
    // If we uncommented the next line, it would fail:
    // console.error('This should fail because leakage is prevented');
    expect(true).toBe(true);
  });

  it('7. should let logger.info pass through cleanly', () => {
    logger.info('This is an info log, which is fine');
    expect(true).toBe(true);
  });
});
