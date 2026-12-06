import { defineConfig, devices } from '@playwright/test';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';

const E2E_API_PORT = process.env.E2E_API_PORT || 3199;
const E2E_WEB_PORT = process.env.E2E_WEB_PORT || 5199;

const loopbackBypass = ['localhost', '127.0.0.1', '::1'];
const existingNoProxy = String(process.env.NO_PROXY || process.env.no_proxy || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
const mergedNoProxy = Array.from(new Set([...existingNoProxy, ...loopbackBypass])).join(',');
process.env.NO_PROXY = mergedNoProxy;
process.env.no_proxy = mergedNoProxy;

process.env.E2E_DB_DIR ??= fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-e2e-'));
process.env.JWT_SECRET = process.env.JWT_SECRET || 'dummy-secret-32-chars-long-e2e-test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['html', { open: 'never' }], ['list']],
  use: {
    baseURL: `http://localhost:${E2E_WEB_PORT}`,
    reducedMotion: 'reduce',
    testIdAttribute: 'data-testid',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node server/index.js',
      url: `http://localhost:${E2E_API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        E2E_TEST: '1',
        PORT: String(E2E_API_PORT),
        DATABASE_DIR: process.env.E2E_DB_DIR,
        BACKUP_COPY_DIR: '',
        GEMINI_API_KEY: '',
        JWT_SECRET: process.env.JWT_SECRET,
      },
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${E2E_WEB_PORT} --strictPort`,
      url: `http://localhost:${E2E_WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VITE_API_PORT: String(E2E_API_PORT),
      },
    },
  ],
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
