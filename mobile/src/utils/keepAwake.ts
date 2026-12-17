export async function enableScannerKeepAwake(tag = 'younespos-scanner'): Promise<boolean> {
  try {
    const keepAwake = await import('expo-keep-awake');
    if (typeof keepAwake.activateKeepAwakeAsync === 'function') {
      await keepAwake.activateKeepAwakeAsync(tag);
      return true;
    }
  } catch {
    // Non-fatal in headless tests or unsupported environments
  }
  return false;
}

export async function disableScannerKeepAwake(tag = 'younespos-scanner'): Promise<boolean> {
  try {
    const keepAwake = await import('expo-keep-awake');
    if (typeof keepAwake.deactivateKeepAwake === 'function') {
      await keepAwake.deactivateKeepAwake(tag);
      return true;
    }
  } catch {
    // Non-fatal in headless tests or unsupported environments
  }
  return false;
}
