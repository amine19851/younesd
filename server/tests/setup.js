import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const dir = fs.mkdtempSync(
  path.join(os.tmpdir(), `superpos-server-test-${process.env.VITEST_WORKER_ID ?? '0'}-`)
);
process.env.DATABASE_DIR = dir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';
delete process.env.BACKUP_COPY_DIR;
delete process.env.GEMINI_API_KEY;
