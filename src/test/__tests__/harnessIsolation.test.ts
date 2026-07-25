import { describe, it, expect } from 'vitest';
import process from 'process';
import path from 'path';

describe('Harness Isolation', () => {
  it('should isolate DATABASE_DIR', () => {
    const dbDir = process.env.DATABASE_DIR;
    expect(dbDir).toBeTruthy();
    expect(typeof dbDir).toBe('string');

    // Check it doesn't resolve inside repoRoot/server
    const repoRoot = path.resolve(__dirname, '../../..');
    const serverDir = path.resolve(repoRoot, 'server');
    const resolvedDbDir = path.resolve(dbDir as string);

    // Windows case-insensitive startsWith check
    expect(resolvedDbDir.toLowerCase().startsWith(serverDir.toLowerCase())).toBe(false);

    // Check paths differ
    expect(path.join(resolvedDbDir, 'database.sqlite')).not.toBe(
      path.resolve(serverDir, 'database.sqlite')
    );
  });
});
