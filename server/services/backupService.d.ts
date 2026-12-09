export function runBackup(
  isManual?: boolean,
  overrideDest?: string | null,
  options?: { minBytes?: number }
): Promise<string>;
export function createBackup(
  isManual?: boolean,
  overrideDest?: string | null,
  options?: { minBytes?: number }
): Promise<string>;
export function startBackupSchedule(intervalMs?: number, initialDelayMs?: number): NodeJS.Timeout;
export function logError(context: string, error: Error | string): void;
export function restoreBackup(
  sourcePath: string,
  destPath: string,
  options?: { minBytes?: number; uploadsDir?: string | null; skipCompanionDirs?: boolean }
): {
  success: boolean;
  rollbackPath: string | null;
  attachmentsRestored?: boolean;
  uploadsRestored?: boolean;
};
export function verifyBackupFile(
  destPath: string,
  sourceDb?: unknown,
  minBytes?: number
): {
  sizeBytes: number;
  sha256: string;
  user_version: number;
  rowCounts: Record<string, number>;
  integrity: string;
};
