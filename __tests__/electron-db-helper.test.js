import { describe, it, expect, vi, beforeEach } from 'vitest';
import path from 'path';
import fs from 'fs';
import { getDatabaseDirectory, shouldCopyInitialDatabase } from '../electron-db-helper.cjs';

vi.mock('fs');

describe('getDatabaseDirectory', () => {
  it('returns serverDir when isPackaged is false (development mode)', () => {
    const isPackaged = false;
    const serverDir = '/mock/server/dir';
    const userDataDir = '/mock/user/data';
    expect(getDatabaseDirectory(isPackaged, serverDir, userDataDir)).toBe(serverDir);
  });

  it('returns userDataDir when isPackaged is true (packaged mode)', () => {
    const isPackaged = true;
    const serverDir = '/mock/server/dir';
    const userDataDir = '/mock/user/data';
    expect(getDatabaseDirectory(isPackaged, serverDir, userDataDir)).toBe(userDataDir);
  });
});

describe('shouldCopyInitialDatabase', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns false when source and destination are the same', () => {
    const sourceDb = path.resolve('/mock/same/path.sqlite');
    const destDb = path.resolve('/mock/same/path.sqlite');

    expect(shouldCopyInitialDatabase(sourceDb, destDb)).toBe(false);
  });

  it('returns false when destination already exists', () => {
    const sourceDb = path.resolve('/mock/src/path.sqlite');
    const destDb = path.resolve('/mock/dest/path.sqlite');

    vi.spyOn(fs, 'existsSync').mockImplementation(p => {
      if (p === destDb) return true; // dest exists
      if (p === sourceDb) return true; // source exists
      return false;
    });

    expect(shouldCopyInitialDatabase(sourceDb, destDb)).toBe(false);
  });

  it('returns false when source does not exist', () => {
    const sourceDb = path.resolve('/mock/src/path.sqlite');
    const destDb = path.resolve('/mock/dest/path.sqlite');

    vi.spyOn(fs, 'existsSync').mockImplementation(p => {
      if (p === destDb) return false; // dest does not exist
      if (p === sourceDb) return false; // source does not exist
      return false;
    });

    expect(shouldCopyInitialDatabase(sourceDb, destDb)).toBe(false);
  });

  it('returns true when source exists, destination does not exist, and paths differ', () => {
    const sourceDb = path.resolve('/mock/src/path.sqlite');
    const destDb = path.resolve('/mock/dest/path.sqlite');

    vi.spyOn(fs, 'existsSync').mockImplementation(p => {
      if (p === destDb) return false; // dest does not exist
      if (p === sourceDb) return true; // source exists
      return false;
    });

    expect(shouldCopyInitialDatabase(sourceDb, destDb)).toBe(true);
  });
});
