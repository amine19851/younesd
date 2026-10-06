import { test, expect } from 'vitest';
const fs = require('fs');
const os = require('os');
const path = require('path');

test('SQLite connection sets journal_mode=WAL and synchronous=FULL', () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-db-test-'));
  process.env.DATABASE_DIR = dbDir;
  process.env.JWT_SECRET = 'dummy-secret-32-chars-long-e2e-test-1234';

  const { db } = require('../db');

  const syncMode = db.pragma('synchronous', { simple: true });
  expect(syncMode).toBe(2); // 2 = FULL

  const journalMode = db.pragma('journal_mode', { simple: true });
  expect(journalMode.toLowerCase()).toBe('wal');
});
