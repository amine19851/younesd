export function createBackup(
  isManual?: boolean,
  overrideDest?: string,
  options?: { minBytes: number }
): Promise<string>;
export function runBackup(
  isManual?: boolean,
  overrideDest?: string,
  options?: { minBytes: number }
): Promise<string>;
export function restoreBackup(sourcePath: string, destPath: string): void;
export function startBackupSchedule(intervalMs?: number): NodeJS.Timeout;
export function logError(context: string, error: unknown): void;
export function verifyBackupFile(destPath: string, sourceDb?: unknown, minBytes?: number): unknown;
