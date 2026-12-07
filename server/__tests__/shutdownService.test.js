import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createShutdownHandler } from '../services/shutdownService';

describe('Shutdown Service', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a. order: stopAccepting -> runBackup -> waitForOffsiteIdle -> exit code 0', async () => {
    const callOrder = [];
    const stopAccepting = vi.fn(() => callOrder.push('stopAccepting'));
    const runBackup = vi.fn(async () => {
      callOrder.push('runBackup');
    });
    const waitForOffsiteIdle = vi.fn(async () => {
      callOrder.push('waitForOffsiteIdle');
    });
    const exit = vi.fn(() => callOrder.push('exit'));
    const log = vi.fn();
    const logError = vi.fn();

    const handler = createShutdownHandler({
      runBackup,
      waitForOffsiteIdle,
      stopAccepting,
      log,
      logError,
      exit,
    });

    const promise = handler('SIGINT');
    await vi.runAllTimersAsync();
    await promise;

    expect(callOrder).toEqual(['stopAccepting', 'runBackup', 'waitForOffsiteIdle', 'exit']);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('b. a second handle() while the first is running: runBackup called once, exit called once', async () => {
    let runBackupResolve;
    const runBackup = vi.fn(
      () =>
        new Promise(r => {
          runBackupResolve = r;
        })
    );
    const waitForOffsiteIdle = vi.fn().mockResolvedValue();
    const stopAccepting = vi.fn();
    const exit = vi.fn();

    const handler = createShutdownHandler({
      runBackup,
      waitForOffsiteIdle,
      stopAccepting,
      log: vi.fn(),
      logError: vi.fn(),
      exit,
    });

    const p1 = handler('SIGTERM');
    const p2 = handler('SIGINT'); // second call

    runBackupResolve();
    await vi.runAllTimersAsync();
    await p1;
    await p2;

    expect(runBackup).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('c. runBackup rejects: logError called, waitForOffsiteIdle still awaited, exit code 1', async () => {
    const error = new Error('Backup Failed');
    const runBackup = vi.fn().mockRejectedValue(error);

    const callOrder = [];
    const waitForOffsiteIdle = vi.fn(async () => {
      callOrder.push('waitForOffsiteIdle');
    });
    const logError = vi.fn();
    const exit = vi.fn(code => callOrder.push(`exit:${code}`));

    const handler = createShutdownHandler({
      runBackup,
      waitForOffsiteIdle,
      stopAccepting: vi.fn(),
      log: vi.fn(),
      logError,
      exit,
    });

    const promise = handler('SIGINT');
    await vi.runAllTimersAsync();
    await promise;

    expect(logError).toHaveBeenCalledWith('[shutdown] runBackup failed:', error);
    expect(callOrder).toEqual(['waitForOffsiteIdle', 'exit:1']);
  });

  it('d. waitForOffsiteIdle never resolves: after offsiteTimeoutMs exit code 0 is called; early resolve clears timer', async () => {
    // 1. Timeout case
    const runBackup = vi.fn().mockResolvedValue();
    const waitForOffsiteIdle = vi.fn(() => new Promise(() => {})); // never resolves
    const exit = vi.fn();
    const log = vi.fn();

    let handler = createShutdownHandler({
      runBackup,
      waitForOffsiteIdle,
      stopAccepting: vi.fn(),
      log,
      logError: vi.fn(),
      exit,
      offsiteTimeoutMs: 1000,
    });

    const p1 = handler('SIGINT');
    await vi.advanceTimersByTimeAsync(1000);
    await p1;
    expect(exit).toHaveBeenCalledWith(0);
    expect(log).toHaveBeenCalledWith('[shutdown] offsite copy did not finish in time');

    // 2. Early resolve clears timer
    const exit2 = vi.fn();
    const waitForOffsiteIdle2 = vi.fn().mockResolvedValue();
    handler = createShutdownHandler({
      runBackup,
      waitForOffsiteIdle: waitForOffsiteIdle2,
      stopAccepting: vi.fn(),
      log: vi.fn(),
      logError: vi.fn(),
      exit: exit2,
      offsiteTimeoutMs: 1000,
    });

    const p2 = handler('SIGTERM');
    await vi.runAllTimersAsync();
    await p2;
    expect(exit2).toHaveBeenCalledWith(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('e. stopAccepting throws: the backup still runs and exit code 0 is called', async () => {
    const error = new Error('stop err');
    const stopAccepting = vi.fn(() => {
      throw error;
    });
    const runBackup = vi.fn().mockResolvedValue();
    const logError = vi.fn();
    const exit = vi.fn();

    const handler = createShutdownHandler({
      runBackup,
      waitForOffsiteIdle: vi.fn().mockResolvedValue(),
      stopAccepting,
      log: vi.fn(),
      logError,
      exit,
    });

    const p1 = handler('SIGINT');
    await vi.runAllTimersAsync();
    await p1;

    expect(logError).toHaveBeenCalledWith('[shutdown] stopAccepting failed:', error);
    expect(runBackup).toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('f. waitForOffsiteIdle rejects: logError called, exit code 0 still reached and no timer pending', async () => {
    const error = new Error('offsite wait error');
    const waitForOffsiteIdle = vi.fn().mockRejectedValue(error);
    const runBackup = vi.fn().mockResolvedValue();
    const logError = vi.fn();
    const exit = vi.fn();

    const handler = createShutdownHandler({
      runBackup,
      waitForOffsiteIdle,
      stopAccepting: vi.fn(),
      log: vi.fn(),
      logError,
      exit,
    });

    const promise = handler('SIGINT');
    await vi.runAllTimersAsync();
    await promise;

    expect(logError).toHaveBeenCalledWith('[shutdown] waiting for offsite copy failed:', error);
    expect(exit).toHaveBeenCalledWith(0);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('g. default offsiteTimeoutMs is 20000ms (strictly below Electron 45000ms force-kill timeout)', async () => {
    const waitForOffsiteIdle = vi.fn(() => new Promise(() => {}));
    const exit = vi.fn();
    const onAfterBackup = vi.fn();
    const log = vi.fn();

    const handler = createShutdownHandler({
      runBackup: vi.fn().mockResolvedValue(),
      waitForOffsiteIdle,
      stopAccepting: vi.fn(),
      onAfterBackup,
      log,
      logError: vi.fn(),
      exit,
    });

    const p = handler('SIGTERM');
    await vi.advanceTimersByTimeAsync(19999);
    expect(onAfterBackup).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(log).toHaveBeenCalledWith('[shutdown] offsite copy did not finish in time');
    expect(onAfterBackup).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });
});
