function createShutdownHandler({
  runBackup,
  waitForOffsiteIdle,
  stopAccepting,
  log,
  logError,
  exit,
  offsiteTimeoutMs = 60000,
}) {
  let shuttingDown = false;

  return async function handle(signalName) {
    if (shuttingDown) {
      log(`[shutdown] already shutting down, ignoring ${signalName}`);
      return;
    }
    shuttingDown = true;
    log(`[shutdown] received ${signalName}, starting graceful shutdown...`);

    try {
      stopAccepting();
    } catch (e) {
      logError('[shutdown] stopAccepting failed:', e);
    }

    let ok = false;
    try {
      await runBackup(false);
      ok = true;
    } catch (e) {
      logError('[shutdown] runBackup failed:', e);
      ok = false;
    }

    let timer;
    const timeoutPromise = new Promise(resolve => {
      timer = setTimeout(() => {
        log('[shutdown] offsite copy did not finish in time');
        resolve();
      }, offsiteTimeoutMs);
    });

    try {
      await Promise.race([waitForOffsiteIdle(), timeoutPromise]);
    } catch (e) {
      logError('[shutdown] waiting for offsite copy failed:', e);
    } finally {
      clearTimeout(timer);
    }

    exit(ok ? 0 : 1);
  };
}

module.exports = { createShutdownHandler };
