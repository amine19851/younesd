export function createBackup(isManual: boolean, overrideDest?: string): Promise<string>;
export function restoreBackup(sourcePath: string, destPath: string): void;
